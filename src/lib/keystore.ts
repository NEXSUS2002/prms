// The built-in wallet's keystore: a private key sealed with the user's wallet passphrase, and a second copy sealed
// with a recovery code that is shown once when the wallet is made. Both are opened only in the browser. The server
// stores the keystore so it can be opened on any device, but it never sees the passphrase, the recovery code or the
// key. The same code runs in Node (Web Crypto is built in), so the seed script and the tests make the same keystores.
//
// Sealing: PBKDF2-HMAC-SHA256 turns the secret into an AES-256-GCM key. The wallet address is the additional
// authenticated data, so a sealed key cannot be moved under another address without the decryption failing.
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";

/** OWASP's 2023 recommendation for PBKDF2-HMAC-SHA256. Slows down guessing a passphrase from a stolen keystore. */
export const PASSPHRASE_ITERATIONS = 600_000;
/** A recovery code is 100 random bits, which cannot be guessed however fast the attempts, so fewer rounds suffice. */
export const RECOVERY_ITERATIONS = 100_000;
export const MIN_PASSPHRASE = 10;

type Sealed = { kdf: "PBKDF2-SHA256"; iterations: number; salt: string; iv: string; ciphertext: string };
export type Keystore = { version: 1; address: Hex; passphrase: Sealed; recovery: Sealed };

type Bytes = Uint8Array<ArrayBuffer>;
const subtle = () => globalThis.crypto.subtle;
const random = (n: number): Bytes => globalThis.crypto.getRandomValues(new Uint8Array(n));
const utf8 = (s: string): Bytes => Uint8Array.from(new TextEncoder().encode(s.normalize("NFKC")));
const b64 = (bytes: Bytes) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string): Bytes => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hexToBytes = (h: Hex): Bytes => Uint8Array.from(h.slice(2).match(/../g)!.map((x) => parseInt(x, 16)));
const bytesToHex = (b: Bytes) => ("0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")) as Hex;

async function aesKey(secret: string, salt: Bytes, iterations: number) {
  const base = await subtle().importKey("raw", utf8(secret), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function seal(privateKey: Hex, secret: string, address: Hex, iterations: number): Promise<Sealed> {
  const salt = random(16);
  const iv = random(12);
  const key = await aesKey(secret, salt, iterations);
  const ciphertext = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: utf8(address.toLowerCase()) }, key, hexToBytes(privateKey)));
  return { kdf: "PBKDF2-SHA256", iterations, salt: b64(salt), iv: b64(iv), ciphertext: b64(ciphertext) };
}

/** Recovery code alphabet: Crockford's base 32 (no I, L, O or U, which are easy to misread). */
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** 20 characters in groups of four, such as 7K3Q-M9XA-2HFD-WT4N-BB6R: 100 random bits. */
export function newRecoveryCode(): string {
  const chars = Array.from(random(20), (b) => CROCKFORD[b % 32]);
  return chars.join("").match(/.{4}/g)!.join("-");
}

/** Accepts a recovery code typed in lower case, with or without dashes or spaces. */
export const normaliseRecoveryCode = (code: string) =>
  code.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0").match(/.{1,4}/g)?.join("-") ?? "";

/** Why a passphrase is not acceptable, or null. */
export function passphraseProblem(passphrase: string): string | null {
  if (passphrase.length < MIN_PASSPHRASE) return `Choose a wallet passphrase of at least ${MIN_PASSPHRASE} characters.`;
  if (passphrase.length > 200) return "Choose a wallet passphrase of at most 200 characters.";
  return null;
}

export async function createKeystore(privateKey: Hex, passphrase: string, recoveryCode: string, iterations = PASSPHRASE_ITERATIONS): Promise<Keystore> {
  const problem = passphraseProblem(passphrase);
  if (problem) throw new Error(problem);
  const address = privateKeyToAccount(privateKey).address.toLowerCase() as Hex;
  return {
    version: 1,
    address,
    passphrase: await seal(privateKey, passphrase, address, iterations),
    recovery: await seal(privateKey, normaliseRecoveryCode(recoveryCode), address, RECOVERY_ITERATIONS),
  };
}

/** Opens the keystore with the passphrase, or with the recovery code. Fails with the same message for any wrong secret. */
export async function openKeystore(ks: Keystore, secret: string, via: "passphrase" | "recovery" = "passphrase"): Promise<Hex> {
  const sealed = ks[via];
  const key = await aesKey(via === "recovery" ? normaliseRecoveryCode(secret) : secret, unb64(sealed.salt), sealed.iterations);
  let plain: Bytes;
  try {
    plain = new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: unb64(sealed.iv), additionalData: utf8(ks.address.toLowerCase()) }, key, unb64(sealed.ciphertext)));
  } catch {
    throw new Error(via === "recovery" ? "That recovery code does not open this wallet." : "That passphrase does not open this wallet.");
  }
  const privateKey = bytesToHex(plain);
  if (privateKeyToAccount(privateKey).address.toLowerCase() !== ks.address.toLowerCase()) throw new Error("This keystore is damaged: its key does not match its address.");
  return privateKey;
}

/** Seals the same key under a new passphrase, keeping the recovery copy. */
export async function changePassphrase(ks: Keystore, privateKey: Hex, newPassphrase: string, iterations = PASSPHRASE_ITERATIONS): Promise<Keystore> {
  const problem = passphraseProblem(newPassphrase);
  if (problem) throw new Error(problem);
  return { ...ks, passphrase: await seal(privateKey, newPassphrase, ks.address, iterations) };
}

// The two messages a wallet signs off the ledger (free): both the browser and the server build them from here.
/** Signed once to bind a wallet to a PRMS account. */
export const bindingMessage = (email: string) => `PRMS wallet binding\nAccount: ${email}\nI confirm that this wallet belongs to me.`;
/** Signed to store the keystore under a new passphrase: it names the new sealed key, so the signature cannot be reused. */
export const keystoreMessage = (email: string, ks: Keystore) => `PRMS wallet keystore\nAccount: ${email}\nSealed key: ${ks.passphrase.ciphertext}`;

/** Checks the shape of a keystore that arrives from a browser, before it is stored. Returns the reason, or null. */
export function keystoreProblem(ks: unknown): string | null {
  const k = ks as Keystore;
  const isB64 = (s: unknown, len?: number) => typeof s === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(s) && (len === undefined || unb64(s).length === len);
  const sealedOk = (s: Sealed | undefined, min: number) =>
    s && s.kdf === "PBKDF2-SHA256" && Number.isInteger(s.iterations) && s.iterations >= min && isB64(s.salt, 16) && isB64(s.iv, 12) && isB64(s.ciphertext, 48);
  if (!k || typeof k !== "object" || k.version !== 1 || !/^0x[0-9a-f]{40}$/.test(String(k.address))) return "The wallet keystore is not in the expected format.";
  if (!sealedOk(k.passphrase, PASSPHRASE_ITERATIONS) || !sealedOk(k.recovery, RECOVERY_ITERATIONS)) return "The wallet keystore is not in the expected format.";
  if (JSON.stringify(k).length > 2000) return "The wallet keystore is too large.";
  return null;
}
