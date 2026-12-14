// The protections around the built-in wallet (threat model, section 5): the Content-Security-Policy that keeps
// injected scripts from running or sending anything away, and the passphrase-strength check.
import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, newNonce, securityHeaders } from "~/lib/csp";
import { passphraseStrength, personalWords } from "~/lib/passphraseStrength";

const directives = (policy: string) => new Map(policy.split("; ").map((d) => [d.split(" ")[0], d.split(" ").slice(1)] as const));

describe("security headers", () => {
  it("TC-SEC-01 only PRMS's own scripts and this page's nonce run, and the page talks only to PRMS and the blockchain node", () => {
    const nonce = newNonce();
    const csp = directives(contentSecurityPolicy(nonce, "https://ethereum-sepolia-rpc.publicnode.com/some/path"));
    expect(csp.get("script-src")).toEqual(["'self'", `'nonce-${nonce}'`]); // no 'unsafe-inline', no 'unsafe-eval'
    expect(csp.get("connect-src")).toEqual(["'self'", "https://ethereum-sepolia-rpc.publicnode.com"]); // origin only
    expect(csp.get("default-src")).toEqual(["'self'"]);
    expect(csp.get("object-src")).toEqual(["'none'"]);
    expect(csp.get("base-uri")).toEqual(["'none'"]);
    expect(csp.get("frame-ancestors")).toEqual(["'none'"]); // no framing of the passphrase prompt by another site
    // A broken node address leaves the page able to reach PRMS only.
    expect(directives(contentSecurityPolicy(nonce, "not a url")).get("connect-src")).toEqual(["'self'"]);
  });

  it("TC-SEC-02 each page gets a new unguessable nonce; the policy is sent in production only", () => {
    const nonces = new Set(Array.from({ length: 100 }, newNonce));
    expect(nonces.size).toBe(100);
    for (const n of nonces) expect(Buffer.from(n, "base64").length).toBe(16); // 128 random bits
    const prod = securityHeaders({ nonce: "abc", rpcUrl: "http://127.0.0.1:8545", production: true });
    expect(prod["Content-Security-Policy"]).toContain("'nonce-abc'");
    expect(prod["X-Frame-Options"]).toBe("DENY");
    expect(prod["X-Content-Type-Options"]).toBe("nosniff");
    // The development server injects its own inline scripts, so only the other headers are sent there.
    const dev = securityHeaders({ nonce: "abc", rpcUrl: "http://127.0.0.1:8545", production: false });
    expect(dev["Content-Security-Policy"]).toBeUndefined();
    expect(dev["X-Frame-Options"]).toBe("DENY");
  });
});

describe("wallet passphrase strength", () => {
  const kunle = ["Kunle Adeyemi", "kunle.new@prms.test"];

  it("TC-KS-06 refuses passphrases that are common, patterned, personal or local, whatever their length", async () => {
    for (const weak of ["password1234", "qwertyuiop12", "aaaaaaaaaaaa", "Blessing2026!", "Prms@Demo2026", "Abeokuta1960", "lagosibadan123"]) {
      expect((await passphraseStrength(weak, kunle)).problem, weak).toMatch(/must be rated Strong/);
    }
    // Built from the user's own name and email: easy for anyone who knows them.
    expect((await passphraseStrength("Kunle Adeyemi 1990", kunle)).problem).toMatch(/must be rated Strong/);
    expect((await passphraseStrength("short", kunle)).problem).toMatch(/at least 10/);
  });

  it("TC-KS-07 accepts a few unrelated words", async () => {
    for (const strong of ["orbit lantern pepper canoe", "jollof rain at the gate", "Ibadan rooftop mango tree"]) {
      const s = await passphraseStrength(strong, kunle);
      expect([s.label, s.problem], strong).toEqual(["Strong", null]);
    }
  });

  it("collects the words a guesser who knows the user would try", () => {
    expect(personalWords(kunle)).toEqual(expect.arrayContaining(["kunle", "adeyemi", "kunle.new", "prms", "wallet"]));
  });
});
