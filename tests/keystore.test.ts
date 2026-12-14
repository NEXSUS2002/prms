// The built-in wallet's keystore (src/lib/keystore.ts): what is sealed, what opens it, and what does not.
import { describe, expect, it } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  changePassphrase,
  createKeystore,
  keystoreProblem,
  newRecoveryCode,
  normaliseRecoveryCode,
  openKeystore,
  PASSPHRASE_ITERATIONS,
  passphraseProblem,
  RECOVERY_ITERATIONS,
} from "~/lib/keystore";

const PASS = "correct horse battery";

describe("built-in wallet keystore", () => {
  it("TC-KS-01 opens with the passphrase or the recovery code, and keeps neither the key nor the passphrase in clear", async () => {
    const key = generatePrivateKey();
    const code = newRecoveryCode();
    const ks = await createKeystore(key, PASS, code);
    expect(ks.address).toBe(privateKeyToAccount(key).address.toLowerCase());
    expect([ks.passphrase.iterations, ks.recovery.iterations]).toEqual([PASSPHRASE_ITERATIONS, RECOVERY_ITERATIONS]);
    expect(await openKeystore(ks, PASS)).toBe(key);
    expect(await openKeystore(ks, code.toLowerCase().replaceAll("-", " "), "recovery")).toBe(key); // typed loosely
    const stored = JSON.stringify(ks);
    expect(stored).not.toContain(key.slice(2));
    expect(stored).not.toContain(PASS);
    expect(stored).not.toContain(code);
    expect(keystoreProblem(ks)).toBeNull();
  });

  it("TC-KS-02 refuses a wrong passphrase or code, a changed ciphertext, and a keystore moved under another address", async () => {
    const key = generatePrivateKey();
    const ks = await createKeystore(key, PASS, newRecoveryCode());
    await expect(openKeystore(ks, PASS + "!")).rejects.toThrow(/passphrase does not open/);
    await expect(openKeystore(ks, newRecoveryCode(), "recovery")).rejects.toThrow(/recovery code does not open/);
    const bytes = Uint8Array.from(atob(ks.passphrase.ciphertext), (c) => c.charCodeAt(0));
    bytes[0] ^= 1;
    await expect(openKeystore({ ...ks, passphrase: { ...ks.passphrase, ciphertext: btoa(String.fromCharCode(...bytes)) } }, PASS)).rejects.toThrow();
    // The address is authenticated with the ciphertext, so the sealed key cannot be passed off as another wallet's.
    await expect(openKeystore({ ...ks, address: privateKeyToAccount(generatePrivateKey()).address.toLowerCase() as `0x${string}` }, PASS)).rejects.toThrow();
  });

  it("TC-KS-03 seals the same key differently each time (random salt and IV), and a new passphrase keeps the recovery copy", async () => {
    const key = generatePrivateKey();
    const code = newRecoveryCode();
    const a = await createKeystore(key, PASS, code);
    const b = await createKeystore(key, PASS, code);
    expect(a.passphrase.salt).not.toBe(b.passphrase.salt);
    expect(a.passphrase.ciphertext).not.toBe(b.passphrase.ciphertext);
    const changed = await changePassphrase(a, key, "a brand new passphrase");
    expect(changed.recovery).toEqual(a.recovery);
    await expect(openKeystore(changed, PASS)).rejects.toThrow();
    expect(await openKeystore(changed, "a brand new passphrase")).toBe(key);
    expect(await openKeystore(changed, code, "recovery")).toBe(key);
  });

  it("TC-KS-04 refuses short passphrases and keystores the server must not accept", async () => {
    expect(passphraseProblem("short")).toMatch(/at least 10/);
    expect(passphraseProblem("long enough here")).toBeNull();
    await expect(createKeystore(generatePrivateKey(), "short", newRecoveryCode())).rejects.toThrow(/at least 10/);
    const weak = await createKeystore(generatePrivateKey(), PASS, newRecoveryCode(), 1000);
    expect(keystoreProblem(weak)).toMatch(/format/); // too few PBKDF2 rounds
    expect(keystoreProblem({ version: 1, address: "0x1" })).toMatch(/format/);
    expect(keystoreProblem(null)).toMatch(/format/);
  });

  it("TC-KS-05 recovery codes are 20 characters of Crockford base 32, and easily confused letters are read as digits", () => {
    const codes = new Set(Array.from({ length: 50 }, newRecoveryCode));
    expect(codes.size).toBe(50);
    for (const c of codes) expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){4}$/);
    expect(normaliseRecoveryCode("abcd efgh jkmn pqrs tvwx")).toBe("ABCD-EFGH-JKMN-PQRS-TVWX");
    expect(normaliseRecoveryCode("oil0")).toBe("0110");
  });
});
