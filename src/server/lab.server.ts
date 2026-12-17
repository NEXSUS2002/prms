// FR5, FR6 and FR11: requisitions, delegated tokens (Algorithm 4), the work queue and result upload.
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "~/db/index.server";
import { departments, hospitals, labImages, labRequests, labResults, patients, users } from "~/db/schema";
import { testsFor, tokenHoursFor, tokenValidityLabel } from "~/lib/labCatalogue";
import { type ImageUpload, LAB_IMAGES, fileSize } from "~/lib/labImages";
import { type Actor, activeHere, assertVerified, isVerifiedHere, requireRole } from "./actor.server";
import { hexHash, idHash, isTokenValidOnChain, relay } from "./chain.server";
import { doctorCanRead } from "./consent.server";
import { AppError, badRequest, decryptBytesFor, decryptFor, encryptFor, forbidden, newId, nextCode, notFound, sha256 } from "./util.server";

const iso = (d: Date | null) => (d ? d.toISOString() : null);

// The ordering doctor and hospital are joined in under their own names, next to the patient's user row.
const orderingDoctor = alias(users, "ordering_doctor");
const orderingHospital = alias(hospitals, "ordering_hospital");

/** Child token hash, as in Algorithm 4: SHA-256(parent requisition id + department + secret). */
export const childTokenHash = (parentId: string, departmentId: string, secret: string) => sha256(parentId + departmentId + secret);

// ---------------------------------------------------------------- doctor: where an order may go (FR11)
export async function labDestinations(actor: Actor) {
  requireRole(actor, "doctor");
  if (!actor.hospitalId) throw forbidden("You are not affiliated with a hospital.");
  const rows = await db
    .select({ d: departments, h: hospitals })
    .from(departments)
    .innerJoin(hospitals, eq(hospitals.id, departments.hospitalId))
    .where(and(eq(departments.type, "LABORATORY"), eq(departments.status, "ACTIVE"), eq(hospitals.status, "ACTIVE")))
    .orderBy(asc(hospitals.code), asc(departments.name));
  const byHospital = new Map<string, { id: string; name: string; city: string; own: boolean; departments: Array<{ id: string; name: string; validity: string; tests: ReturnType<typeof testsFor> }> }>();
  for (const { d, h } of rows) {
    const own = h.id === actor.hospitalId;
    // Another hospital's laboratory is offered only if that hospital's administrator has opened it to outside requisitions.
    if (!own && !d.acceptsOutsideRequisitions) continue;
    if (!byHospital.has(h.id)) byHospital.set(h.id, { id: h.id, name: h.name, city: h.city, own, departments: [] });
    byHospital.get(h.id)!.departments.push({ id: d.id, name: d.name, validity: tokenValidityLabel(d.name), tests: testsFor(d.name) });
  }
  return [...byHospital.values()].sort((a, b) => Number(b.own) - Number(a.own));
}

export type RequisitionInput = {
  targetHospitalId: string;
  items: Array<{ departmentId: string; investigation: string; specimen?: string }>;
  indication: string;
};

export async function createRequisition(actor: Actor, patientId: string, input: RequisitionInput) {
  requireRole(actor, "doctor");
  await assertVerified(actor);
  const [patient] = await db.select({ p: patients, wallet: users.publicKey }).from(patients).innerJoin(users, eq(users.id, patients.userId)).where(eq(patients.id, patientId));
  if (!patient) throw notFound("Patient not found.");
  if (!(await doctorCanRead(actor, patient.wallet))) throw forbidden("You do not have access to this patient's record.");
  const items = (input.items ?? []).filter((i) => i.departmentId && i.investigation?.trim());
  if (!items.length) throw badRequest("Select at least one investigation.");
  const [target] = await db.select().from(hospitals).where(eq(hospitals.id, input.targetHospitalId));
  if (!target || target.status !== "ACTIVE") throw badRequest("Choose a hospital that is active on the network.");
  const depts = await db.select().from(departments).where(eq(departments.hospitalId, target.id));
  for (const item of items) {
    const d = depts.find((x) => x.id === item.departmentId);
    if (!d || d.type !== "LABORATORY" || d.status !== "ACTIVE") throw badRequest("That laboratory department does not belong to the chosen hospital.");
    if (target.id !== actor.hospitalId && !d.acceptsOutsideRequisitions) {
      throw forbidden(`${d.name} at ${target.name} does not accept requisitions from other hospitals.`);
    }
  }

  // Algorithm 4: one parent requisition, one write-only child token per investigation.
  const parentId = newId("req");
  const created = [];
  for (const item of items) {
    const d = depts.find((x) => x.id === item.departmentId)!;
    const secret = randomBytes(32).toString("hex");
    const hash = childTokenHash(parentId, d.id, secret);
    const expiresAt = new Date(Date.now() + tokenHoursFor(d.name) * 3600_000);
    const txHash = await relay("registerToken", [hexHash(hash), idHash(d.id), BigInt(Math.floor(expiresAt.getTime() / 1000))]);
    const id = newId("lrq");
    const code = await nextCode("lab_request", "LRQ-");
    await db.insert(labRequests).values({
      id, code, parentRequisitionId: parentId, patientId, orderingPhysicianId: actor.userId, orderingHospitalId: actor.hospitalId!,
      targetHospitalId: target.id, departmentId: d.id, investigation: item.investigation.trim(), specimen: item.specimen?.trim() || null,
      clinicalIndication: input.indication?.trim() || null, tokenSecret: secret, childTokenHash: hash, expiresAt, txHash,
    });
    created.push({ id, code, department: d.name, investigation: item.investigation.trim(), tokenHash: hash, expiresAt: iso(expiresAt)!, txHash });
  }
  return { parentRequisitionId: parentId, hospital: target.name, requests: created };
}

/**
 * The ordering physician keeps access to his or her own results after the patient's consent ends, but only while
 * still verified: suspending the doctor, or the hospital, hides them too, as it closes the full record.
 */
export async function doctorOrders(actor: Actor) {
  requireRole(actor, "doctor");
  // The ledger check and the two reads are independent, so they are sent together; nothing is decrypted unless verified.
  const [verified, rows, imgs] = await Promise.all([
    isVerifiedHere(actor),
    db
      .select({ q: labRequests, res: labResults, patient: users.name, code: patients.code, hospital: hospitals.name, department: departments.name })
      .from(labRequests)
      .innerJoin(patients, eq(patients.id, labRequests.patientId))
      .innerJoin(users, eq(users.id, patients.userId))
      .innerJoin(hospitals, eq(hospitals.id, labRequests.targetHospitalId))
      .innerJoin(departments, eq(departments.id, labRequests.departmentId))
      .leftJoin(labResults, eq(labResults.requestId, labRequests.id))
      .where(eq(labRequests.orderingPhysicianId, actor.userId))
      .orderBy(desc(labRequests.orderedAt)),
    imageIndex(eq(labRequests.orderingPhysicianId, actor.userId)),
  ]);
  if (!verified) return [];
  const images = imagesByResult(imgs);
  return rows.map(({ q, res, patient, code, hospital, department }) => ({
    id: q.id, code: q.code, patientId: q.patientId, patient, patientCode: code, investigation: q.investigation, department, hospital,
    orderedAt: iso(q.orderedAt)!, expiresAt: iso(q.expiresAt)!,
    status: q.status === "FULFILLED" ? "FULFILLED" : q.expiresAt.getTime() <= Date.now() ? "EXPIRED" : "PENDING",
    uploadedAt: iso(res?.uploadedAt ?? null), txHash: res?.txHash ?? null,
    result: res ? tryDecrypt(q.orderingPhysicianId, res.resultPayload) : null,
    images: res ? (images.get(res.id) ?? []) : [],
  }));
}

/**
 * The images attached to laboratory results, without their content: id, name and size, in the order attached.
 * The image itself is fetched separately (labImage), only when it is shown, so a timeline stays small.
 */
export function imageIndex(where: SQL) {
  return db
    .select({ id: labImages.id, resultId: labImages.resultId, name: labImages.fileName, size: labImages.byteSize })
    .from(labImages)
    .innerJoin(labResults, eq(labResults.id, labImages.resultId))
    .innerJoin(labRequests, eq(labRequests.id, labResults.requestId))
    .where(where)
    .orderBy(asc(labImages.resultId), asc(labImages.position));
}

export function imagesByResult(rows: Awaited<ReturnType<typeof imageIndex>>) {
  const map = new Map<string, Array<{ id: string; name: string; size: number }>>();
  for (const { resultId, ...img } of rows) {
    if (!map.has(resultId)) map.set(resultId, []);
    map.get(resultId)!.push(img);
  }
  return map;
}

function tryDecrypt(physicianId: string, payload: string) {
  try {
    return decryptFor(physicianId, payload);
  } catch {
    return "This result could not be decrypted with the current server key.";
  }
}

// ---------------------------------------------------------------- laboratory technician
function technicianDepartment(actor: Actor) {
  requireRole(actor, "lab_technician");
  if (!actor.hospitalId || !actor.working?.departmentId) throw forbidden("You are not assigned to a laboratory department.");
  return { hospitalId: actor.hospitalId, departmentId: actor.working.departmentId };
}

/** What a technician may see of a requisition: the test, the specimen, the indication. Nothing else of the patient. */
function technicianView(q: typeof labRequests.$inferSelect, patientName: string, patientCode: string, doctor: string, fromHospital: string) {
  const parts = patientName.trim().split(/\s+/);
  const short = parts.length > 1 ? `${parts[0][0]}. ${parts[parts.length - 1]}` : patientName;
  return {
    id: q.id, code: q.code, investigation: q.investigation, specimen: q.specimen, clinicalIndication: q.clinicalIndication,
    patient: short, patientCode, orderedBy: doctor, orderedFrom: fromHospital, orderedAt: iso(q.orderedAt)!, expiresAt: iso(q.expiresAt)!,
    expired: q.expiresAt.getTime() <= Date.now(), status: q.status,
  };
}

/** Requisitions with the patient's name and code and the ordering doctor's and hospital's names, in one query. */
function requisitionRows(where: SQL) {
  return db
    .select({ q: labRequests, patient: users.name, code: patients.code, doctor: orderingDoctor.name, fromHospital: orderingHospital.name })
    .from(labRequests)
    .innerJoin(patients, eq(patients.id, labRequests.patientId))
    .innerJoin(users, eq(users.id, patients.userId))
    .innerJoin(orderingDoctor, eq(orderingDoctor.id, labRequests.orderingPhysicianId))
    .innerJoin(orderingHospital, eq(orderingHospital.id, labRequests.orderingHospitalId))
    .where(where)
    .orderBy(asc(labRequests.expiresAt));
}

export async function labQueue(actor: Actor) {
  const { departmentId } = technicianDepartment(actor);
  const header = { department: actor.working!.departmentName, hospital: actor.working!.hospitalName, verified: activeHere(actor) };
  // A technician whose affiliation or hospital is suspended, or not yet verified, sees no requisitions (least privilege).
  if (!header.verified) return { ...header, requests: [] };
  // Only this department's open requisitions. Other departments' requisitions, and fulfilled ones, are never loaded.
  const rows = await requisitionRows(and(eq(labRequests.departmentId, departmentId), eq(labRequests.status, "PENDING"))!);
  return { ...header, requests: rows.map((r) => technicianView(r.q, r.patient, r.code, r.doctor, r.fromHospital)) };
}

export async function labRequestForUpload(actor: Actor, requestId: string) {
  const { departmentId } = technicianDepartment(actor);
  // As in the queue (least privilege): a technician who is suspended, or not yet verified, opens no requisition and
  // receives no token, even from the address of one he or she opened earlier.
  if (!activeHere(actor)) throw forbidden("Your account is not verified at this department, or it is suspended.");
  const [row] = await requisitionRows(eq(labRequests.id, requestId));
  if (!row) throw notFound("Requisition not found.");
  if (row.q.departmentId !== departmentId) throw forbidden("This requisition is addressed to another department.");
  return {
    ...technicianView(row.q, row.patient, row.code, row.doctor, row.fromHospital),
    // The token secret is handed to the receiving department only, and only while the requisition is open.
    token: row.q.status === "PENDING" ? row.q.tokenSecret : null,
    tokenHash: row.q.childTokenHash,
  };
}

export type ResultInput = { token: string; result: string; comment?: string; images?: ImageUpload[] };

type CheckedImage = { name: string; type: "image/jpeg" | "image/png"; bytes: Buffer; sha256: string };

/** What the first bytes of a file say it is. Only JPEG and PNG are accepted, whatever the file name says. */
function imageType(bytes: Buffer): CheckedImage["type"] | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return null;
}

/** A file name safe to store and to send back in a header: letters, digits, spaces, dots, dashes and brackets. */
function safeName(name: string, type: CheckedImage["type"], position: number) {
  const ext = type === "image/png" ? ".png" : ".jpg";
  const base = String(name ?? "").split(/[\\/]/).pop()!.replace(/\.[^.]*$/, "").replace(/[^\w .()-]+/g, "_").trim().slice(0, 60);
  return (base || `image-${position}`) + ext;
}

/** Checks the attached images before anything is anchored: how many, how large, and that each really is an image. */
function checkImages(images: ImageUpload[] | undefined): CheckedImage[] {
  const list = images ?? [];
  if (!Array.isArray(list)) throw badRequest("The images could not be read.");
  if (list.length > LAB_IMAGES.max) throw badRequest(`Attach at most ${LAB_IMAGES.max} images to one result.`);
  const checked = list.map((img, i) => {
    const bytes = Buffer.from(String(img?.data ?? ""), "base64");
    const type = imageType(bytes);
    if (!type) throw badRequest(`Attachment ${i + 1} is not a JPEG or PNG image.`);
    return { name: safeName(img.name, type, i + 1), type, bytes, sha256: sha256(bytes) };
  });
  const total = checked.reduce((n, img) => n + img.bytes.length, 0);
  if (total > LAB_IMAGES.totalBytes) throw badRequest(`The images come to ${fileSize(total)}; the limit is ${fileSize(LAB_IMAGES.totalBytes)} per result.`);
  return checked;
}

export async function uploadResult(actor: Actor, requestId: string, input: ResultInput) {
  const { departmentId } = technicianDepartment(actor);
  await assertVerified(actor); // a suspended technician cannot upload
  const text = (input.result ?? "").trim();
  const comment = (input.comment ?? "").trim();
  const images = checkImages(input.images);

  // The requisition's row is locked for the rest of the upload. Two uploads for the same requisition at the same
  // moment are then taken one after the other: the second finds it fulfilled and is refused with a clear message,
  // instead of reaching the ledger with a token that the first has already used.
  return db.transaction(async (tx) => {
    const [q] = await tx.select().from(labRequests).where(eq(labRequests.id, requestId)).for("update");
    if (!q) throw notFound("Requisition not found.");
    if (q.departmentId !== departmentId) throw forbidden("Rejected: this requisition is addressed to another department.");
    if (q.status !== "PENDING") throw badRequest("Rejected: the token for this requisition has already been used.");
    // Algorithm 4, steps 9 and 10.
    if (childTokenHash(q.parentRequisitionId, q.departmentId, input.token ?? "") !== q.childTokenHash) throw forbidden("Rejected: the token does not match this requisition.");
    if (q.expiresAt.getTime() <= Date.now()) throw badRequest("Rejected: the token has expired. Ask the doctor for a new order.");
    if (!text && !images.length) throw badRequest("Enter the findings, or attach at least one image of the result.");
    if (!(await isTokenValidOnChain(q.childTokenHash))) throw badRequest("Rejected: the ledger reports this token as expired or already used.");

    // The fingerprint of every image goes inside the result, so the hash anchored on the ledger covers the images too.
    const plaintext = JSON.stringify({
      result: text, comment, investigation: q.investigation,
      ...(images.length ? { images: images.map((img) => ({ name: img.name, type: img.type, size: img.bytes.length, sha256: img.sha256 })) } : {}),
    });
    const payload = encryptFor(q.orderingPhysicianId, plaintext); // step 11
    const resultHash = sha256(plaintext);
    const txHash = await relay("anchorResult", [hexHash(q.childTokenHash), hexHash(resultHash)]); // step 13: also invalidates the token on the ledger
    const id = newId("lrs");
    await tx.insert(labResults).values({ id, requestId: q.id, technicianId: actor.userId, resultPayload: payload, resultHash, txHash });
    if (images.length) {
      await tx.insert(labImages).values(
        images.map((img, i) => ({
          id: newId("img"), resultId: id, position: i + 1, fileName: img.name, mimeType: img.type, byteSize: img.bytes.length,
          sha256: img.sha256, payload: encryptFor(q.orderingPhysicianId, img.bytes),
        })),
      );
    }
    await tx.update(labRequests).set({ status: "FULFILLED" }).where(eq(labRequests.id, q.id)); // step 14
    return { resultId: id, code: q.code, txHash, resultHash, images: images.length };
  });
}

/**
 * One attached image, decrypted, for the two people a result is encrypted for: the patient and the ordering
 * physician. Its SHA-256 must match the fingerprint written inside the (anchored) result, or it is not served.
 */
export async function labImage(actor: Actor, imageId: string) {
  const [row] = await db
    .select({ img: labImages, payload: labResults.resultPayload, resultHash: labResults.resultHash, physicianId: labRequests.orderingPhysicianId, patientId: labRequests.patientId })
    .from(labImages)
    .innerJoin(labResults, eq(labResults.id, labImages.resultId))
    .innerJoin(labRequests, eq(labRequests.id, labResults.requestId))
    .where(eq(labImages.id, imageId));
  if (!row) throw notFound("Image not found.");
  const mayOpen = (actor.role === "patient" && actor.patientId === row.patientId) || actor.userId === row.physicianId;
  if (!mayOpen) throw forbidden("This image is encrypted for the ordering physician and the patient only.");
  if (actor.role !== "patient" && !(await isVerifiedHere(actor))) {
    throw forbidden("Your account is not verified at this hospital, or it is suspended, so results cannot be opened.");
  }
  let bytes: Buffer;
  let recorded: string | undefined;
  try {
    bytes = decryptBytesFor(row.physicianId, row.img.payload);
    const plaintext = decryptFor(row.physicianId, row.payload);
    if (sha256(plaintext) === row.resultHash) recorded = JSON.parse(plaintext).images?.[row.img.position - 1]?.sha256;
  } catch {
    throw new AppError(500, "This image could not be decrypted with the current server key.");
  }
  if (!recorded || sha256(bytes) !== recorded) throw new AppError(409, "This image does not match the fingerprint recorded with the result, so it is not shown.");
  return { bytes, type: row.img.mimeType, name: row.img.fileName };
}

export async function labHistory(actor: Actor) {
  technicianDepartment(actor);
  const [rows, imgs] = await Promise.all([
    db
      .select({ res: labResults, q: labRequests, code: patients.code })
      .from(labResults)
      .innerJoin(labRequests, eq(labRequests.id, labResults.requestId))
      .innerJoin(patients, eq(patients.id, labRequests.patientId))
      .where(eq(labResults.technicianId, actor.userId))
      .orderBy(desc(labResults.uploadedAt)),
    imageIndex(eq(labResults.technicianId, actor.userId)),
  ]);
  const count = imagesByResult(imgs);
  // The technician sees that an upload was accepted, not the stored result or anything else about the patient.
  return rows.map(({ res, q, code }) => ({
    code: q.code, investigation: q.investigation, patientCode: code, uploadedAt: iso(res.uploadedAt)!, txHash: res.txHash, resultHash: res.resultHash,
    images: count.get(res.id)?.length ?? 0,
  }));
}
