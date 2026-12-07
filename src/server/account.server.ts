// Patient self-registration, wallet binding and password changes.
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { and, eq, ne } from "drizzle-orm";
import { verifyMessage } from "viem";
import { db } from "~/db/index.server";
import { accounts, patients, sessions, users } from "~/db/schema";
import { DIAGNOSES, DRUGS } from "~/lib/catalogue";
import { BLOOD_GROUPS, GENOTYPES } from "~/lib/format";
import { type Actor, requireRole } from "./actor.server";
import { publicChainConfig } from "./chain.server";
import { badRequest, isAddress, lower, newId, nextCode, sha256 } from "./util.server";

export const bindingMessage = (email: string) => `PRMS wallet binding\nAccount: ${email}\nI confirm that this wallet belongs to me.`;

export function describeActor(actor: Actor) {
  return {
    user: { id: actor.userId, name: actor.name, email: actor.email, role: actor.role, wallet: actor.wallet, licenseNo: actor.licenseNo, mustChangePassword: actor.mustChangePassword },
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

/** Binds a wallet to the account after checking a signature made with that wallet. */
export async function bindWallet(actor: Actor, input: { address: string; signature: string }) {
  if (!isAddress(input.address)) throw badRequest("That is not a wallet address.");
  const address = lower(input.address);
  if (actor.wallet && actor.wallet !== address) throw badRequest("Your account is already bound to a different wallet. Switch MetaMask to that account.");
  const valid = await verifyMessage({ address: input.address as `0x${string}`, message: bindingMessage(actor.email), signature: input.signature as `0x${string}` }).catch(() => false);
  if (!valid) throw badRequest("The signature does not match that wallet.");
  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.publicKey, address));
  if (taken && taken.id !== actor.userId) throw badRequest("That wallet is already bound to another account.");
  await db.update(users).set({ publicKey: address, updatedAt: new Date() }).where(eq(users.id, actor.userId));
  return { wallet: address };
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
