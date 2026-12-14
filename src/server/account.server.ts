// Patient self-registration, the built-in wallet and password changes.
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { and, eq, gt, isNull, lt, ne, or, sql } from "drizzle-orm";
import { formatEther, verifyMessage, type Hex } from "viem";
import { db } from "~/db/index.server";
import { accounts, gasTopUps, patients, sessions, users } from "~/db/schema";
import { DIAGNOSES, DRUGS } from "~/lib/catalogue";
import { bindingMessage, keystoreMessage, keystoreProblem, type Keystore } from "~/lib/keystore";
import { BLOOD_GROUPS, GENOTYPES } from "~/lib/format";
import { type Actor, requireRole } from "./actor.server";
import { chain, publicChainConfig, relayerAddress, relayTransfer } from "./chain.server";
import { badRequest, isAddress, lower, newId, nextCode, sha256 } from "./util.server";

export { bindingMessage };

export function describeActor(actor: Actor) {
  return {
    user: { id: actor.userId, name: actor.name, email: actor.email, role: actor.role, wallet: actor.wallet, walletReady: actor.walletReady, licenseNo: actor.licenseNo, mustChangePassword: actor.mustChangePassword },
    patientId: actor.patientId,
    affiliations: actor.affiliations,
    hospitalId: actor.hospitalId,
    working: actor.working,
    bindingMessage: bindingMessage(actor.email),
    chain: publicChainConfig(),
  };
}

export async function completePatientProfile(actor: Actor, input: { dateOfBirth: string; sex: string; bloodGroup?: string; genotype?: string }) {
  requireRole(actor, "patient");
  if (actor.patientId) return { patientId: actor.patientId };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dateOfBirth ?? "") || Number.isNaN(Date.parse(input.dateOfBirth))) throw badRequest("Enter your date of birth.");
  if (new Date(input.dateOfBirth).getTime() > Date.now()) throw badRequest("The date of birth cannot be in the future.");
  if (!["F", "M"].includes(input.sex)) throw badRequest("Choose your sex as recorded on your hospital card.");
  // The form offers only these values, but the server is the one that decides: a hand-made request is checked too.
  if (input.bloodGroup && !(BLOOD_GROUPS as readonly string[]).includes(input.bloodGroup)) throw badRequest("Choose a blood group from the list, or Not known.");
  if (input.genotype && !(GENOTYPES as readonly string[]).includes(input.genotype)) throw badRequest("Choose a genotype from the list, or Not known.");
  const id = newId("pat");
  const code = await nextCode("patient", "PT-");
  await db.insert(patients).values({
    id, userId: actor.userId, code, globalHealthHash: sha256(`PRMS|${id}|${actor.name}|${input.dateOfBirth}`),
    dateOfBirth: input.dateOfBirth, sex: input.sex, bloodGroup: input.bloodGroup || null, genotype: input.genotype || null,
  });
  return { patientId: id, code };
}

// ---------------------------------------------------------------- the built-in wallet
async function signedBy(address: string, message: string, signature: string) {
  return verifyMessage({ address: address as Hex, message, signature: signature as Hex }).catch(() => false);
}

/**
 * Sets up the user's wallet. The browser makes the key (or the user brings an existing one), seals it with the
 * wallet passphrase, and sends the address, the sealed keystore and a signature of the binding message made with the
 * key. The server checks the signature, so the address is proven to be the user's, and stores the keystore, which
 * it cannot open. A wallet already bound to the account (a seeded user's, say) is accepted only with its own key.
 */
export async function createWallet(actor: Actor, input: { address: string; signature: string; keystore: Keystore }) {
  if (!isAddress(input.address)) throw badRequest("That is not a wallet address.");
  const address = lower(input.address);
  const problem = keystoreProblem(input.keystore);
  if (problem) throw badRequest(problem);
  if (input.keystore.address !== address) throw badRequest("The keystore belongs to a different wallet.");
  if (actor.wallet && actor.wallet !== address) throw badRequest("Your account is bound to a different wallet. Bring the key of that wallet instead.");
  if (actor.walletReady) throw badRequest("Your wallet is already set up. Change its passphrase on the wallet page instead.");
  if (!(await signedBy(address, bindingMessage(actor.email), input.signature))) throw badRequest("The signature does not match that wallet.");
  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.publicKey, address));
  if (taken && taken.id !== actor.userId) throw badRequest("That wallet is already bound to another account.");
  await db.update(users).set({ publicKey: address, walletKeystore: input.keystore, updatedAt: new Date() }).where(eq(users.id, actor.userId));
  return { wallet: address, gas: await topUp(actor.userId, actor.role, address) };
}

/** The user's own sealed keystore, so the wallet can be opened on this device. Nobody else's is ever returned. */
export async function myKeystore(actor: Actor) {
  const [u] = await db.select({ keystore: users.walletKeystore }).from(users).where(eq(users.id, actor.userId));
  return { keystore: u?.keystore ?? null };
}

/** Stores the keystore sealed under a new passphrase. The signature proves the browser opened the wallet to do it. */
export async function replaceKeystore(actor: Actor, input: { keystore: Keystore; signature: string }) {
  if (!actor.wallet || !actor.walletReady) throw badRequest("Set up your wallet first.");
  const problem = keystoreProblem(input.keystore);
  if (problem) throw badRequest(problem);
  if (input.keystore.address !== actor.wallet) throw badRequest("The keystore belongs to a different wallet.");
  const [{ current }] = await db.select({ current: users.walletKeystore }).from(users).where(eq(users.id, actor.userId));
  // Only the passphrase copy changes: the recovery copy is kept as it is, so the recovery code still works.
  if (JSON.stringify(input.keystore.recovery) !== JSON.stringify(current?.recovery)) throw badRequest("The recovery part of the keystore cannot be changed.");
  if (!(await signedBy(actor.wallet, keystoreMessage(actor.email, input.keystore), input.signature))) throw badRequest("The signature does not match your wallet.");
  await db.update(users).set({ walletKeystore: input.keystore, updatedAt: new Date() }).where(eq(users.id, actor.userId));
  return { wallet: actor.wallet };
}

// Transaction fees. Patients, doctors, administrators and the registrar sign transactions from their own wallets, and
// each transaction costs a little test ETH. The server sends a small amount when a wallet runs low, so nobody has to
// find a faucet. Nurses and laboratory technicians never sign, so they are not funded.
const SIGNING_ROLES = ["patient", "doctor", "hospital_admin", "registrar"];
const TOP_UP_GAP_MS = 10 * 60_000; // at most one top-up per wallet every 10 minutes
const TOP_UPS_PER_WALLET_PER_DAY = 5;
const TOP_UPS_PER_DAY = 30; // across the whole network
const MAX_TOP_UP = 10n ** 16n; // 0.01 ETH

export async function ensureGas(actor: Actor) {
  if (!actor.wallet) throw badRequest("Set up your wallet first.");
  return topUp(actor.userId, actor.role, actor.wallet);
}

async function topUp(userId: string, role: string, address: string): Promise<{ funded: boolean; eth?: string; note?: string }> {
  if (!SIGNING_ROLES.includes(role)) return { funded: false };
  try {
    const { publicClient } = chain();
    const [balance, gasPrice, relayerBalance] = await Promise.all([
      publicClient.getBalance({ address: address as Hex }),
      publicClient.getGasPrice(),
      publicClient.getBalance({ address: relayerAddress() }),
    ]);
    if (balance >= gasPrice * 150_000n) return { funded: false }; // enough for about two consent transactions
    const amount = gasPrice * 600_000n < MAX_TOP_UP ? gasPrice * 600_000n : MAX_TOP_UP;
    // The server keeps enough for its own work (anchoring records and results) before it gives any away.
    if (relayerBalance < amount + gasPrice * 2_000_000n) return { funded: false, note: "The PRMS server is low on test ETH, so it could not send any to your wallet." };
    // Every top-up is a row, so the caps count top-ups (not wallets): one account cannot collect one every 10 minutes.
    const dayAgo = new Date(Date.now() - 24 * 3600_000);
    const [{ all, mine }] = await db
      .select({ all: sql<number>`count(*)::int`, mine: sql<number>`(count(*) filter (where ${gasTopUps.userId} = ${userId}))::int` })
      .from(gasTopUps)
      .where(gt(gasTopUps.createdAt, dayAgo));
    if (all >= TOP_UPS_PER_DAY) return { funded: false, note: "PRMS has sent its daily allowance of test ETH. Try again tomorrow." };
    if (mine >= TOP_UPS_PER_WALLET_PER_DAY) return { funded: false, note: `PRMS has sent your wallet test ETH ${mine} times today. Try again tomorrow.` };
    // Claimed in one statement, so two requests at the same moment cannot both send ETH.
    const claimed = await db
      .update(users)
      .set({ gasFundedAt: new Date() })
      .where(and(eq(users.id, userId), or(isNull(users.gasFundedAt), lt(users.gasFundedAt, new Date(Date.now() - TOP_UP_GAP_MS)))))
      .returning({ id: users.id });
    if (!claimed.length) return { funded: false, note: "PRMS sent your wallet test ETH a few minutes ago." };
    // Recorded before it is sent, and kept even if sending fails: a transfer that might have gone out still counts.
    const id = newId("gas");
    await db.insert(gasTopUps).values({ id, userId, wallet: address, amountWei: amount.toString() });
    const txHash = await relayTransfer(address as Hex, amount);
    await db.update(gasTopUps).set({ txHash }).where(eq(gasTopUps.id, id));
    return { funded: true, eth: formatEther(amount) };
  } catch {
    return { funded: false, note: "PRMS could not send test ETH to your wallet just now." };
  }
}

export const catalogues = () => ({ drugs: DRUGS, diagnoses: DIAGNOSES });

/**
 * Replaces the user's password after checking the current one, clears the "must change" mark and signs out every
 * other session of the user, including any the administrator who knew a temporary password may have opened. The
 * hash is made with Better Auth's own function, so the new password works at the next sign-in. (A session whose
 * details are cached in its cookie can last up to five more minutes; see session.cookieCache in auth.server.ts.)
 */
export async function changePassword(actor: Actor, input: { currentPassword: string; newPassword: string }, keepSessionToken: string | null) {
  const current = input.currentPassword ?? "";
  const next = input.newPassword ?? "";
  if (next.length < 8) throw badRequest("Choose a new password of at least 8 characters.");
  if (next.length > 128) throw badRequest("Choose a new password of at most 128 characters.");
  if (next === current) throw badRequest("The new password must be different from the current one.");
  const [acc] = await db.select().from(accounts).where(and(eq(accounts.userId, actor.userId), eq(accounts.providerId, "credential")));
  if (!acc?.password) throw badRequest("This account has no password to change.");
  if (!(await verifyPassword({ hash: acc.password, password: current }))) throw badRequest("The current password is not correct.");
  const hash = await hashPassword(next); // slow on purpose (scrypt), so it is made before the transaction starts
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.update(accounts).set({ password: hash, updatedAt: now }).where(eq(accounts.id, acc.id));
    await tx.update(users).set({ mustChangePassword: false, updatedAt: now }).where(eq(users.id, actor.userId));
    await tx
      .delete(sessions)
      .where(keepSessionToken ? and(eq(sessions.userId, actor.userId), ne(sessions.token, keepSessionToken)) : eq(sessions.userId, actor.userId));
  });
  return { changed: true };
}
