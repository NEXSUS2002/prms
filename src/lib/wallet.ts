// The built-in wallet in the browser: make a wallet, open it with the wallet passphrase, sign and send contract calls.
// The key is made here and sealed here (see keystore.ts). Once opened, it is kept in this tab's memory only, and is
// forgotten after 15 minutes without use, on sign-out, or when the tab is closed or reloaded. The server stores the
// sealed keystore, never the key or the passphrase.
import { useSyncExternalStore } from "react";
import { createPublicClient, createWalletClient, defineChain, http, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { prmsAbi } from "~/chain/abi";
import { call } from "~/lib/call";
import { changePassphrase, createKeystore, keystoreMessage, newRecoveryCode, openKeystore, type Keystore } from "~/lib/keystore";
import { ensureGas, getMyKeystore, replaceWalletKeystore } from "~/server/api.functions";

export type ChainConfig = { chain: string; chainId: number; chainName: string; rpcUrl: string; explorer: string; contractAddress: string };

const IDLE_LOCK_MS = 15 * 60_000;

/** What a signing request is for, in words, so the passphrase prompt says what the user is agreeing to. */
const ACTIONS: Record<string, string> = {
  grantAccess: "Give this doctor access to your record for 24 hours",
  revokeAccess: "Withdraw this doctor's access to your record",
  emergencyAccess: "Open this patient's record without consent (Glass-Break). This is recorded on the ledger and the patient is told.",
  verifyPractitioner: "Record on the ledger that this practitioner is licensed and works at your hospital",
  suspendPractitioner: "Suspend this practitioner at your hospital",
  registerHospital: "Admit this hospital to the PRMS network",
  setHospitalActive: "Change this hospital's standing on the network",
};

type UnlockRequest = { action: string; resolve: (account: PrivateKeyAccount) => void; reject: (e: Error) => void };
type WalletState = {
  /** the address of the open wallet, or null while it is locked */
  open: string | null;
  /** set while a page is waiting for the user to enter the passphrase */
  request: { action: string } | null;
};

// ---------------------------------------------------------------- state shared by every component of the tab
let key: PrivateKeyAccount | null = null;
let pending: UnlockRequest | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let state: WalletState = { open: null, request: null };
const LOCKED: WalletState = { open: null, request: null };
const listeners = new Set<() => void>();
const emit = (next: Partial<WalletState>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};

/** The wallet's state for a component: whether it is open, and whether a passphrase is being asked for. */
export function useWallet(): WalletState {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
    () => LOCKED,
  );
}

function keepOpen(account: PrivateKeyAccount) {
  key = account;
  if (timer) clearTimeout(timer);
  timer = setTimeout(lockWallet, IDLE_LOCK_MS);
  emit({ open: account.address.toLowerCase() });
}

/** Forgets the open key. Called on sign-out, by the Lock button, and after 15 minutes without use. */
export function lockWallet() {
  key = null;
  if (timer) clearTimeout(timer);
  timer = null;
  emit({ open: null });
}

/** The open wallet's account, or, while it is locked, a request for the passphrase that the wallet dialog answers. */
function openAccount(boundWallet: string | null, action: string): Promise<PrivateKeyAccount> {
  if (!boundWallet) return Promise.reject(new Error("Set up your wallet first: open the Wallet page."));
  if (key && key.address.toLowerCase() === boundWallet.toLowerCase()) {
    keepOpen(key);
    return Promise.resolve(key);
  }
  lockWallet();
  pending?.reject(new Error("Another signing request replaced this one."));
  return new Promise((resolve, reject) => {
    pending = { action, resolve, reject };
    emit({ request: { action } });
  });
}

async function myKeystore(): Promise<Keystore> {
  const { keystore } = await call(getMyKeystore());
  if (!keystore) throw new Error("This account's wallet is not set up in PRMS yet. Open the Wallet page and bring in its key.");
  return keystore;
}

/** Answers the pending request with the passphrase. A wrong passphrase throws, and the request stays open to try again. */
export async function submitPassphrase(passphrase: string) {
  if (!pending) return;
  const account = privateKeyToAccount(await openKeystore(await myKeystore(), passphrase));
  keepOpen(account);
  const done = pending;
  pending = null;
  emit({ request: null });
  done.resolve(account);
}

export function cancelUnlock() {
  pending?.reject(new Error("You closed the wallet without signing. Nothing was changed."));
  pending = null;
  emit({ request: null });
}

/** Opens the wallet from the wallet page, without a signing request. */
export async function unlockWallet(passphrase: string) {
  keepOpen(privateKeyToAccount(await openKeystore(await myKeystore(), passphrase)));
}

// ---------------------------------------------------------------- making a wallet
export type NewWallet = { address: string; signature: string; keystore: Keystore; recoveryCode: string };

/**
 * Makes a wallet in this browser (or seals a key the user already has), and signs the binding message with it.
 * The caller sends address, signature and keystore to the server, and shows the recovery code to the user once.
 */
export async function makeWallet(passphrase: string, bindingMessage: string, existingKey?: string): Promise<NewWallet & { account: PrivateKeyAccount }> {
  const raw = existingKey?.trim();
  const privateKey = (raw ? (raw.startsWith("0x") ? raw : "0x" + raw) : generatePrivateKey()) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) throw new Error("A private key is 64 hexadecimal characters, with or without 0x in front.");
  const account = privateKeyToAccount(privateKey);
  const recoveryCode = newRecoveryCode();
  const keystore = await createKeystore(privateKey, passphrase, recoveryCode);
  const signature = await account.signMessage({ message: bindingMessage });
  return { address: account.address.toLowerCase(), signature, keystore, recoveryCode, account };
}

/** Keeps a wallet that was just made open, so the user is not asked for the passphrase they have just chosen. */
export const keepNewWalletOpen = (w: { account: PrivateKeyAccount }) => keepOpen(w.account);

/** Seals the key under a new passphrase, after opening it with the current passphrase or with the recovery code. */
export async function changeWalletPassphrase(email: string, secret: string, via: "passphrase" | "recovery", newPassphrase: string) {
  const current = await myKeystore();
  const privateKey = await openKeystore(current, secret, via);
  const keystore = await changePassphrase(current, privateKey, newPassphrase);
  const account = privateKeyToAccount(privateKey);
  const signature = await account.signMessage({ message: keystoreMessage(email, keystore) });
  await call(replaceWalletKeystore({ data: { keystore, signature } }));
  keepOpen(account);
}

// ---------------------------------------------------------------- signing contract calls
const viemChain = (cfg: ChainConfig) =>
  defineChain({ id: cfg.chainId, name: cfg.chainName, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [cfg.rpcUrl] } } });

function explain(e: unknown): Error {
  const err = e as { shortMessage?: string; message?: string; cause?: { reason?: string } };
  const reason = err.cause?.reason ?? /reverted with reason string '([^']+)'/.exec(err.message ?? "")?.[1] ?? /reverted with the following reason:\s*([^\n]+)/.exec(err.message ?? "")?.[1];
  if (reason) return new Error(`The ledger refused: ${reason.trim()}.`);
  if (/insufficient funds/i.test(err.message ?? "")) return new Error("Your wallet has no test ETH for the transaction fee, and PRMS could not send any just now. Try again in a few minutes.");
  return new Error(err.shortMessage ?? err.message ?? "The transaction could not be sent.");
}

/**
 * Signs and sends one call to the PRMS contract from the user's own wallet, and returns the transaction hash.
 * The call is simulated first, so a call the contract would refuse is explained before anything is spent.
 */
export async function sendContractTx(cfg: ChainConfig, boundWallet: string | null, functionName: string, args: unknown[]): Promise<string> {
  if (!cfg.contractAddress) throw new Error("The smart contract has not been deployed yet. Run `pnpm contract:deploy`.");
  const account = await openAccount(boundWallet, ACTIONS[functionName] ?? functionName);
  const chain = viemChain(cfg);
  const contract = { address: cfg.contractAddress as Hex, abi: prmsAbi, functionName: functionName as never, args: args as never };
  try {
    await createPublicClient({ chain, transport: http(cfg.rpcUrl) }).simulateContract({ ...contract, account });
    await call(ensureGas()).catch(() => undefined); // tops the wallet up with test ETH when it runs low
    return await createWalletClient({ chain, transport: http(cfg.rpcUrl), account }).writeContract(contract);
  } catch (e) {
    throw explain(e);
  }
}
