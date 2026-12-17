// Runs the test scenarios of seed/TEST_SCENARIOS.md against the real service code, an in-memory PostgreSQL
// and a local blockchain. Transactions that a user would sign with the built-in wallet are signed here with the
// same keys (the seeded users' keys are derived from the test phrase; new wallets are made as the browser makes them).
import { beforeAll, describe, expect, it, vi } from "vitest";
import { eq, inArray, ne } from "drizzle-orm";
import { createWalletClient, http, toHex, type Hex } from "viem";
import { english, generateMnemonic, generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { prmsAbi } from "~/chain/abi";
import { db, getDbHandle } from "~/db/index.server";
import * as t from "~/db/schema";
import { diagnosisName } from "~/lib/catalogue";
import { checkContraindications } from "~/lib/engine";
import { extractHospitals, recordExtract } from "~/lib/extract";
import { bindingMessage, changePassphrase, createKeystore, keystoreMessage, newRecoveryCode, openKeystore } from "~/lib/keystore";
import { auth } from "~/lib/auth.server";
import * as account from "~/server/account.server";
import { loadActor, requirePasswordChanged, type Actor } from "~/server/actor.server";
import { accountAt, chain, contractAddress, idHash, read, relayerAddress, resetChainClients } from "~/server/chain.server";
import * as consent from "~/server/consent.server";
import { deployContract } from "~/server/deploy.server";
import { getEnv } from "~/server/env.server";
import * as lab from "~/server/lab.server";
import * as records from "~/server/records.server";
import * as registry from "~/server/registry.server";
import { addMissingKeystores, DEMO_RECOVERY_CODE, DEMO_WALLET_PASSPHRASE, seedAll } from "~/server/seed.server";
import { decryptFor, encryptFor, sha256 } from "~/server/util.server";
import cases from "../seed/data/prescription_test_cases.json";

let indexOf: Map<string, number>;
const silent = () => undefined;

/** Sign and send a contract call as a seeded user (or a raw account index), as the built-in wallet does. */
async function sign(who: string | number, functionName: string, args: unknown[]): Promise<string> {
  const { chain: c, publicClient, env } = chain();
  const index = typeof who === "number" ? who : indexOf.get(who)!;
  const wallet = createWalletClient({ chain: c, transport: http(env.rpcUrl), account: accountAt(index) });
  const hash = await wallet.writeContract({ address: contractAddress(), abi: prmsAbi, functionName: functionName as never, args: args as never });
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}
const walletOf = (userId: string) => accountAt(indexOf.get(userId)!).address;
const actor = (userId: string, hospitalId?: string): Promise<Actor> => loadActor(userId, hospitalId);
const refuses = async (p: Promise<unknown>, status: number) => {
  await expect(p).rejects.toMatchObject({ status });
};
const med = (drug: string, ongoing = false) => ({ drug, dose: "1 tab", frequency: "once daily", duration: "7 days", ongoing });
const b64 = (data: string | Buffer) => Buffer.from(data).toString("base64");
// The smallest files the server recognises by their first bytes as a JPEG and a PNG image.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
async function timeTravel(seconds: number) {
  const { env } = chain();
  for (const [method, params] of [["evm_increaseTime", [seconds]], ["evm_mine", []]] as const) {
    await fetch(env.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  }
}

const ADE = "usr_dr_adebayo", OKA = "usr_dr_okafor", BEL = "usr_dr_bello", DOUGLAS = "usr_dr_unverified", UMEH = "usr_dr_umeh";
const OJO = "usr_nurse_ojo", DAN = "usr_nurse_danjuma", HAEM = "usr_lab_haem", RAD = "usr_lab_rad";
const ADMIN_A = "usr_admin_a", REGISTRAR = "usr_registrar";

beforeAll(async () => {
  await getDbHandle().migrate();
  await deployContract(silent, false);
  const seeded = await seedAll({ log: silent, writeWalletFile: false });
  indexOf = seeded.indexOf;
});

describe("record integrity", () => {
  it("two entries saved at the same moment are chained one after the other", async () => {
    // Both start before either is stored. Each must link to the other in turn, never both to the same record.
    const ojo = await actor(OJO);
    const vitals = { temperature_c: 36.8, pulse_bpm: 80, respiratory_rate: 16, blood_pressure: "120/80", spo2_percent: 99 };
    await Promise.all([
      records.recordObservation(ojo, "pat_07", { vitals, notes: "First of two simultaneous entries." }),
      records.recordObservation(ojo, "pat_07", { vitals, notes: "Second of two simultaneous entries." }),
    ]);
    expect((await records.verifyChain("pat_07")).valid).toBe(true);
  });
  it("every patient's hash chain verifies", async () => {
    for (const p of await db.select().from(t.patients)) expect((await records.verifyChain(p.id)).valid).toBe(true);
  });
  it("tampering with a record breaks the chain", async () => {
    await db.update(t.clinicalRecords).set({ notes: "altered" }).where(eq(t.clinicalRecords.id, "rec_0004"));
    expect((await records.verifyChain("pat_02")).valid).toBe(false);
    await db.update(t.clinicalRecords).set({ notes: "BP 168/102 on three visits. Commenced antihypertensives." }).where(eq(t.clinicalRecords.id, "rec_0004"));
    expect((await records.verifyChain("pat_02")).valid).toBe(true);
  });
});

describe("FR3 Contraindication Engine", () => {
  it("reproduces all 13 expected results from the seeded histories", async () => {
    for (const c of cases as Array<{ test_id: string; patient_id: string; proposed_drugs: string[]; proposed_diagnoses: string[]; treat_as_disputed: string[]; expected: string }>) {
      const rows = await db.select().from(t.clinicalRecords).where(eq(t.clinicalRecords.patientId, c.patient_id));
      const history = rows.map((r) => ({ id: r.id, status: c.treat_as_disputed.includes(r.id) ? "DISPUTED" : r.status, diagnosis: r.diagnosis, prescribed_medications: r.prescribedMedications }));
      const got = checkContraindications(history, c.proposed_drugs, c.proposed_diagnoses);
      expect(got.allowed ? "ALLOW" : "BLOCK:" + got.ruleId, c.test_id).toBe(c.expected);
    }
  });
  it("TC-FR3-01 blocks propranolol at Hospital B for asthma recorded at Hospital A, and saves nothing", async () => {
    const bello = await actor(BEL, "hosp_b");
    const before = (await db.select().from(t.clinicalRecords).where(eq(t.clinicalRecords.patientId, "pat_01"))).length;
    const res = await records.createEntry(bello, "pat_01", { diagnoses: ["hypertension"], notes: "BP 158/98.", medications: [med("propranolol", true)] });
    expect(res.saved).toBe(false);
    if (!res.saved) {
      expect(res.conflict.ruleId).toBe("CR01");
      expect(res.conflict.recordedAtHospital).toContain("Oke-Ado Teaching Hospital");
    }
    expect((await db.select().from(t.clinicalRecords).where(eq(t.clinicalRecords.patientId, "pat_01"))).length).toBe(before);
  });
  it("TC-FR3-03 saves a safe prescription and anchors it", async () => {
    const res = await records.createEntry(await actor(BEL, "hosp_b"), "pat_03", { diagnoses: ["malaria"], notes: "Fever.", medications: [med("artemether_lumefantrine"), med("paracetamol")] });
    expect(res.saved).toBe(true);
    if (res.saved) {
      expect(res.txHash).toMatch(/^0x/);
      expect(await read<string>("recordHash", [idHash(res.recordId)])).toBe("0x" + res.recordHash);
    }
    expect((await records.verifyChain("pat_03")).valid).toBe(true);
  });
  it("of two conflicting prescriptions submitted at the same moment, only the first is saved", async () => {
    // CR17: potassium chloride with spironolactone. Each prescription is safe alone; the second must be checked
    // against the first, even though both were sent before either was stored.
    // On Neon and Sepolia a record is stored about 12 seconds after it is checked, once its hash is in a block. The
    // in-memory database runs one query at a time, which hides that gap, so each save is held back here for 300 ms.
    const real = getDbHandle().db;
    const transaction = real.transaction.bind(real);
    const slow = vi.spyOn(real, "transaction").mockImplementation((async (...args: Parameters<typeof transaction>) => {
      await new Promise((r) => setTimeout(r, 300));
      return transaction(...args);
    }) as never);
    const bello = await actor(BEL, "hosp_b");
    const results = await Promise.all([
      records.createEntry(bello, "pat_03", { diagnoses: [], notes: "Hypokalaemia.", medications: [med("potassium_chloride", true)] }),
      records.createEntry(bello, "pat_03", { diagnoses: [], notes: "Fluid overload.", medications: [med("spironolactone", true)] }),
    ]).finally(() => slow.mockRestore());
    expect(results.map((r) => r.saved).sort()).toEqual([false, true]);
    const blocked = results.find((r) => !r.saved);
    if (blocked && !blocked.saved) expect(blocked.conflict.ruleId).toBe("CR17");
    expect((await records.verifyChain("pat_03")).valid).toBe(true);
  });
});

describe("FR1 consent (Emeka Nwosu)", () => {
  let grantId = "";
  it("TC-FR1-01 a doctor's request leaves the history hidden and shows as pending", async () => {
    const okafor = await actor(OKA);
    await refuses(records.getTimeline(okafor, "pat_08"), 403);
    await consent.requestAccess(okafor, "pat_08");
    const list = await consent.listAccess(await actor("usr_pat_08"));
    expect(list.pending.map((p) => p.practitioner).sort()).toEqual(["Dr Chiamaka Okafor", "Dr Oluwaseun Adebayo"]);
    grantId = list.pending.find((p) => p.practitioner === "Dr Oluwaseun Adebayo")!.id;
  });
  it("TC-FR1-02/03 approval in the wallet opens the 5-record timeline", async () => {
    const emeka = await actor("usr_pat_08");
    await refuses(records.getTimeline(await actor(ADE), "pat_08"), 403);
    const tx = await sign("usr_pat_08", "grantAccess", [walletOf(ADE)]);
    const res = await consent.confirmGrant(emeka, grantId, tx);
    expect(res.status).toBe("GRANTED");
    const tl = await records.getTimeline(await actor(ADE), "pat_08");
    expect(tl.records.length).toBe(5);
    expect(new Set(tl.records.map((r) => r.hospitalId)).size).toBe(2);
  });
  it("a grant cannot be confirmed with someone else's transaction", async () => {
    const emeka = await actor("usr_pat_08");
    const other = (await consent.listAccess(emeka)).pending[0];
    const tx = await sign("usr_pat_08", "grantAccess", [walletOf(BEL)]); // grants Bello, not Okafor
    await refuses(consent.confirmGrant(emeka, other.id, tx), 400);
  });
  it("TC-FR1-04 revocation ends access", async () => {
    const emeka = await actor("usr_pat_08");
    const tx = await sign("usr_pat_08", "revokeAccess", [walletOf(ADE)]);
    await consent.confirmRevoke(emeka, grantId, tx);
    await refuses(records.getTimeline(await actor(ADE), "pat_08"), 403);
    const log = await consent.auditLog(emeka);
    expect(log.some((e) => e.kind === "REVOKE" && e.verifiedOnChain)).toBe(true);
  });
  it("TC-FR1-05 declining needs no transaction and grants nothing", async () => {
    const emeka = await actor("usr_pat_08");
    const pending = (await consent.listAccess(emeka)).pending.find((p) => p.practitioner === "Dr Chiamaka Okafor")!;
    await consent.declineRequest(emeka, pending.id);
    await refuses(records.getTimeline(await actor(OKA), "pat_08"), 403);
  });
  it("a patient cannot read another patient's record", async () => {
    await refuses(records.getTimeline(await actor("usr_pat_01"), "pat_08"), 403);
  });
});

describe("FR8 unified timeline", () => {
  it("TC-FR8 the patient sees both hospitals, with the disputed record linked to its correction", async () => {
    const tl = await records.getTimeline(await actor("usr_pat_08"), "pat_08");
    expect(tl.records.length).toBe(5);
    expect(tl.hospitals.length).toBe(2);
    expect(tl.records.find((r) => r.id === "rec_0019")!.status).toBe("DISPUTED");
    expect(tl.records.find((r) => r.id === "rec_0021")!.contradictsRecordId).toBe("rec_0019");
    const dates = tl.records.map((r) => r.timestamp);
    expect([...dates].sort().reverse()).toEqual(dates);
  });
});

describe("FR2 Glass-Break (Musa Ibrahim)", () => {
  it("TC-FR2-02 an unverified practitioner's override reverts", async () => {
    await expect(sign(DOUGLAS, "emergencyAccess", [walletOf("usr_pat_04"), idHash("hosp_b")])).rejects.toThrow(/Unauthorised practitioner/);
  });
  it("TC-FR2-01/03 a verified doctor's override opens the record and is on the audit log", async () => {
    const okafor = await actor(OKA);
    await refuses(records.getTimeline(okafor, "pat_04"), 403);
    const tx = await sign(OKA, "emergencyAccess", [walletOf("usr_pat_04"), idHash("hosp_a")]);
    await consent.confirmEmergencyAccess(okafor, "pat_04", tx);
    const tl = await records.getTimeline(okafor, "pat_04");
    expect(tl.records.some((r) => r.notes.includes("penicillin"))).toBe(true);
    const log = await consent.auditLog(await actor("usr_pat_04"));
    const entry = log.find((e) => e.kind === "OVERRIDE")!;
    expect(entry.licenseNo).toBe("MDCN/SEED/0002");
    expect(entry.verifiedOnChain).toBe(true);
  });
});

describe("FR4 Immutable Addendum (Folake Adeyemi)", () => {
  it("TC-FR3-06 an NSAID is blocked while the ulcer diagnosis is active", async () => {
    const res = await records.checkPrescription(await actor(BEL, "hosp_b"), "pat_05", { diagnoses: [], notes: "", medications: [med("ibuprofen")] });
    expect(res.conflict?.ruleId).toBe("CR03");
  });
  it("TC-FR4-01 the dispute adds a linked record, relabels the original and anchors the addendum", async () => {
    const before = await db.select().from(t.clinicalRecords).where(eq(t.clinicalRecords.id, "rec_0011"));
    const res = await records.disputeRecord(await actor(BEL, "hosp_b"), "rec_0011", { correctedDiagnoses: [], notes: "Endoscopy in February 2026 showed normal mucosa; findings consistent with reflux, not ulcer." });
    const [orig] = await db.select().from(t.clinicalRecords).where(eq(t.clinicalRecords.id, "rec_0011"));
    const [add] = await db.select().from(t.clinicalRecords).where(eq(t.clinicalRecords.id, res.addendumId));
    expect(orig.status).toBe("DISPUTED");
    expect(orig.notes).toBe(before[0].notes); // content untouched
    expect(orig.recordHash).toBe(before[0].recordHash);
    expect(add.contradictsRecordId).toBe("rec_0011");
    expect((await db.select().from(t.disputes).where(eq(t.disputes.newAddendumId, add.id))).length).toBe(1);
    expect(await read<string>("recordHash", [idHash(add.id)])).toBe("0x" + add.recordHash);
    expect((await records.verifyChain("pat_05")).valid).toBe(true);
  });
  it("TC-FR3-07 after the dispute the NSAID is allowed", async () => {
    const res = await records.checkPrescription(await actor(BEL, "hosp_b"), "pat_05", { diagnoses: [], notes: "", medications: [med("ibuprofen")] });
    expect(res.allowed).toBe(true);
  });
  it("a record cannot be disputed twice", async () => {
    await refuses(records.disputeRecord(await actor(BEL, "hosp_b"), "rec_0011", { correctedDiagnoses: [], notes: "Second attempt at the same record." }), 400);
  });
  it("TC-FR4-02 the service layer has no delete operation", () => {
    expect(Object.keys(records).some((k) => /delete|remove/i.test(k))).toBe(false);
  });
});

describe("FR5/FR6 laboratory workflow", () => {
  let fbc = "", cxr = "";
  it("TC-FR5-01 an order issues one token per department with separate lifetimes, registered on the ledger", async () => {
    const res = await lab.createRequisition(await actor(ADE), "pat_06", {
      targetHospitalId: "hosp_a",
      items: [{ departmentId: "dep_a_haematology", investigation: "Full blood count" }, { departmentId: "dep_a_radiology", investigation: "Chest X-ray, PA view" }],
      indication: "Query pneumonia.",
    });
    expect(res.requests.length).toBe(2);
    [fbc, cxr] = res.requests.map((r) => r.id);
    const hours = res.requests.map((r) => Math.round((new Date(r.expiresAt).getTime() - Date.now()) / 3600_000));
    expect(hours).toEqual([24, 336]);
    for (const r of res.requests) expect(await read<boolean>("isTokenValid", ["0x" + r.tokenHash])).toBe(true);
  });
  it("TC-FR6-01 the Haematology queue shows only Haematology requisitions and no clinical history", async () => {
    const q = await lab.labQueue(await actor(HAEM));
    const codes = q.requests.map((r) => r.code);
    expect(codes).toEqual(expect.arrayContaining(["LRQ-0001", "LRQ-0004", "LRQ-0005"]));
    expect(codes).not.toContain("LRQ-0002");
    expect(q.requests.find((r) => r.code === "LRQ-0004")!.expired).toBe(true);
    expect(JSON.stringify(q)).not.toMatch(/pneumonia"|diagnosis|prescribed/i);
    expect(q.requests[0].patient).toMatch(/^[A-Z]\. /); // initial and surname only
  });
  it("TC-FR6-02/03 a result is accepted once, anchored, and the token cannot be reused", async () => {
    const tech = await actor(HAEM);
    const req = await lab.labRequestForUpload(tech, "lrq_0001");
    const res = await lab.uploadResult(tech, "lrq_0001", { token: req.token!, result: "Hb 12.1 g/dL; WBC 14.2", comment: "Neutrophilia." });
    expect(res.txHash).toMatch(/^0x/);
    expect(await read<boolean>("isTokenValid", ["0x" + req.tokenHash])).toBe(false);
    await refuses(lab.uploadResult(tech, "lrq_0001", { token: req.token!, result: "again" }), 400);
    expect((await lab.labQueue(tech)).requests.map((r) => r.code)).not.toContain("LRQ-0001");
  });
  it("TC-FR6-04 an expired token is rejected", async () => {
    const tech = await actor(HAEM);
    const req = await lab.labRequestForUpload(tech, "lrq_0004");
    await refuses(lab.uploadResult(tech, "lrq_0004", { token: req.token!, result: "MTB not detected" }), 400);
  });
  it("TC-FR6-05 a technician cannot open or upload to another department's requisition", async () => {
    const tech = await actor(HAEM);
    await refuses(lab.labRequestForUpload(tech, "lrq_0002"), 403);
    await refuses(lab.uploadResult(tech, "lrq_0002", { token: "seed-secret-cxr-0002", result: "x" }), 403);
  });
  it("a wrong token is rejected", async () => {
    await refuses(lab.uploadResult(await actor(HAEM), "lrq_0005", { token: "guess", result: "x" }), 403);
  });
  it("TC-FR6-06 a technician cannot read a timeline", async () => {
    await refuses(records.getTimeline(await actor(HAEM), "pat_06"), 403);
  });
  it("TC-FR6-07 the ordering physician and the patient can open the result; another doctor sees it sealed", async () => {
    const mine = await lab.doctorOrders(await actor(ADE));
    expect(mine.find((o) => o.code === "LRQ-0001")!.result).toContain("Hb 12.1");
    const own = await records.getTimeline(await actor("usr_pat_06"), "pat_06");
    expect(own.labs.find((l) => l.code === "LRQ-0001")!.result).toContain("Hb 12.1");
    const tx = await sign("usr_pat_06", "grantAccess", [walletOf(OKA)]);
    expect(tx).toMatch(/^0x/);
    const other = await records.getTimeline(await actor(OKA), "pat_06");
    const sealed = other.labs.find((l) => l.code === "LRQ-0001")!;
    expect(sealed.result).toBeNull();
    expect(sealed.sealed).toBe(true);
  });
  it("FR6 images: anything that is not a JPEG or PNG, too many images or too many bytes is refused without using the token", async () => {
    const rad = await actor(RAD);
    const req = await lab.labRequestForUpload(rad, cxr);
    const upload = (images: Array<{ name: string; data: string }>, result = "x") => lab.uploadResult(rad, cxr, { token: req.token!, result, images });
    await refuses(upload([{ name: "film.jpg", data: b64("<svg onload=alert(1)>") }]), 400); // the name says JPEG, the bytes do not
    await refuses(upload([{ name: "report.pdf", data: b64("%PDF-1.7") }]), 400);
    await refuses(upload(Array.from({ length: 5 }, () => ({ name: "a.jpg", data: b64(JPEG) }))), 400);
    await refuses(upload([{ name: "big.jpg", data: b64(Buffer.concat([JPEG, Buffer.alloc(3_000_000)])) }]), 400);
    await refuses(upload([], "   "), 400); // neither findings nor an image
    expect(await read<boolean>("isTokenValid", ["0x" + req.tokenHash])).toBe(true);
  });
  it("FR6 images: the radiology technician uploads the films; only the patient and the ordering physician can open them", async () => {
    const rad = await actor(RAD);
    const req = await lab.labRequestForUpload(rad, cxr);
    const res = await lab.uploadResult(rad, cxr, {
      token: req.token!, result: "Right lower zone consolidation.",
      images: [{ name: "C:\\fakepath\\../PA view.jpg", data: b64(JPEG) }, { name: "lateral.png", data: b64(PNG) }],
    });
    expect(res.images).toBe(2);
    const patient = await actor("usr_pat_06");
    const item = (await records.getTimeline(patient, "pat_06")).labs.find((l) => l.id === cxr)!;
    expect(item.images.map((i) => i.name)).toEqual(["PA view.jpg", "lateral.png"]); // the path is stripped from the name
    const [pa, lateral] = item.images;
    expect((await lab.labImage(patient, pa.id)).bytes.equals(JPEG)).toBe(true);
    expect((await lab.labImage(await actor(ADE), lateral.id)).type).toBe("image/png");
    expect((await lab.doctorOrders(await actor(ADE))).find((o) => o.id === cxr)!.images.length).toBe(2);
    expect((await lab.labHistory(rad)).find((h) => h.code === res.code)!.images).toBe(2);
    // Okafor has the patient's consent (granted above) but did not order the test: he sees neither the result nor its images.
    expect((await records.getTimeline(await actor(OKA), "pat_06")).labs.find((l) => l.id === cxr)!.images).toEqual([]);
    await refuses(lab.labImage(await actor(OKA), pa.id), 403);
    await refuses(lab.labImage(rad, pa.id), 403); // the technician who uploaded it
    await refuses(lab.labImage(await actor("usr_pat_01"), pa.id), 403); // another patient
  });
  it("FR6 images: each image is stored encrypted and its fingerprint is inside the anchored result, so a swapped image is refused", async () => {
    const [result] = await db.select().from(t.labResults).where(eq(t.labResults.requestId, cxr));
    const images = await db.select().from(t.labImages).where(eq(t.labImages.resultId, result.id));
    const pa = images.find((i) => i.position === 1)!;
    expect(pa.payload).not.toContain(b64(JPEG).slice(0, 12));
    const plaintext = decryptFor(ADE, result.resultPayload);
    expect(sha256(plaintext)).toBe(result.resultHash); // the hash anchored on the ledger
    expect(JSON.parse(plaintext).images.map((i: { sha256: string }) => i.sha256)).toEqual([sha256(JPEG), sha256(PNG)]);
    await db.update(t.labImages).set({ payload: encryptFor(ADE, PNG) }).where(eq(t.labImages.id, pa.id));
    await refuses(lab.labImage(await actor("usr_pat_06"), pa.id), 409);
    await db.update(t.labImages).set({ payload: pa.payload }).where(eq(t.labImages.id, pa.id));
    expect((await lab.labImage(await actor("usr_pat_06"), pa.id)).bytes.equals(JPEG)).toBe(true);
  });
  it("two uploads for the same requisition at the same moment: one is accepted, the other refused with a clear message", async () => {
    const tech = await actor(HAEM);
    const req = await lab.labRequestForUpload(tech, fbc);
    const outcomes = await Promise.allSettled([1, 2].map((n) => lab.uploadResult(tech, fbc, { token: req.token!, result: `Upload ${n}: Hb 11.8 g/dL` })));
    expect(outcomes.filter((o) => o.status === "fulfilled").length).toBe(1);
    expect((outcomes.find((o) => o.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ status: 400 });
    expect((await db.select().from(t.labResults).where(eq(t.labResults.requestId, fbc))).length).toBe(1);
  });
});

// The threats of docs/threat-model.md (section 3) that the tests above do not already cover. Several play an insider
// who can write to the database, or someone holding the relayer's key, to show what the ledger still prevents.
describe("delegated laboratory tokens: threat model", () => {
  let reqs: Array<{ id: string; tokenHash: string }> = [];
  const secretOf = async (id: string) => (await db.select().from(t.labRequests).where(eq(t.labRequests.id, id)))[0].tokenSecret;
  const resultsFor = (id: string) => db.select().from(t.labResults).where(eq(t.labResults.requestId, id));
  const valid = (hash: string) => read<boolean>("isTokenValid", ["0x" + hash]);
  const ledgerRefuses = (p: Promise<unknown>) => expect(p).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/ledger/) });
  const anchored = async (tokenHash: string) =>
    (await chain().publicClient.getContractEvents({ address: contractAddress(), abi: prmsAbi, eventName: "ResultAnchored", args: { tokenHash: `0x${tokenHash}` }, fromBlock: 0n }))
      .map((e) => ({ resultHash: e.args.resultHash, txHash: e.transactionHash }));
  const inAnHour = () => BigInt(Math.floor(Date.now() / 1000) + 3600);

  beforeAll(async () => {
    // Two Haematology tests and one Radiology test, each with its own token.
    const res = await lab.createRequisition(await actor(ADE), "pat_06", {
      targetHospitalId: "hosp_a",
      items: [
        { departmentId: "dep_a_haematology", investigation: "Erythrocyte sedimentation rate" },
        { departmentId: "dep_a_haematology", investigation: "Blood film for malaria parasites" },
        { departmentId: "dep_a_radiology", investigation: "Abdominal ultrasound" },
      ],
      indication: "Fever of unknown origin.",
    });
    reqs = res.requests;
  });

  it("TC-TOK-01 the secret goes to the receiving department only: never to the doctor or the patient; only its hash is public", async () => {
    const secrets = await Promise.all(reqs.map((r) => secretOf(r.id)));
    for (const s of secrets) expect(s).toMatch(/^[0-9a-f]{64}$/); // 256 random bits: guessing is not a practical attack
    expect(new Set(secrets).size).toBe(3);
    const seenByOthers = JSON.stringify([reqs, await lab.doctorOrders(await actor(ADE)), await records.getTimeline(await actor("usr_pat_06"), "pat_06"), await lab.labQueue(await actor(HAEM))]);
    for (const s of secrets) expect(seenByOthers).not.toContain(s);
    for (const r of reqs) expect(await valid(r.tokenHash)).toBe(true);
  });

  it("TC-TOK-02 a leaked token is useless outside its department: another hospital's Haematology, another department, other roles", async () => {
    const [esr] = reqs;
    const token = await secretOf(esr.id);
    for (const outsider of ["usr_lab_c", "usr_lab_d", RAD]) {
      await refuses(lab.labRequestForUpload(await actor(outsider), esr.id), 403);
      await refuses(lab.uploadResult(await actor(outsider), esr.id, { token, result: "forged" }), 403);
    }
    for (const other of [ADE, OJO, "usr_pat_06"]) await refuses(lab.uploadResult(await actor(other), esr.id, { token, result: "forged" }), 403);
    expect(await resultsFor(esr.id)).toEqual([]);
    expect(await valid(esr.tokenHash)).toBe(true);
  });

  it("TC-TOK-03 a token fits its own requisition only, even within the same department", async () => {
    const [esr, film] = reqs;
    await refuses(lab.uploadResult(await actor(HAEM), film.id, { token: await secretOf(esr.id), result: "swapped" }), 403);
    expect(await resultsFor(film.id)).toEqual([]);
    expect([await valid(esr.tokenHash), await valid(film.tokenHash)]).toEqual([true, true]);
  });

  it("TC-TOK-04 the ledger binds the result to its token: the anchored hash is the hash of what the doctor decrypts", async () => {
    const [esr] = reqs;
    const tech = await actor(HAEM);
    const up = await lab.uploadResult(tech, esr.id, { token: (await lab.labRequestForUpload(tech, esr.id)).token!, result: "ESR 48 mm/h" });
    const [row] = await resultsFor(esr.id);
    expect(await anchored(esr.tokenHash)).toEqual([{ resultHash: "0x" + sha256(decryptFor(ADE, row.resultPayload)), txHash: up.txHash }]);
    const [, , exists, used] = await read<[string, bigint, boolean, boolean]>("labTokens", ["0x" + esr.tokenHash]);
    expect([exists, used]).toEqual([true, true]);
    expect((await lab.labRequestForUpload(tech, esr.id)).token).toBeNull(); // no longer handed out
  });

  it("TC-TOK-05 replay through the database: marking a used requisition open again does not reopen its token", async () => {
    const [esr] = reqs;
    await db.update(t.labRequests).set({ status: "PENDING" }).where(eq(t.labRequests.id, esr.id));
    await ledgerRefuses(lab.uploadResult(await actor(HAEM), esr.id, { token: await secretOf(esr.id), result: "ESR 5 mm/h (overwrite)" }));
    expect((await resultsFor(esr.id)).length).toBe(1);
    await db.update(t.labRequests).set({ status: "FULFILLED" }).where(eq(t.labRequests.id, esr.id));
  });

  it("TC-TOK-06 an expired token cannot be revived by moving its expiry in the database: the ledger keeps the original", async () => {
    const [q] = await db.select().from(t.labRequests).where(eq(t.labRequests.id, "lrq_0004"));
    expect(await valid(q.childTokenHash)).toBe(false);
    await db.update(t.labRequests).set({ expiresAt: new Date(Date.now() + 24 * 3600_000) }).where(eq(t.labRequests.id, q.id));
    await ledgerRefuses(lab.uploadResult(await actor(HAEM), q.id, { token: q.tokenSecret, result: "MTB not detected" }));
    await db.update(t.labRequests).set({ expiresAt: q.expiresAt }).where(eq(t.labRequests.id, q.id));
    expect(await resultsFor(q.id)).toEqual([]);
  });

  it("TC-TOK-07 re-pointing a requisition to another department in the database does not move its token", async () => {
    const [, film] = reqs;
    const rad = await actor(RAD);
    const token = await secretOf(film.id);
    await db.update(t.labRequests).set({ departmentId: "dep_a_radiology" }).where(eq(t.labRequests.id, film.id));
    await refuses(lab.uploadResult(rad, film.id, { token, result: "forged" }), 403); // the token hash covers the department
    // An insider who also recomputes the hash for the new department has made a token the ledger never registered.
    const [q] = await db.select().from(t.labRequests).where(eq(t.labRequests.id, film.id));
    await db.update(t.labRequests).set({ childTokenHash: lab.childTokenHash(q.parentRequisitionId, "dep_a_radiology", token) }).where(eq(t.labRequests.id, film.id));
    await ledgerRefuses(lab.uploadResult(rad, film.id, { token, result: "forged" }));
    await db.update(t.labRequests).set({ departmentId: "dep_a_haematology", childTokenHash: film.tokenHash }).where(eq(t.labRequests.id, film.id));
    expect(await resultsFor(film.id)).toEqual([]);
    expect(await valid(film.tokenHash)).toBe(true);
  });

  it("TC-TOK-08 the contract enforces the rules itself: only the relayer writes, a token is registered once, used once, before expiry", async () => {
    const [esr, film] = reqs;
    const junk = "0x" + sha256("junk");
    const [expired] = await db.select().from(t.labRequests).where(eq(t.labRequests.id, "lrq_0004"));
    // A technician's or a doctor's own wallet cannot anchor or register, even with a real token hash.
    await expect(sign(HAEM, "anchorResult", ["0x" + film.tokenHash, junk])).rejects.toThrow(/Only the relayer/);
    await expect(sign(ADE, "registerToken", ["0x" + sha256("new token"), idHash("dep_a_haematology"), inAnHour()])).rejects.toThrow(/Only the relayer/);
    // The relayer's key is held to the same rules as the server.
    await expect(sign(1, "registerToken", ["0x" + film.tokenHash, idHash("dep_a_radiology"), inAnHour()])).rejects.toThrow(/already registered/);
    await expect(sign(1, "anchorResult", ["0x" + esr.tokenHash, junk])).rejects.toThrow(/already used/);
    await expect(sign(1, "anchorResult", ["0x" + expired.childTokenHash, junk])).rejects.toThrow(/expired/);
    await expect(sign(1, "anchorResult", ["0x" + sha256("never registered"), junk])).rejects.toThrow(/Unknown token/);
    expect(await valid(film.tokenHash)).toBe(true);
  });

  it("TC-TOK-09 relayer key compromise: the registrar replaces the key, the old key is shut out, and the server fails closed until it has the new one", async () => {
    const [, film] = reqs;
    const tech = await actor(HAEM);
    const serverKey = accountAt(1).address;
    await sign(REGISTRAR, "setRelayer", [accountAt(59).address]);
    try {
      await expect(sign(1, "anchorResult", ["0x" + film.tokenHash, "0x" + sha256("forged")])).rejects.toThrow(/Only the relayer/);
      // The server still has the old key: the upload is refused, nothing is saved, and the token stays usable.
      await refuses(lab.uploadResult(tech, film.id, { token: (await lab.labRequestForUpload(tech, film.id)).token!, result: "No parasites seen" }), 502);
      expect(await resultsFor(film.id)).toEqual([]);
      expect((await db.select().from(t.labRequests).where(eq(t.labRequests.id, film.id)))[0].status).toBe("PENDING");
      expect(await valid(film.tokenHash)).toBe(true);
      await sign(59, "registerToken", ["0x" + sha256("written with the new key"), idHash("dep_a_haematology"), inAnHour()]);
    } finally {
      // Giving the server its new key is a configuration change; here the registrar points the contract back at the key the tests' server holds.
      await sign(REGISTRAR, "setRelayer", [serverKey]);
    }
    const up = await lab.uploadResult(tech, film.id, { token: (await lab.labRequestForUpload(tech, film.id)).token!, result: "No parasites seen" });
    expect(up.txHash).toMatch(/^0x/);
  });

  it("TC-TOK-10 residual risk: until it is replaced, a stolen relayer key can spend an open token; the upload is then refused and the false anchor is detectable", async () => {
    const [, , scan] = reqs;
    const rad = await actor(RAD);
    const forged = "0x" + sha256("forged result");
    await sign(1, "anchorResult", ["0x" + scan.tokenHash, forged]); // the attacker, using the relayer's key directly
    await ledgerRefuses(lab.uploadResult(rad, scan.id, { token: (await lab.labRequestForUpload(rad, scan.id)).token!, result: "Normal study" }));
    // Detection: the ledger holds a result hash for this token that matches no stored result.
    expect((await anchored(scan.tokenHash)).map((a) => a.resultHash)).toEqual([forged]);
    expect(await resultsFor(scan.id)).toEqual([]);
  });
});

describe("FR8 the patient's record extract (download or print)", () => {
  it("one hospital's extract keeps the correction another hospital made, beneath the entry it corrects", async () => {
    const tl = await records.getTimeline(await actor("usr_pat_08"), "pat_08");
    expect(extractHospitals(tl).map((h) => h.id)).toEqual(expect.arrayContaining(["hosp_a", "hosp_b"]));
    const a = recordExtract(tl, "hosp_a");
    expect(a.scope?.id).toBe("hosp_a");
    expect(a.entries.every((e) => e.record.hospitalId === "hosp_a")).toBe(true);
    expect(a.entries.find((e) => e.record.id === "rec_0019")!.correction?.id).toBe("rec_0021");
    expect(a.entries.map((e) => e.record.id)).not.toContain("rec_0021"); // printed beneath, not a second time
    expect(a.diagnoses).toContain(diagnosisName("malaria"));
    expect(a.diagnoses).not.toContain(diagnosisName("typhoid_fever")); // replaced by the correction
    expect(a.labs.map((l) => l.code)).toContain("LRQ-0003"); // performed by Hospital A's laboratory

    const b = recordExtract(tl, "hosp_b");
    expect(b.entries.find((e) => e.record.id === "rec_0021")!.corrects?.id).toBe("rec_0019"); // names what it corrects
    expect(b.entries.map((e) => e.record.id)).not.toContain("rec_0019");
    expect(b.labs.map((l) => l.code)).toContain("LRQ-0003"); // ordered from Hospital B

    const all = recordExtract(tl, "all");
    expect(all.scope).toBeNull();
    const printed = all.entries.flatMap((e) => (e.correction ? [e.record.id, e.correction.id] : [e.record.id]));
    expect([...printed].sort()).toEqual(tl.records.map((r) => r.id).sort()); // every entry, each once
  });
});

describe("FR7 nursing (Halima Yusuf)", () => {
  it("TC-FR7-04 the ward list is the three admitted patients, and another hospital's nurse is refused", async () => {
    const ward = await records.wardList(await actor(OJO));
    expect(ward.patients.map((p) => p.bed)).toEqual(["02", "04", "07"]);
    await refuses(records.careSummary(await actor(DAN), "pat_07"), 403);
    await refuses(records.careSummary(await actor(OJO), "pat_01"), 403); // not admitted
  });
  it("TC-FR7-01 a nurse's vitals are saved under her name and anchored", async () => {
    const ojo = await actor(OJO);
    const res = await records.recordObservation(ojo, "pat_07", { vitals: { temperature_c: 36.9, pulse_bpm: 86, respiratory_rate: 18, blood_pressure: "138/90", spo2_percent: 98 }, notes: "Evening vitals." });
    const sum = await records.careSummary(ojo, "pat_07");
    expect(sum.observations[0].id).toBe(res.recordId);
    expect(sum.observations[0].author).toBe("Nurse Funmilayo Ojo");
    expect(sum.diagnoses).toContain("Pregnancy");
    // The ward list shows this latest observation, not an earlier one.
    const bed = (await records.wardList(ojo)).patients.find((p) => p.patientId === "pat_07")!;
    expect(bed.lastObservationAt).toBe(res.timestamp);
    expect(bed.lastVitals?.pulse_bpm).toBe(86);
  });
  it("rejects impossible vital signs", async () => {
    await refuses(records.recordObservation(await actor(OJO), "pat_07", { vitals: { temperature_c: 99 }, notes: "" }), 400);
  });
  it("TC-FR7-02/03 a nurse cannot prescribe, dispute, order tests or read the full timeline", async () => {
    const ojo = await actor(OJO);
    await refuses(records.createEntry(ojo, "pat_07", { diagnoses: ["malaria"], notes: "x", medications: [] }), 403);
    await refuses(records.disputeRecord(ojo, "rec_0016", { correctedDiagnoses: [], notes: "not allowed for nurses" }), 403);
    await refuses(lab.createRequisition(ojo, "pat_07", { targetHospitalId: "hosp_a", items: [], indication: "" }), 403);
    await refuses(records.getTimeline(ojo, "pat_07"), 403);
  });
  it("TC-FR3-04/05 the engine blocks an ACE inhibitor in pregnancy and allows nifedipine", async () => {
    const okafor = await actor(OKA);
    const blocked = await records.createEntry(okafor, "pat_07", { diagnoses: [], notes: "BP still high.", medications: [med("lisinopril", true)] });
    expect(blocked.saved).toBe(false);
    const ok = await records.createEntry(okafor, "pat_07", { diagnoses: [], notes: "BP still high.", medications: [med("nifedipine", true)] });
    expect(ok.saved).toBe(true);
  });
  it("a doctor can admit a patient to a ward of the working hospital only", async () => {
    const bello = await actor(BEL, "hosp_b");
    await refuses(records.createEntry(bello, "pat_03", { diagnoses: [], notes: "Admit.", medications: [], admission: { departmentId: "dep_a_medical_ward" } }), 400);
    const ok = await records.createEntry(bello, "pat_03", { diagnoses: [], notes: "Admit for observation.", medications: [], admission: { departmentId: "dep_b_emergency_ward", bed: "01" } });
    expect(ok.saved && ok.admittedTo).toBe("Emergency Ward");
    expect((await records.wardList(await actor(DAN))).patients.map((p) => p.patientId)).toContain("pat_03");
  });
});

describe("FR9 admitting a hospital (registrar)", () => {
  it("TC-FR9-02 the contract rejects an admin wallet that is already bound", async () => {
    const reg = await actor(REGISTRAR);
    const app = (await registry.registryOverview(reg)).applications.find((a) => a.reference === "HSP-APP-0010")!;
    expect(app.walletBoundTo).toBe("HSP-0003");
    await expect(sign(REGISTRAR, "registerHospital", [app.plannedIdHash, app.adminWallet])).rejects.toThrow(/already bound/);
  });
  it("TC-FR9-01 approval records the hospital and lets its administrator in", async () => {
    const reg = await actor(REGISTRAR);
    const app = (await registry.registryOverview(reg)).applications.find((a) => a.reference === "HSP-APP-0009")!;
    const tx = await sign(REGISTRAR, "registerHospital", [app.plannedIdHash, app.adminWallet]);
    const res = await registry.confirmHospitalApproval(reg, app.id, tx);
    expect(res.code).toBe("HSP-0009");
    const [admin] = await db.select().from(t.users).where(eq(t.users.email, "h.mohammed@prms.test"));
    const hauwa = await actor(admin.id);
    expect(hauwa.role).toBe("hospital_admin");
    const profile = await registry.hospitalProfile(hauwa);
    expect(profile.departments.map((d) => d.name).sort()).toEqual(["Haematology", "Radiology"]);
    expect((await registry.registryOverview(reg)).hospitals.length).toBe(9);
  });
  it("only the registrar's wallet can register a hospital", async () => {
    await expect(sign(ADMIN_A, "registerHospital", [idHash("hosp_x"), walletOf(UMEH)])).rejects.toThrow(/Only the registrar/);
  });
  it("TC-FR9-03 the registrar cannot see staff or patients", async () => {
    const reg = await actor(REGISTRAR);
    await refuses(registry.listStaff(reg), 403);
    await refuses(records.getTimeline(reg, "pat_01"), 403);
    expect(JSON.stringify(await registry.registryOverview(reg))).not.toMatch(/Adebayo|MDCN/);
  });
  it("a public application is validated and queued", async () => {
    await refuses(registry.submitApplication({ name: "X", city: "Y", state: "Z", level: "secondary", facilityRegistrationNo: "N", departments: [], adminName: "A", adminEmail: "a@b.c", adminWallet: "nope", adminPassword: "password1" }), 400);
    const delta = { name: "Delta Clinic", city: "Asaba", state: "Delta", level: "primary", facilityRegistrationNo: "DT/1", departments: ["Haematology"], adminName: "Ada Obi", adminEmail: "ada@delta.test", adminWallet: accountAt(58).address, adminPassword: "password1" };
    // An administrator email or wallet that already belongs to an account would make the approval fail after the
    // registrar had signed, so such an application is refused at once.
    await refuses(registry.submitApplication({ ...delta, adminEmail: "emeka@prms.test" }), 400);
    await refuses(registry.submitApplication({ ...delta, adminWallet: walletOf("usr_pat_08") }), 400);
    const res = await registry.submitApplication(delta);
    expect(res.reference).toBe("HSP-APP-0011");
    await refuses(registry.submitApplication({ ...delta, name: "Delta Clinic Annex" }), 400); // same administrator, still waiting
  });
  it("an application whose administrator email has since been taken cannot be approved", async () => {
    // A patient registers with the administrator's email while the application waits for the registrar.
    const reg = await actor(REGISTRAR);
    const before = (await registry.registryOverview(reg)).applications.find((a) => a.reference === "HSP-APP-0011")!;
    expect(before.conflict).toBeNull();
    await registry.createUserWithPassword({ name: "Ada Obi", email: "ada@delta.test", passwordHash: "x", role: "patient" });
    const after = (await registry.registryOverview(reg)).applications.find((a) => a.reference === "HSP-APP-0011")!;
    expect(after.conflict).toMatch(/email/);
  });
});

describe("FR10 hospital administration (Hospital A)", () => {
  it("TC-FR10-01..03 a practitioner gains the override only after her own administrator verifies her", async () => {
    await expect(sign(UMEH, "emergencyAccess", [walletOf("usr_pat_02"), idHash("hosp_a")])).rejects.toThrow(/Unauthorised/);
    expect(await consent.searchPatients(await actor(UMEH), "Bakare")).toEqual([]); // not even names until verified
    const kemi = await actor(ADMIN_A);
    const staff = (await registry.listStaff(kemi)).staff;
    const umeh = staff.find((s) => s.userId === UMEH)!;
    expect(umeh.status).toBe("PENDING_VERIFICATION");
    const target = await registry.staffTxTarget(kemi, umeh.affiliationId);
    const tx = await sign(ADMIN_A, "verifyPractitioner", [target.wallet, target.licenseNo]);
    await registry.confirmStaffVerification(kemi, umeh.affiliationId, tx);
    expect(await read<boolean>("isVerifiedAt", [walletOf(UMEH), idHash("hosp_a")])).toBe(true);
    expect((await consent.searchPatients(await actor(UMEH), "Bakare")).map((p) => p.id)).toEqual(["pat_02"]);
    const tx2 = await sign(UMEH, "emergencyAccess", [walletOf("usr_pat_02"), idHash("hosp_a")]);
    await consent.confirmEmergencyAccess(await actor(UMEH), "pat_02", tx2);
    expect((await records.getTimeline(await actor(UMEH), "pat_02")).records.length).toBeGreaterThan(0);
  });
  it("TC-FR10-04 the staff list holds Hospital A only, including the visiting consultant", async () => {
    const staff = (await registry.listStaff(await actor(ADMIN_A))).staff;
    expect(staff.map((s) => s.name)).toContain("Dr Aminu Bello");
    expect(staff.find((s) => s.name === "Dr Aminu Bello")!.alsoAt).toEqual(["Mainland General Hospital"]);
    expect(staff.map((s) => s.name)).not.toContain("Dr Tari Douglas");
    expect(staff.length).toBe(7);
  });
  it("TC-FR10-05 an administrator cannot act on another hospital's practitioner", async () => {
    const kemi = await actor(ADMIN_A);
    const [aff] = await db.select().from(t.staffAffiliations).where(eq(t.staffAffiliations.userId, DOUGLAS));
    await refuses(registry.staffTxTarget(kemi, aff.id), 403);
    // On the contract, her signature would verify him at HER hospital, never at his.
    await sign(ADMIN_A, "verifyPractitioner", [walletOf(DOUGLAS), "MDCN/SEED/0004"]);
    expect(await read<boolean>("isVerifiedAt", [walletOf(DOUGLAS), idHash("hosp_b")])).toBe(false);
  });
  it("TC-FR10-06 a suspended technician cannot upload until re-verified", async () => {
    const kemi = await actor(ADMIN_A);
    const zainab = (await registry.listStaff(kemi)).staff.find((s) => s.userId === RAD)!;
    const req = await lab.labRequestForUpload(await actor(RAD), "lrq_0002"); // opened while still verified
    await registry.confirmStaffSuspension(kemi, zainab.affiliationId, await sign(ADMIN_A, "suspendPractitioner", [walletOf(RAD)]));
    expect((await lab.labQueue(await actor(RAD))).requests).toEqual([]); // a suspended technician sees no requisitions
    await refuses(lab.labRequestForUpload(await actor(RAD), "lrq_0002"), 403); // nor one opened by its address, nor its token
    await refuses(lab.uploadResult(await actor(RAD), "lrq_0002", { token: req.token!, result: "Clear lung fields." }), 403);
    await registry.confirmStaffVerification(kemi, zainab.affiliationId, await sign(ADMIN_A, "verifyPractitioner", [walletOf(RAD), "MLSCN/SEED/0002"]));
    expect((await lab.labQueue(await actor(RAD))).requests.map((r) => r.code)).toContain("LRQ-0002");
    const ok = await lab.uploadResult(await actor(RAD), "lrq_0002", { token: req.token!, result: "Clear lung fields." });
    expect(ok.code).toBe("LRQ-0002");
  });
  it("TC-FR10-07 an administrator cannot read a patient record", async () => {
    await refuses(records.getTimeline(await actor(ADMIN_A), "pat_01"), 403);
    await refuses(consent.searchPatients(await actor(ADMIN_A), ""), 403);
  });
  it("an administrator can add a practitioner, who starts unverified", async () => {
    const kemi = await actor(ADMIN_A);
    const res = await registry.addStaff(kemi, { name: "Dr Tolani Ajayi", email: "t.ajayi@prms.test", password: "Prms@Demo2026", role: "doctor", departmentId: "dep_a_paediatrics", licenseNo: "MDCN/SEED/0099", wallet: accountAt(57).address });
    const row = (await registry.listStaff(kemi)).staff.find((s) => s.affiliationId === res.affiliationId)!;
    expect(row.status).toBe("PENDING_VERIFICATION");
    await refuses(consent.requestAccess(await actor(res.userId), "pat_01"), 403);
    await refuses(registry.addStaff(kemi, { name: "N", email: "n@prms.test", password: "Prms@Demo2026", role: "nurse", departmentId: "dep_a_haematology", licenseNo: "N1", wallet: accountAt(56).address }), 400);
  });
});

describe("FR11 routing a laboratory order / FR13 departments", () => {
  it("TC-FR11-01 and TC-FR13-02 only open laboratories of other hospitals are offered", async () => {
    const list = await lab.labDestinations(await actor(BEL, "hosp_b"));
    const names = list.map((h) => h.name);
    expect(list[0].own).toBe(true);
    expect(names).not.toContain("Aso Valley District Hospital");
    expect(names).not.toContain("Ancient City Specialist Hospital");
    const okeAdo = list.find((h) => h.id === "hosp_a")!.departments.map((d) => d.name);
    expect(okeAdo).toEqual(["Haematology", "Medical Microbiology", "Radiology"]);
  });
  it("TC-FR11-02 an order sent to Hospital A reaches Hospital A's Haematology queue only", async () => {
    const res = await lab.createRequisition(await actor(BEL, "hosp_b"), "pat_08", { targetHospitalId: "hosp_a", items: [{ departmentId: "dep_a_haematology", investigation: "Full blood count" }], indication: "Review." });
    const code = res.requests[0].code;
    expect((await lab.labQueue(await actor(HAEM))).requests.map((r) => r.code)).toContain(code);
    expect((await lab.labQueue(await actor("usr_lab_c"))).requests.map((r) => r.code)).not.toContain(code);
  });
  it("TC-FR11-03 a requisition to a closed laboratory is rejected", async () => {
    await refuses(lab.createRequisition(await actor(BEL, "hosp_b"), "pat_08", { targetHospitalId: "hosp_f", items: [{ departmentId: "dep_f_haematology", investigation: "Full blood count" }], indication: "" }), 403);
    await refuses(lab.createRequisition(await actor(BEL, "hosp_b"), "pat_08", { targetHospitalId: "hosp_a", items: [{ departmentId: "dep_a_chemical_pathology", investigation: "Fasting blood glucose" }], indication: "" }), 403);
  });
  it("TC-FR13-01/03 the administrator adds a department and opens Chemical Pathology", async () => {
    const kemi = await actor(ADMIN_A);
    const d = await registry.addDepartment(kemi, { name: "Histopathology", type: "LABORATORY" });
    await refuses(registry.addDepartment(kemi, { name: "histopathology", type: "LABORATORY" }), 400);
    const before = (await lab.labDestinations(await actor(BEL, "hosp_b"))).find((h) => h.id === "hosp_a")!.departments.map((x) => x.name);
    expect(before).not.toContain("Histopathology");
    await registry.setDepartmentSharing(kemi, "dep_a_chemical_pathology", true);
    const after = (await lab.labDestinations(await actor(BEL, "hosp_b"))).find((h) => h.id === "hosp_a")!.departments.map((x) => x.name);
    expect(after).toContain("Chemical Pathology");
    expect((await registry.staffFormOptions(kemi)).departments.map((x) => x.id)).toContain(d.id);
  });
  it("TC-FR13-04 an administrator cannot change another hospital's department or list the network", async () => {
    const kemi = await actor(ADMIN_A);
    await refuses(registry.setDepartmentSharing(kemi, "dep_b_haematology", false), 403);
    await refuses(registry.registryOverview(kemi), 403);
    expect(JSON.stringify(await registry.hospitalProfile(kemi))).not.toMatch(/Mainland|Harmattan/);
  });
});

describe("FR12 working hospital", () => {
  it("TC-FR12-01 an entry is recorded under the hospital the doctor is working at", async () => {
    const atA = await actor(BEL, "hosp_a");
    expect(atA.affiliations.length).toBe(2);
    const res = await records.createEntry(atA, "pat_02", { diagnoses: [], notes: "Seen at Oke-Ado as visiting consultant.", medications: [] });
    expect(res.saved).toBe(true);
    if (res.saved) {
      const [row] = await db.select().from(t.clinicalRecords).where(eq(t.clinicalRecords.id, res.recordId));
      expect(row.hospitalId).toBe("hosp_a");
    }
  });
  it("TC-FR12-02 a doctor with one affiliation has one hospital", async () => {
    expect((await actor(ADE)).affiliations.length).toBe(1);
  });
});

describe("expiry (run last: these move the chain's clock)", () => {
  it("TC-FR2-04 emergency access ends after one hour", async () => {
    const okafor = await actor(OKA);
    expect((await records.getTimeline(okafor, "pat_04")).records.length).toBeGreaterThan(0);
    await timeTravel(3700);
    await refuses(records.getTimeline(okafor, "pat_04"), 403);
  });
  it("consent ends after 24 hours", async () => {
    const bello = await actor(BEL, "hosp_b");
    expect((await records.getTimeline(bello, "pat_10")).records.length).toBeGreaterThan(0);
    await timeTravel(24 * 3600);
    await refuses(records.getTimeline(bello, "pat_10"), 403);
  });
  it("a hospital suspended by the registrar loses its practitioners' standing", async () => {
    // A consent given before the suspension must stop working with it.
    await sign("usr_pat_01", "grantAccess", [walletOf("usr_dr_c")]);
    expect((await records.getTimeline(await actor("usr_dr_c"), "pat_01")).patient.id).toBe("pat_01");
    expect((await consent.searchPatients(await actor("usr_dr_c"), "Okonkwo")).map((p) => p.id)).toEqual(["pat_01"]);
    const tx = await sign(REGISTRAR, "setHospitalActive", [idHash("hosp_c"), false]);
    await registry.confirmHospitalStatus(await actor(REGISTRAR), "hosp_c", tx);
    expect(await read<boolean>("isVerifiedAt", [walletOf("usr_dr_c"), idHash("hosp_c")])).toBe(false);
    await refuses(records.getTimeline(await actor("usr_dr_c"), "pat_01"), 403);
    await refuses(consent.requestAccess(await actor("usr_dr_c"), "pat_01"), 403);
    expect(await consent.searchPatients(await actor("usr_dr_c"), "Okonkwo")).toEqual([]);
    expect((await lab.labQueue(await actor("usr_lab_c"))).requests).toEqual([]);
  });
});

describe("configuration", () => {
  it("the deployed server refuses to start with a publicly known authentication secret", () => {
    const saved = { VERCEL: process.env.VERCEL, BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET };
    try {
      process.env.VERCEL = "1";
      for (const known of ["change-me-to-a-long-random-string-before-deploying", "prms-development-secret-change-me", ""]) {
        process.env.BETTER_AUTH_SECRET = known;
        expect(() => getEnv(), known || "(not set)").toThrow(/BETTER_AUTH_SECRET/);
      }
      process.env.BETTER_AUTH_SECRET = "a-private-random-value-only-this-deployment-knows-1234";
      expect(getEnv().authSecret).toBe(process.env.BETTER_AUTH_SECRET);
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
  it("TC-KEY-01 the server runs with the relayer's key alone, without the phrase that yields every other key", async () => {
    // Threat model, section 4: the phrase also yields the registrar's key and every seeded user's key, so the
    // deployed server is given only RELAYER_PRIVATE_KEY.
    const relayer = accountAt(1);
    const registrar = accountAt(0).address;
    const relayerKey = toHex(relayer.getHdKey().privateKey!);
    const saved = { CHAIN: process.env.CHAIN, WALLET_MNEMONIC: process.env.WALLET_MNEMONIC, RELAYER_PRIVATE_KEY: process.env.RELAYER_PRIVATE_KEY };
    try {
      process.env.RELAYER_PRIVATE_KEY = "0x1234";
      expect(() => getEnv()).toThrow(/RELAYER_PRIVATE_KEY/);
      // Sepolia refuses the public test phrase unless the relayer's own key is given.
      process.env.CHAIN = "sepolia";
      delete process.env.RELAYER_PRIVATE_KEY;
      expect(() => getEnv()).toThrow(/WALLET_MNEMONIC/);
      process.env.RELAYER_PRIVATE_KEY = relayerKey;
      expect(getEnv().relayerKey).toBe(relayerKey);
      // Back on the local chain, with a phrase that yields none of the PRMS keys: the server still anchors records.
      process.env.CHAIN = "local";
      process.env.WALLET_MNEMONIC = generateMnemonic(english);
      resetChainClients();
      expect(accountAt(0).address).not.toBe(registrar);
      expect(relayerAddress()).toBe(relayer.address);
      const vitals = { temperature_c: 36.6, pulse_bpm: 76, respiratory_rate: 15, blood_pressure: "118/78", spo2_percent: 98 };
      const entry = await records.recordObservation(await actor(OJO), "pat_07", { vitals, notes: "Anchored by a server that holds only the relayer key." });
      const receipt = await chain().publicClient.getTransactionReceipt({ hash: entry.txHash as Hex });
      expect([receipt.status, receipt.from.toLowerCase()]).toEqual(["success", relayer.address.toLowerCase()]);
      expect((await records.verifyChain("pat_07")).valid).toBe(true);
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      resetChainClients();
    }
  });
});

describe("accounts: self-registration and passwords", () => {
  it("a new patient signs up through Better Auth and completes a profile that the server checks", async () => {
    const res = await auth.api.signUpEmail({ body: { name: "Kunle Adeyemi", email: "kunle.new@prms.test", password: "Kunle@Test2026" } });
    const [row] = await db.select().from(t.users).where(eq(t.users.id, res.user.id));
    expect(row.role).toBe("patient");
    expect(row.mustChangePassword).toBe(false);
    const me = await actor(res.user.id);
    expect(me.patientId).toBeNull();
    await refuses(account.completePatientProfile(me, { dateOfBirth: "2999-01-01", sex: "M" }), 400);
    await refuses(account.completePatientProfile(me, { dateOfBirth: "1990-05-14", sex: "M", bloodGroup: "Z+" }), 400); // not on the form's list
    await refuses(account.completePatientProfile(me, { dateOfBirth: "1990-05-14", sex: "M", genotype: "XY" }), 400);
    const done = await account.completePatientProfile(me, { dateOfBirth: "1990-05-14", sex: "M", bloodGroup: "O+", genotype: "AS" });
    expect(done.code).toMatch(/^PT-\d{4}$/);
    expect((await actor(res.user.id)).patientId).toBe(done.patientId);
  });
  it("a public sign-up cannot choose its role, reuse an email or use a short password", async () => {
    // Someone adds role: "doctor" to the sign-up request by hand: the account is still a patient's.
    await auth.api.signUpEmail({ body: { name: "Fake Doctor", email: "fake.doctor@prms.test", password: "Fake@Doctor2026", role: "doctor" } as never }).catch(() => undefined);
    const [forged] = await db.select().from(t.users).where(eq(t.users.email, "fake.doctor@prms.test"));
    expect(forged?.role ?? "patient").toBe("patient");
    await expect(auth.api.signUpEmail({ body: { name: "Someone Else", email: "kunle.new@prms.test", password: "Another@2026" } })).rejects.toThrow();
    await expect(auth.api.signUpEmail({ body: { name: "Short Password", email: "short.pw@prms.test", password: "abc1234" } })).rejects.toThrow();
  });
  it("a practitioner added by an administrator must replace the temporary password before anything else", async () => {
    const res = await registry.addStaff(await actor(ADMIN_A), { name: "Dr Bisi Ogun", email: "b.ogun@prms.test", password: "Temp@Pass2026", role: "doctor", departmentId: "dep_a_paediatrics", licenseNo: "MDCN/SEED/0100", wallet: accountAt(59).address });
    const before = await actor(res.userId);
    expect(before.mustChangePassword).toBe(true);
    expect(() => requirePasswordChanged(before)).toThrow(/temporary/); // every server call but two is refused
    expect((await actor(ADE)).mustChangePassword).toBe(false); // seeded accounts and administrators chose their own
    // A session the administrator could have opened with the temporary password, and the practitioner's own.
    const inAnHour = new Date(Date.now() + 3_600_000);
    await db.insert(t.sessions).values([
      { id: "ses_other", token: "tok-other", userId: res.userId, expiresAt: inAnHour },
      { id: "ses_own", token: "tok-own", userId: res.userId, expiresAt: inAnHour },
    ]);
    await refuses(account.changePassword(before, { currentPassword: "not-the-password", newPassword: "Bisi@Own2026" }, "tok-own"), 400);
    await refuses(account.changePassword(before, { currentPassword: "Temp@Pass2026", newPassword: "Temp@Pass2026" }, "tok-own"), 400);
    await refuses(account.changePassword(before, { currentPassword: "Temp@Pass2026", newPassword: "short" }, "tok-own"), 400);
    await account.changePassword(before, { currentPassword: "Temp@Pass2026", newPassword: "Bisi@Own2026" }, "tok-own");
    const after = await actor(res.userId);
    expect(after.mustChangePassword).toBe(false);
    expect(() => requirePasswordChanged(after)).not.toThrow();
    const left = await db.select({ token: t.sessions.token }).from(t.sessions).where(eq(t.sessions.userId, res.userId));
    expect(left.map((x) => x.token)).toEqual(["tok-own"]); // every other session is signed out
    // Better Auth itself now refuses the temporary password and accepts the new one.
    await expect(auth.api.signInEmail({ body: { email: "b.ogun@prms.test", password: "Temp@Pass2026" } })).rejects.toThrow();
    expect((await auth.api.signInEmail({ body: { email: "b.ogun@prms.test", password: "Bisi@Own2026" } })).user.id).toBe(res.userId);
  });
});

describe("built-in wallet (no browser extension)", () => {
  // Threat model, section 5. Each wallet here is made as the wallet page makes it in the browser (src/lib/wallet.ts):
  // a new key, sealed under the owner's passphrase and a recovery code, and a signature of the binding message.
  const KUNLE = "kunle.new@prms.test", KUNLE_PASS = "Kunle's wallet phrase", KUNLE_NEW_PASS = "Kunle's second phrase";
  let kunleId = "", kunleKey = "0x" as Hex, kunleRecovery = "";

  async function newWallet(email: string, passphrase: string, privateKey: Hex = generatePrivateKey()) {
    const account = privateKeyToAccount(privateKey);
    const recoveryCode = newRecoveryCode();
    const keystore = await createKeystore(privateKey, passphrase, recoveryCode);
    const signature = await account.signMessage({ message: bindingMessage(email) });
    return { address: account.address.toLowerCase(), signature, keystore, recoveryCode, account, privateKey };
  }
  async function signAs(account: PrivateKeyAccount, functionName: string, args: unknown[]): Promise<Hex> {
    const { chain: c, publicClient, env } = chain();
    const wallet = createWalletClient({ chain: c, transport: http(env.rpcUrl), account });
    const hash = await wallet.writeContract({ address: contractAddress(), abi: prmsAbi, functionName: functionName as never, args: args as never });
    await publicClient.waitForTransactionReceipt({ hash });
    return hash;
  }
  const balanceOf = (address: string) => chain().publicClient.getBalance({ address: address as Hex });
  const setBalance = (address: string, wei: bigint) =>
    fetch(chain().env.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hardhat_setBalance", params: [address, toHex(wei)] }) });
  const lastFunded = (userId: string, minutesAgo: number) =>
    db.update(t.users).set({ gasFundedAt: new Date(Date.now() - minutesAgo * 60_000) }).where(eq(t.users.id, userId));
  const seededKey = (userId: string) => ({ address: walletOf(userId), privateKey: toHex(accountAt(indexOf.get(userId)!).getHdKey().privateKey!) });

  it("TC-WAL-01 a new patient makes a wallet; the server checks it and stores only the sealed key", async () => {
    const [row] = await db.select().from(t.users).where(eq(t.users.email, KUNLE));
    kunleId = row.id;
    const me = await actor(kunleId);
    expect([me.wallet, me.walletReady]).toEqual([null, false]);
    const w = await newWallet(KUNLE, KUNLE_PASS);
    const other = await newWallet(KUNLE, KUNLE_PASS);
    await refuses(account.createWallet(me, { ...w, address: "nope" }), 400);
    await refuses(account.createWallet(me, { ...w, signature: other.signature }), 400); // signed with a different key
    await refuses(account.createWallet(me, { ...w, keystore: other.keystore }), 400); // a different wallet's sealed key
    const forAnother = await w.account.signMessage({ message: bindingMessage("emeka@prms.test") });
    await refuses(account.createWallet(me, { ...w, signature: forAnother }), 400); // signed for another account
    await refuses(account.createWallet(me, { ...w, keystore: await createKeystore(w.privateKey, KUNLE_PASS, w.recoveryCode, 1000) }), 400); // too few rounds
    // Emeka's own key: the signature is genuine, but the wallet already belongs to Emeka.
    await refuses(account.createWallet(me, await newWallet(KUNLE, KUNLE_PASS, seededKey("usr_pat_08").privateKey)), 400);

    const res = await account.createWallet(me, w);
    expect(res.wallet).toBe(w.address);
    expect(res.gas.funded).toBe(true); // a new wallet holds no ETH, so PRMS sends a little for transaction fees
    const after = await actor(kunleId);
    expect([after.wallet, after.walletReady]).toEqual([w.address, true]);
    const [stored] = await db.select().from(t.users).where(eq(t.users.id, kunleId));
    expect(stored.walletKeystore).toEqual(w.keystore);
    const everything = JSON.stringify(stored);
    for (const secret of [w.privateKey.slice(2), KUNLE_PASS, w.recoveryCode]) expect(everything).not.toContain(secret);
    // What the browser fetches on any device opens with the passphrase, or with the recovery code.
    const { keystore } = await account.myKeystore(after);
    expect(await openKeystore(keystore!, KUNLE_PASS)).toBe(w.privateKey);
    expect(await openKeystore(keystore!, w.recoveryCode, "recovery")).toBe(w.privateKey);
    // One wallet per account.
    await refuses(account.createWallet(after, w), 400);
    await refuses(account.createWallet(after, other), 400);
    kunleKey = w.privateKey;
    kunleRecovery = w.recoveryCode;
  });

  it("TC-WAL-02 the patient consents with their own key, paying the fee with the top-up", async () => {
    const ade = await actor(ADE);
    const kunle = await actor(kunleId);
    await consent.requestAccess(ade, kunle.patientId!);
    await refuses(records.getTimeline(ade, kunle.patientId!), 403);
    const grant = (await consent.listAccess(kunle)).pending.find((p) => p.practitioner === "Dr Oluwaseun Adebayo")!;
    const tx = await signAs(privateKeyToAccount(kunleKey), "grantAccess", [walletOf(ADE)]);
    const receipt = await chain().publicClient.getTransactionReceipt({ hash: tx });
    expect(receipt.from.toLowerCase()).toBe(kunle.wallet); // signed by the patient, not by the server
    expect((await consent.confirmGrant(kunle, grant.id, tx)).status).toBe("GRANTED");
    expect((await records.getTimeline(ade, kunle.patientId!)).patient.id).toBe(kunle.patientId);
  });

  it("TC-WAL-03 top-ups go only to signing roles, only when low, at most every 10 minutes, 5 a wallet and 30 in all a day", async () => {
    const kunle = await actor(kunleId);
    expect(await account.ensureGas(kunle)).toEqual({ funded: false }); // enough left
    await setBalance(kunle.wallet!, 0n);
    expect((await account.ensureGas(kunle)).note).toMatch(/a few minutes ago/);
    expect(await balanceOf(kunle.wallet!)).toBe(0n);
    await lastFunded(kunleId, 11);
    expect((await account.ensureGas(kunle)).funded).toBe(true);
    expect(await balanceOf(kunle.wallet!)).toBeGreaterThan(0n);
    // Every top-up is recorded with the relayer's transfer, so where its ETH went can be checked.
    const mine = await db.select().from(t.gasTopUps).where(eq(t.gasTopUps.userId, kunleId));
    expect(mine.length).toBe(2); // one when the wallet was made, one now
    for (const g of mine) {
      const sent = await chain().publicClient.getTransaction({ hash: g.txHash as Hex });
      expect([sent.from.toLowerCase(), sent.to?.toLowerCase(), sent.value]).toEqual([relayerAddress().toLowerCase(), kunle.wallet, BigInt(g.amountWei)]);
    }
    // Spending the ETH and asking again every 10 minutes stops at five top-ups a day.
    const earlier = (userId: string, n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `gas_test_${userId}_${i}`, userId, wallet: "0x0", amountWei: "1", createdAt: new Date(Date.now() - 3_600_000) }));
    await db.insert(t.gasTopUps).values(earlier(kunleId, 3));
    await setBalance(kunle.wallet!, 0n);
    await lastFunded(kunleId, 11);
    expect((await account.ensureGas(kunle)).note).toMatch(/5 times today/);
    await db.delete(t.gasTopUps).where(inArray(t.gasTopUps.id, earlier(kunleId, 3).map((g) => g.id)));
    // Thirty top-ups across the network in the last day: nothing more until tomorrow.
    const others = (await db.select({ id: t.users.id }).from(t.users).where(ne(t.users.id, kunleId)).limit(28)).map((u) => u.id);
    const theirs = others.flatMap((id) => earlier(id, 1));
    await db.insert(t.gasTopUps).values(theirs);
    expect((await account.ensureGas(kunle)).note).toMatch(/daily allowance/);
    expect(await balanceOf(kunle.wallet!)).toBe(0n);
    await db.delete(t.gasTopUps).where(inArray(t.gasTopUps.id, theirs.map((g) => g.id)));
    // A nurse never signs a transaction, so a nurse's wallet is never funded.
    const ojo = await actor(OJO);
    const had = await balanceOf(ojo.wallet!);
    await setBalance(ojo.wallet!, 0n);
    expect(await account.ensureGas(ojo)).toEqual({ funded: false });
    expect(await balanceOf(ojo.wallet!)).toBe(0n);
    await setBalance(ojo.wallet!, had);
    await setBalance(kunle.wallet!, 10n ** 16n);
  });

  it("TC-WAL-04 a new passphrase needs the wallet's own signature, and the recovery code keeps working", async () => {
    const kunle = await actor(kunleId);
    const owner = privateKeyToAccount(kunleKey);
    const current = (await account.myKeystore(kunle)).keystore!;
    const next = await changePassphrase(current, kunleKey, KUNLE_NEW_PASS);
    const signature = await owner.signMessage({ message: keystoreMessage(KUNLE, next) });
    // Someone with the session but not the key.
    const intruder = privateKeyToAccount(generatePrivateKey());
    await refuses(account.replaceKeystore(kunle, { keystore: next, signature: await intruder.signMessage({ message: keystoreMessage(KUNLE, next) }) }), 400);
    // The signature names the sealed key, so it cannot be reused to store a different one.
    const other = await changePassphrase(current, kunleKey, "a phrase chosen by someone else");
    await refuses(account.replaceKeystore(kunle, { keystore: other, signature }), 400);
    // The recovery copy cannot be replaced: the code written down when the wallet was made stays valid.
    const newRecovery = await createKeystore(kunleKey, KUNLE_NEW_PASS, newRecoveryCode());
    await refuses(account.replaceKeystore(kunle, { keystore: newRecovery, signature: await owner.signMessage({ message: keystoreMessage(KUNLE, newRecovery) }) }), 400);

    await account.replaceKeystore(kunle, { keystore: next, signature });
    const stored = (await account.myKeystore(kunle)).keystore!;
    await expect(openKeystore(stored, KUNLE_PASS)).rejects.toThrow(/passphrase does not open/);
    expect(await openKeystore(stored, KUNLE_NEW_PASS)).toBe(kunleKey);
    expect(await openKeystore(stored, kunleRecovery, "recovery")).toBe(kunleKey);
  });

  it("TC-WAL-05 a practitioner added without a wallet makes one at first sign-in, and is verified after that", async () => {
    const kemi = await actor(ADMIN_A);
    const res = await registry.addStaff(kemi, { name: "Dr Kayode Ilori", email: "k.ilori@prms.test", password: "Temp@Pass2026", role: "doctor", departmentId: "dep_a_paediatrics", licenseNo: "MDCN/SEED/0101" });
    expect(res.wallet).toBeNull();
    await refuses(registry.staffTxTarget(kemi, res.affiliationId), 400); // nothing to verify on the ledger yet
    const kayode = await actor(res.userId);
    expect([kayode.wallet, kayode.walletReady]).toEqual([null, false]);
    const w = await newWallet("k.ilori@prms.test", "Kayode's wallet phrase");
    expect((await account.createWallet(kayode, w)).gas.funded).toBe(true); // a doctor signs (Glass-Break), so is funded
    const target = await registry.staffTxTarget(kemi, res.affiliationId);
    expect(target.wallet).toBe(w.address);
    const tx = await sign(ADMIN_A, "verifyPractitioner", [target.wallet, target.licenseNo]);
    expect((await registry.confirmStaffVerification(kemi, res.affiliationId, tx)).status).toBe("ACTIVE");
    expect(await read<boolean>("isVerifiedAt", [w.address, idHash("hosp_a")])).toBe(true);
  });

  it("TC-WAL-06 a hospital application carries the administrator's sealed wallet, which becomes theirs on approval", async () => {
    const email = "o.ugwu@enugu.test", passphrase = "Obinna's wallet phrase";
    const w = await newWallet(email, passphrase);
    const enugu = {
      name: "Enugu Specialist Clinic", city: "Enugu", state: "Enugu", level: "primary", facilityRegistrationNo: "EN/77", departments: ["Radiology"],
      adminName: "Obinna Ugwu", adminEmail: email, adminWallet: w.address, adminPassword: "password1", adminKeystore: w.keystore, adminWalletSignature: w.signature,
    };
    await refuses(registry.submitApplication({ ...enugu, adminWalletSignature: await w.account.signMessage({ message: bindingMessage("someone@enugu.test") }) }), 400);
    await refuses(registry.submitApplication({ ...enugu, adminWalletSignature: undefined }), 400);
    await refuses(registry.submitApplication({ ...enugu, adminKeystore: (await newWallet(email, passphrase)).keystore }), 400);
    const { reference } = await registry.submitApplication(enugu);
    const reg = await actor(REGISTRAR);
    const overview = await registry.registryOverview(reg);
    expect(JSON.stringify(overview)).not.toContain(w.keystore.passphrase.ciphertext); // the registrar is never sent it
    const app = overview.applications.find((a) => a.reference === reference)!;
    const tx = await sign(REGISTRAR, "registerHospital", [app.plannedIdHash, app.adminWallet]);
    await registry.confirmHospitalApproval(reg, app.id, tx);
    const [row] = await db.select().from(t.users).where(eq(t.users.email, email));
    expect(row.walletKeystore).toEqual(w.keystore);
    const obinna = await actor(row.id);
    expect([obinna.role, obinna.wallet, obinna.walletReady]).toEqual(["hospital_admin", w.address, true]);
    const key = await openKeystore((await account.myKeystore(obinna)).keystore!, passphrase);
    expect(privateKeyToAccount(key).address.toLowerCase()).toBe(w.address);
  });

  it("TC-WAL-07 seeded accounts open with the published demonstration passphrase; older databases are backfilled", async () => {
    const ade = seededKey(ADE);
    const ks = (await account.myKeystore(await actor(ADE))).keystore!;
    expect(await openKeystore(ks, DEMO_WALLET_PASSPHRASE)).toBe(ade.privateKey);
    expect(await openKeystore(ks, DEMO_RECOVERY_CODE, "recovery")).toBe(ade.privateKey);
    // The seeded application approved in TC-FR9-01 carried a sealed wallet too.
    const [hauwa] = await db.select().from(t.users).where(eq(t.users.email, "h.mohammed@prms.test"));
    expect((await actor(hauwa.id)).walletReady).toBe(true);
    // A database seeded before the built-in wallet existed: the keystores are missing.
    await db.update(t.users).set({ walletKeystore: null }).where(inArray(t.users.id, [ADE, RAD]));
    expect((await actor(ADE)).walletReady).toBe(false);
    const res = await addMissingKeystores([ade, seededKey(RAD)]);
    expect(res.sealed).toBe(2);
    // Dr Bisi Ogun's wallet address was typed in by the administrator, so PRMS never had its key.
    expect(res.withoutKey).toBeGreaterThan(0);
    expect((await actor(ADE)).walletReady).toBe(true);
    expect(await openKeystore((await account.myKeystore(await actor(RAD))).keystore!, DEMO_WALLET_PASSPHRASE)).toBe(seededKey(RAD).privateKey);
    expect((await addMissingKeystores([ade, seededKey(RAD)])).sealed).toBe(0); // running it again changes nothing
  });
});
