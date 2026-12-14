// Drives a real browser through the steps of the built-in wallet's test cases (seed/TEST_SCENARIOS.md, TC-WAL-01,
// TC-WAL-02 and TC-WAL-04 to TC-WAL-07; TC-WAL-03 has no steps in a browser). Not part of `pnpm test`, because it
// needs a Chromium browser (Chrome or Edge). The automated suite tests the wallet's server side and its sealing;
// this script tests its screens.
//
// It registers a patient, makes accounts, admits a hospital and changes the demonstration wallets' passphrases with
// their recovery code, so it runs ONLY against a local chain (CHAIN=local), on a freshly bootstrapped copy:
//
//   1. pnpm chain                                   (terminal 1, leave it running)
//   2. pnpm bootstrap && pnpm build && pnpm start   (terminal 2; `pnpm bootstrap` resets the database)
//   3. Start the browser with a debugging port and a throwaway profile, for example on Windows:
//        "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --headless=new --remote-debugging-port=9333 --user-data-dir=%TEMP%\prms-wallet about:blank
//   4. node scripts/wallet-browser-check.mjs http://localhost:3000/
//
// To run it again, and afterwards to give the demonstration wallets back the passphrase prms-demo-wallet: stop
// `pnpm start` (the local database is used by one program at a time), run `pnpm bootstrap`, then `pnpm start` again.
// The chain can keep running. Screenshots and results.json are written to a folder in the system's temporary
// directory (or to WALLET_CHECK_OUT), whose path is printed at the end. The exit code is 0 only if every case passed
// and no page reported a Content-Security-Policy violation.
import "dotenv/config";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const BASE = process.argv[2] ?? "http://localhost:3000/";
const PORT = process.env.DEBUG_PORT ?? "9333";
const RPC = process.env.RPC_URL || "http://127.0.0.1:8545";
const OUT = process.env.WALLET_CHECK_OUT ?? join(tmpdir(), "prms-wallet-check");

const DEMO_PW = "Prms@Demo2026";
const DEMO_WALLET = "prms-demo-wallet";
const DEMO_CODE = "PRMS-2026-0000-0000-0000";
// Accounts made during the check (invented people; local test data only).
const PAT = { name: "Tobi Walletcheck", email: "tobi.walletcheck@prms.test", password: "Walletcheck@2026" };
const P1 = "copper lantern drifts over quiet marsh";
const P2 = "amber falcon sketches violet harbour";
const P3 = "granite meadow whistles under paper moon";
const DOC = { name: "Dr Wale Testdoctor", email: "dr.wale.test@prms.test", temp: "Temp@Pass2026", password: "Doctor@Pass2026", wallet: "silver otter paints the northern fence" };
const HOSP = { name: "Testville General Hospital", city: "Testville", reg: "FR/TEST/2026/014", admin: "Ada Testadmin", email: "admin.testville@prms.test", password: "Admin@Pass2026", wallet: "violet harbour lanterns drift slowly east" };
const RECOVERED = "brisk walnut ferry hums at dawn";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rpc = async (method, params = []) =>
  (await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()).result;

// ------------------------------------------------------------------------------------------------ refuse anything but a local copy
const chainId = await rpc("eth_chainId").catch(() => null);
if (!chainId) {
  console.error(`The blockchain node does not answer at ${RPC}. Start it with  pnpm chain.`);
  process.exit(1);
}
if (process.env.CHAIN === "sepolia" || chainId !== "0x7a69" || !["localhost", "127.0.0.1"].includes(new URL(BASE).hostname)) {
  console.error("This check changes accounts and wallets. It runs only against PRMS on this computer with the local Hardhat chain (CHAIN=local, chain id 31337).");
  process.exit(1);
}
let deployment;
try {
  deployment = JSON.parse(readFileSync(resolve("deployments/local.json"), "utf8"));
} catch {
  console.error("deployments/local.json was not found. Run  pnpm bootstrap  first.");
  process.exit(1);
}
const CONTRACT = deployment.address.toLowerCase();
const RELAYER = deployment.relayer.toLowerCase();
mkdirSync(OUT, { recursive: true });

// ------------------------------------------------------------------------------------------------ the browser (Chrome DevTools Protocol)
let ver;
for (let i = 0; i < 40 && !ver; i++) {
  try {
    ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  } catch {
    await sleep(500);
  }
}
if (!ver) {
  console.error(`No browser is listening on port ${PORT}. Start Chrome or Edge with --remote-debugging-port=${PORT} (see the top of this file).`);
  process.exit(1);
}
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let msgId = 0;
const waiting = new Map();
const handlers = new Map();
ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && waiting.has(msg.id)) {
    const { ok, fail } = waiting.get(msg.id);
    waiting.delete(msg.id);
    msg.error ? fail(new Error(msg.error.message)) : ok(msg.result);
  } else if (msg.method && msg.sessionId && handlers.has(msg.sessionId)) handlers.get(msg.sessionId)(msg);
});
const send = (method, params = {}, sessionId) =>
  new Promise((ok, fail) => {
    const n = ++msgId;
    waiting.set(n, { ok, fail });
    ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

let shotNo = 0;
const pages = [];
/** A page for one person, in its own browser context (its own cookies), so people never share a session. */
async function newPage(who) {
  const { browserContextId } = await send("Target.createBrowserContext", { disposeOnDetach: true });
  const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const events = [];
  handlers.set(sessionId, (msg) => events.push(msg));
  const s = (m, p) => send(m, p, sessionId);
  await s("Page.enable");
  await s("Runtime.enable");
  await s("Log.enable");
  await s("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  // Records every Content-Security-Policy violation on every page this person opens.
  await s("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + (e.blockedURI || "inline")));`,
  });
  const p = {
    who,
    /** Policy violations of the pages this person has left (each page load starts a new list). */
    seen: [],
    async keep() {
      p.seen.push(...((await p.csp().catch(() => [])) ?? []));
    },
    async eval(expression) {
      const r = await s("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`[${who}] ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      return r.result?.value;
    },
    async shot(name) {
      const { data } = await s("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(OUT, `${String(++shotNo).padStart(2, "0")}-${name}.png`), Buffer.from(data, "base64"));
    },
    async waitFor(expression, what, timeout = 30000) {
      const end = Date.now() + timeout;
      let last;
      while (Date.now() < end) {
        try {
          last = await p.eval(expression);
          if (last) return last;
        } catch (e) {
          last = e.message; // the page may be navigating
        }
        await sleep(200);
      }
      await p.shot(`timeout-${who}`).catch(() => undefined);
      throw new Error(`[${who}] timed out waiting for ${what} (last: ${JSON.stringify(last)}) at ${await p.path().catch(() => "?")}`);
    },
    async goto(path) {
      await p.keep();
      await s("Page.navigate", { url: new URL(path, BASE).href });
      await p.waitFor(`document.readyState === "complete"`, `load of ${path}`);
    },
    async reload() {
      await p.keep();
      await s("Page.reload", { ignoreCache: true });
      await sleep(300);
      await p.waitFor(`document.readyState === "complete"`, "reload");
    },
    path: () => p.eval("location.pathname"),
    text: () => p.eval("document.body.innerText"),
    waitText: (t, timeout) => p.waitFor(`document.body.innerText.includes(${JSON.stringify(t)})`, `text "${t}"`, timeout),
    /** Waits until React has taken over the element (it carries React's props), so its handlers are attached. */
    ready: (sel) => p.waitFor(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); return !!el && Object.keys(el).some((k) => k.startsWith("__reactProps")); })()`, `ready ${sel}`),
    /** Sets a field the way typing does, so React sees the change. */
    async fill(sel, value) {
      await p.ready(sel);
      await p.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)});
        const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); return true; })()`);
    },
    async click(sel) {
      await p.ready(sel);
      return p.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (el.disabled) return "disabled"; el.click(); return "clicked"; })()`);
    },
    /** Clicks the first button or link inside `within` whose text contains `text`. */
    async clickText(text, within = "body") {
      const q = `(() => { const root = document.querySelector(${JSON.stringify(within)}); if (!root) return null;
        return [...root.querySelectorAll("button, a")].find((b) => b.innerText.trim().includes(${JSON.stringify(text)})) || null; })()`;
      await p.waitFor(`(() => { const el = ${q}; return !!el && Object.keys(el).some((k) => k.startsWith("__reactProps")); })()`, `button "${text}"`);
      return p.eval(`(() => { const el = ${q}; if (el.disabled) return "disabled"; el.click(); return "clicked"; })()`);
    },
    isDisabled: (text) => p.eval(`(() => { const el = [...document.querySelectorAll("button")].find((b) => b.innerText.trim().includes(${JSON.stringify(text)})); return el ? el.disabled : null; })()`),
    alerts: () => p.eval(`[...document.querySelectorAll("[role=alert]")].map((e) => e.innerText.trim())`),
    csp: () => p.eval("window.__csp || []"),
    consoleErrors: () =>
      events
        .filter((e) => (e.method === "Runtime.consoleAPICalled" && e.params.type === "error") || (e.method === "Log.entryAdded" && e.params.entry.level === "error") || e.method === "Runtime.exceptionThrown")
        .map((e) => e.params.entry?.text ?? e.params.args?.map((a) => a.value ?? a.description).join(" ") ?? e.params.exceptionDetails?.exception?.description ?? e.params.exceptionDetails?.text),
    async close() {
      if (p.closed) return;
      await p.keep();
      p.closed = true;
      await send("Target.closeTarget", { targetId }).catch(() => undefined);
      await send("Target.disposeBrowserContext", { browserContextId }).catch(() => undefined);
    },
  };
  pages.push(p);
  return p;
}

// ------------------------------------------------------------------------------------------------ shared steps
const results = { browser: ver.Browser, base: BASE, rateLimitedSignIns: [] };
const DLG = '[role=dialog][aria-label="Sign with your wallet"]';
/**
 * Clicks the element that `expr` finds, once React has taken it over and it is enabled. The page's HTML arrives before
 * React does: a box ticked before then shows as ticked, but React never hears of it, and the button stays disabled.
 */
async function clickWhenReady(p, expr, what) {
  await p.waitFor(`(() => { const el = ${expr}; return !!el && !el.disabled && Object.keys(el).some((k) => k.startsWith("__reactProps")); })()`, what);
  await p.eval(`(${expr}).click()`);
}
const pill = (p) => p.eval(`(() => { const w = document.querySelector(".wallet"); return w ? w.innerText.trim() : null; })()`);
const dialog = (p) => p.eval(`(() => { const d = document.querySelector(${JSON.stringify(DLG)}); return d ? d.innerText : null; })()`);
const hashes = (p) => p.eval(`[...document.querySelectorAll(".hash")].map((h) => h.title)`);
const recoveryCodeOnPage = (p) => p.eval(`(() => { const m = document.body.innerText.match(/\\b[0-9A-Z]{4}(?:-[0-9A-Z]{4}){4}\\b/); return m ? m[0] : null; })()`);
const walletAddress = (p) => p.eval(`(() => { const e = document.querySelector(".card .small.muted.mono"); return e ? e.innerText.trim().toLowerCase() : null; })()`);

// Better Auth limits sign-ins from one address (three in ten seconds in a production build), so sign-ins are spaced
// out, and one refused as "Too many requests" is tried again after the window. Each refusal is listed in the results.
let lastSignIn = 0;
async function signIn(p, email, password) {
  for (let attempt = 1; ; attempt++) {
    const wait = lastSignIn + 4000 - Date.now();
    if (wait > 0) await sleep(wait);
    await p.goto("/");
    await p.fill("#email", email);
    await p.fill("#password", password);
    await p.click("form button.btn-primary");
    lastSignIn = Date.now();
    try {
      await p.waitFor(`location.pathname !== "/"`, `sign-in of ${email}`, 15000);
      return;
    } catch (e) {
      const alerts = await p.alerts().catch(() => []);
      if (attempt >= 3 || !alerts.some((a) => /too many/i.test(a))) throw e;
      results.rateLimitedSignIns.push(email);
      await sleep(11000);
    }
  }
}
/** Types a new passphrase and reads the strength meter once it has rated it. */
async function rate(p, value) {
  await p.fill("#np", value);
  await sleep(1500);
  return p.waitFor(`(() => { const h = [...document.querySelectorAll(".hint")].find((e) => e.innerText.startsWith("Strength:")); return h && h.innerText; })()`, "strength meter");
}
async function signWithDialog(p, passphrase) {
  await p.waitFor(`!!document.querySelector(${JSON.stringify(DLG)})`, "wallet dialog");
  await p.fill("#wallet-passphrase", passphrase);
  await p.clickText("Sign", DLG);
}
/** On the Wallet page: locks the wallet if open, then tries to open it with `passphrase`. */
async function tryOpen(p, passphrase) {
  await p.goto("/wallet");
  await p.waitText("PRMS wallet");
  if ((await p.text()).includes("Lock now")) await p.clickText("Lock now");
  await p.fill("#up", passphrase);
  await p.clickText("Open wallet");
  await p.waitFor(`document.querySelectorAll("[role=alert]").length > 0 || document.body.innerText.includes("Lock now")`, "wallet opened or refused");
  const alerts = await p.alerts();
  return alerts.length ? { opened: false, error: alerts[0] } : { opened: true };
}
/** On the Wallet page: "Forgot it? Use the recovery code", then a new passphrase. */
async function recover(p, code, newPassphrase) {
  await p.goto("/wallet");
  await p.waitText("PRMS wallet");
  await p.clickText("Forgot it? Use the recovery code");
  await p.fill("#cur", code);
  await p.fill("#np", newPassphrase);
  await p.fill("#np2", newPassphrase);
  await sleep(400);
  await p.clickText("Set the new passphrase");
  await p.waitFor(`document.querySelectorAll("[role=alert]").length > 0 || document.body.innerText.includes("Your new wallet passphrase is set")`, "recovery result", 60000);
  const alerts = await p.alerts();
  return alerts.length ? { ok: false, error: alerts[0] } : { ok: true };
}
async function makeWalletOnPage(p, passphrase) {
  await p.fill("#np", passphrase);
  await p.fill("#np2", passphrase);
  await sleep(400);
  await p.clickText("Create my wallet");
  await p.waitText("Write down your recovery code", 90000);
}

// ------------------------------------------------------------------------------------------------ TC-WAL-01
let patient, patientCode, patientWallet;
async function wal01() {
  const r = {};
  const P = (patient = await newPage("patient"));
  await P.goto("/register");
  await P.fill("#name", PAT.name);
  await P.fill("#email", PAT.email);
  await P.fill("#password", PAT.password);
  await P.fill("#dob", "1992-03-14");
  await P.fill("#sex", "M");
  await P.fill("#bg", "O+");
  await P.fill("#gt", "AA");
  await P.clickText("Continue to wallet");
  await P.waitFor(`location.pathname === "/wallet"`, "the Wallet page after registration", 45000);
  await P.waitText("Create your wallet");
  r.openedWalletPageItself = (await P.path()) === "/wallet";
  await P.shot("wal01-wallet-page");
  await P.goto("/patient/access"); // where consent is signed
  await sleep(1500);
  r.consentPageBeforeWalletGoesTo = await P.path();
  r.meterWeak = await rate(P, "Blessing2026!");
  await P.fill("#np2", "Blessing2026!");
  await P.clickText("Create my wallet");
  await P.waitFor(`document.querySelectorAll("[role=alert]").length > 0`, "refusal of the weak passphrase");
  r.weakRefused = (await P.alerts())[0];
  r.weakMadeNoWallet = !(await recoveryCodeOnPage(P));
  await P.shot("wal01-weak-refused");
  r.meterUnrelatedWords = await rate(P, P1);
  await P.fill("#np2", P1);
  await P.clickText("Create my wallet");
  await P.waitText("Write down your recovery code", 90000);
  patientCode = await recoveryCodeOnPage(P);
  r.recoveryCodeShown = Boolean(patientCode);
  r.continueDisabledBeforeTick = await P.isDisabled("Continue");
  await P.shot("wal01-recovery-code");
  await P.click("label.check input[type=checkbox]");
  await sleep(200);
  r.continueDisabledAfterTick = await P.isDisabled("Continue");
  await P.clickText("Continue");
  await P.waitFor(`(() => { const w = document.querySelector(".wallet"); return w && w.innerText.includes("Wallet open"); })()`, "the pill to read Wallet open");
  r.pill = await pill(P);
  await P.shot("wal01-wallet-open");
  await P.goto("/wallet");
  await P.waitText("Your wallet");
  patientWallet = await walletAddress(P);
  r.pass =
    r.openedWalletPageItself &&
    r.consentPageBeforeWalletGoesTo === "/wallet" &&
    !r.meterWeak.startsWith("Strength: Strong") &&
    Boolean(r.weakRefused) &&
    r.weakMadeNoWallet &&
    r.meterUnrelatedWords.startsWith("Strength: Strong") &&
    r.recoveryCodeShown &&
    r.continueDisabledBeforeTick === true &&
    r.continueDisabledAfterTick === false &&
    r.pill.includes("Wallet open");
  return r;
}

// ------------------------------------------------------------------------------------------------ TC-WAL-02
async function requestAccess(email, who) {
  const D = await newPage(who);
  await signIn(D, email, DEMO_PW);
  await D.goto("/doctor/patients?q=Walletcheck");
  await D.waitText(PAT.name);
  await D.clickText("Request access");
  await D.waitText("Awaiting patient");
  await D.close();
}
async function wal02() {
  const r = {};
  const P = patient;
  await requestAccess("dr_adebayo@prms.test", "dr_adebayo");
  await P.goto("/patient/access"); // a new page load: the wallet is locked again
  await P.waitText("Approve for 24 hours");
  r.pillBefore = await pill(P);
  await P.clickText("Approve for 24 hours");
  await P.waitFor(`!!document.querySelector(${JSON.stringify(DLG)})`, "wallet dialog");
  r.dialog = (await dialog(P)).replace(/\s+/g, " ").trim();
  await signWithDialog(P, "not my passphrase at all");
  await P.waitFor(`!!document.querySelector(${JSON.stringify(DLG + " [role=alert]")})`, "the wrong passphrase to be refused");
  r.wrongPassphrase = await P.eval(`document.querySelector(${JSON.stringify(DLG + " [role=alert]")}).innerText.trim()`);
  r.dialogStillOpen = Boolean(await dialog(P));
  r.requestStillOpen = (await P.text()).includes("Approve for 24 hours");
  await P.shot("wal02-wrong-passphrase");
  await P.fill("#wallet-passphrase", P1);
  await P.clickText("Sign", DLG);
  await P.waitFor(`document.querySelectorAll(".hash").length > 0`, "the grant's transaction", 60000);
  const [grant] = await hashes(P);
  await P.shot("wal02-granted");
  const tx = await rpc("eth_getTransactionByHash", [grant]);
  r.grant = { tx: grant, from: tx.from.toLowerCase(), to: tx.to.toLowerCase(), status: (await rpc("eth_getTransactionReceipt", [grant])).status };
  r.sentFromPatient = r.grant.from === patientWallet;
  r.sentToContract = r.grant.to === CONTRACT;
  // Who paid the fee: the relayer's top-ups to the patient's wallet (the patient was given no test ETH otherwise).
  r.topUpsFromRelayer = [];
  const last = parseInt(await rpc("eth_blockNumber"), 16);
  for (let n = 0; n <= last; n++) {
    const block = await rpc("eth_getBlockByNumber", ["0x" + n.toString(16), true]);
    for (const t of block.transactions) if (t.to?.toLowerCase() === patientWallet) r.topUpsFromRelayer.push({ block: n, from: t.from.toLowerCase(), eth: Number(BigInt(t.value)) / 1e18 });
  }
  r.allFundsFromRelayer = r.topUpsFromRelayer.length > 0 && r.topUpsFromRelayer.every((t) => t.from === RELAYER);
  await requestAccess("dr_okafor@prms.test", "dr_okafor");
  await P.reload();
  await P.waitText("Approve for 24 hours");
  r.pillAfterReload = await pill(P);
  await P.clickText("Approve for 24 hours");
  await sleep(1500);
  r.askedAgainAfterReload = Boolean(await dialog(P));
  await P.shot("wal02-asked-again-after-reload");
  await P.fill("#wallet-passphrase", P1);
  await P.clickText("Sign", DLG);
  await P.waitFor(`document.querySelectorAll(".hash").length >= 2`, "the second grant", 60000);
  const second = (await hashes(P)).find((h) => h !== grant);
  r.secondSentFromPatient = (await rpc("eth_getTransactionByHash", [second])).from.toLowerCase() === patientWallet;
  r.pass =
    r.pillBefore.includes("Wallet locked") &&
    r.dialog.includes("Give this doctor access to your record for 24 hours") &&
    Boolean(r.wrongPassphrase) &&
    r.dialogStillOpen &&
    r.requestStillOpen &&
    r.grant.status === "0x1" &&
    r.sentFromPatient &&
    r.sentToContract &&
    r.allFundsFromRelayer &&
    r.pillAfterReload.includes("Wallet locked") &&
    r.askedAgainAfterReload &&
    r.secondSentFromPatient;
  return r;
}

// ------------------------------------------------------------------------------------------------ TC-WAL-04
async function wal04() {
  const P = patient;
  const r = {};
  r.recoveryCode = await recover(P, patientCode, P2);
  r.oldPassphrase = await tryOpen(P, P1);
  await P.shot("wal04-old-passphrase-refused");
  r.newPassphrase = await tryOpen(P, P2);
  r.recoveryCodeAgain = await recover(P, patientCode, P3);
  r.thirdPassphrase = await tryOpen(P, P3);
  r.pass = r.recoveryCode.ok && !r.oldPassphrase.opened && r.newPassphrase.opened && r.recoveryCodeAgain.ok && r.thirdPassphrase.opened;
  return r;
}

// ------------------------------------------------------------------------------------------------ TC-WAL-05
const staffRow = (name) => `(() => { const row = [...document.querySelectorAll(".lrow")].find((r) => r.innerText.includes(${JSON.stringify(name)})); return row ? row.innerText.replace(/\\s+/g, " ").trim() : null; })()`;
async function wal05() {
  const r = {};
  const A = await newPage("admin_a");
  await signIn(A, "admin_a@prms.test", DEMO_PW);
  await A.goto("/admin/staff/new");
  await A.fill("#n", DOC.name);
  await A.fill("#e", DOC.email);
  await A.fill("#r", "doctor");
  await sleep(300);
  await A.ready("#d");
  await A.fill("#d", await A.eval(`[...document.querySelectorAll("#d option")].find((o) => o.value).value`));
  await A.fill("#l", "MDCN/TEST/77014");
  await A.fill("#pw", DOC.temp);
  await A.clickText("Create account");
  await A.waitText("Account created");
  await A.goto("/admin");
  await A.waitText(DOC.name);
  r.rowBeforeWallet = await A.eval(staffRow(DOC.name));
  await A.shot("wal05-waiting-for-first-sign-in");
  const N = await newPage("new_doctor");
  await signIn(N, DOC.email, DOC.temp);
  r.firstSignInGoesTo = await N.path();
  await N.fill("#current", DOC.temp);
  await N.fill("#next", DOC.password);
  await N.fill("#confirm", DOC.password);
  await N.click("form button.btn-primary");
  await N.waitFor(`location.pathname === "/wallet"`, "the Wallet page after the new password", 45000);
  r.thenGoesTo = await N.path();
  await makeWalletOnPage(N, DOC.wallet);
  await N.click("label.check input[type=checkbox]");
  await N.clickText("Continue");
  await N.waitFor(`location.pathname !== "/wallet"`, "the doctor to leave the Wallet page");
  await A.reload();
  await A.waitText(DOC.name);
  r.rowAfterWallet = await A.eval(staffRow(DOC.name));
  await clickWhenReady(A, `[...([...document.querySelectorAll(".lrow")].find((r) => r.innerText.includes(${JSON.stringify(DOC.name)}))?.querySelectorAll("button") ?? [])].find((b) => b.innerText.includes("Verify"))`, "the Verify button");
  await signWithDialog(A, DEMO_WALLET);
  const tx = await A.waitFor(
    `(() => { const row = [...document.querySelectorAll(".lrow")].find((r) => r.innerText.includes(${JSON.stringify(DOC.name)})); const h = row && row.querySelector(".hash"); return h ? h.title : null; })()`,
    "the verification transaction",
    60000,
  );
  r.rowAfterVerify = await A.eval(staffRow(DOC.name));
  r.verifyTxStatus = (await rpc("eth_getTransactionReceipt", [tx])).status;
  await A.shot("wal05-verified");
  r.pass =
    r.rowBeforeWallet.includes("Waiting for first sign-in") &&
    !/\bVerify\b/.test(r.rowBeforeWallet) &&
    r.firstSignInGoesTo === "/password" &&
    r.thenGoesTo === "/wallet" &&
    /\bVerify\b/.test(r.rowAfterWallet) &&
    r.verifyTxStatus === "0x1";
  return r;
}

// ------------------------------------------------------------------------------------------------ TC-WAL-06
async function wal06() {
  const r = {};
  const H = await newPage("applicant");
  await H.goto("/register-hospital");
  await H.fill("#hn", HOSP.name);
  await H.fill("#lv", "secondary");
  await H.fill("#ct", HOSP.city);
  await H.fill("#fr", HOSP.reg);
  await H.click("fieldset label.check input[type=checkbox]");
  await H.fill("#an", HOSP.admin);
  await H.fill("#ae", HOSP.email);
  await H.fill("#ap", HOSP.password);
  await H.fill("#aw", HOSP.wallet);
  await H.fill("#aw2", HOSP.wallet);
  await sleep(400);
  await H.click("form button.btn-primary");
  await H.waitFor(`/\\b[0-9A-Z]{4}(?:-[0-9A-Z]{4}){4}\\b/.test(document.body.innerText)`, "the recovery code after sending", 90000);
  r.recoveryCodeShownOnSending = true;
  await H.shot("wal06-sent-with-recovery-code");
  const R = await newPage("registrar");
  await signIn(R, "registrar@prms.test", DEMO_PW);
  await R.goto("/registrar");
  await R.waitText(HOSP.name);
  // This application's card. Other seeded applications carry warnings of their own, so only this card is read.
  const card = `[...document.querySelectorAll(".card")].filter((c) => c.innerText.includes(${JSON.stringify(HOSP.name)}) && c.querySelector("input[type=checkbox]")).at(-1)`;
  const cardAlert = `(() => { const c = ${card}; const a = c && c.querySelector("[role=alert]"); return a ? a.innerText.trim() : null; })()`;
  await clickWhenReady(R, `(${card})?.querySelector("input[type=checkbox]")`, "the application's checkbox");
  await clickWhenReady(R, `[...((${card})?.querySelectorAll("button") ?? [])].find((b) => b.innerText.includes("Approve and sign"))`, "Approve and sign to be enabled");
  await signWithDialog(R, DEMO_WALLET);
  const done = `${HOSP.name} is now on the network`;
  await R.waitFor(`document.body.innerText.includes(${JSON.stringify(done)}) || ${cardAlert}`, "the approval", 60000);
  r.alertOnThisApplication = await R.eval(cardAlert);
  r.approval = await R.eval(`(() => { const b = [...document.querySelectorAll(".banner")].find((e) => e.innerText.includes(${JSON.stringify(done)})); return b ? b.innerText.replace(/\\s+/g, " ").trim() : null; })()`);
  const tx = await R.eval(`(() => { const b = [...document.querySelectorAll(".banner")].find((e) => e.innerText.includes(${JSON.stringify(done)})); const h = b && b.querySelector(".hash"); return h ? h.title : null; })()`);
  r.approvalTxStatus = tx ? (await rpc("eth_getTransactionReceipt", [tx])).status : null;
  await R.shot("wal06-approved");
  const N = await newPage("new_admin");
  await signIn(N, HOSP.email, HOSP.password);
  r.adminLandsOn = await N.path();
  await N.goto("/wallet");
  await N.waitText("PRMS wallet");
  r.walletHeading = await N.eval(`document.querySelector("h1").innerText`);
  r.openWithChosenPassphrase = await tryOpen(N, HOSP.wallet);
  await N.shot("wal06-admin-wallet-open");
  r.pass =
    r.recoveryCodeShownOnSending &&
    Boolean(r.approval) &&
    !r.alertOnThisApplication &&
    r.approvalTxStatus === "0x1" &&
    r.adminLandsOn.startsWith("/admin") &&
    r.walletHeading === "Your wallet" &&
    r.openWithChosenPassphrase.opened;
  return r;
}

// ------------------------------------------------------------------------------------------------ TC-WAL-07
async function wal07() {
  const r = { accounts: {} };
  for (const email of ["emeka@prms.test", "dr_okafor@prms.test", "admin_a@prms.test", "registrar@prms.test"]) {
    const who = email.split("@")[0];
    const p = await newPage(who);
    await signIn(p, email, DEMO_PW);
    const a = (r.accounts[email] = {});
    a.demoPassphrase = await tryOpen(p, DEMO_WALLET);
    await p.shot(`wal07-${who}-open`);
    a.demoRecoveryCode = await recover(p, DEMO_CODE, RECOVERED);
    await p.close();
  }
  r.pass = Object.values(r.accounts).every((a) => a.demoPassphrase.opened && a.demoRecoveryCode.ok);
  return r;
}

// ------------------------------------------------------------------------------------------------ run
const CASES = { "TC-WAL-01": wal01, "TC-WAL-02": wal02, "TC-WAL-04": wal04, "TC-WAL-05": wal05, "TC-WAL-06": wal06, "TC-WAL-07": wal07 };
console.log(`Browser: ${ver.Browser}. PRMS: ${BASE}. Chain: ${RPC}.`);
for (const [name, fn] of Object.entries(CASES)) {
  const t0 = Date.now();
  try {
    results[name] = await fn();
  } catch (e) {
    results[name] = { pass: false, error: e.message };
  }
  results[name].seconds = Math.round((Date.now() - t0) / 1000);
  console.log(`${name}  ${results[name].pass ? "PASS" : "FAIL"}  ${results[name].error ?? ""} (${results[name].seconds} s)`);
}
const violations = {};
for (const p of pages) {
  await p.close();
  const logged = p.consoleErrors().filter((e) => /Content Security Policy/i.test(e ?? ""));
  if (p.seen.length || logged.length) violations[p.who] = [...p.seen, ...logged];
}
results.cspViolations = violations;
results.consoleErrors = Object.fromEntries(pages.map((p) => [p.who, p.consoleErrors().filter((e) => !/429/.test(e ?? ""))]).filter(([, e]) => e.length));
ws.close();
writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, 2));
const passed = Object.keys(CASES).filter((k) => results[k].pass).length;
console.log(`\n${passed} of ${Object.keys(CASES).length} cases passed. Content-Security-Policy violations: ${Object.keys(violations).length ? JSON.stringify(violations) : "none"}.`);
if (results.rateLimitedSignIns.length) console.log(`Sign-ins refused by the rate limit and tried again: ${results.rateLimitedSignIns.length}.`);
console.log(`Screenshots and results.json: ${OUT}`);
process.exit(passed === Object.keys(CASES).length && !Object.keys(violations).length ? 0 : 1);
