// The patient's record extract (FR8): the part of the unified timeline that the patient chooses to download or print,
// either everything or what one hospital recorded. Pure functions, so the selection rules can be tested on their own.
import type { LabItem, Timeline, TimelineRecord } from "./types";

export type ExtractEntry = {
  record: TimelineRecord;
  /** the correction that replaced this entry (Immutable Addendum), printed beneath it, even if another hospital wrote it */
  correction: TimelineRecord | null;
  /** for a correction printed on its own: the entry it corrects, which is outside the chosen hospital */
  corrects: TimelineRecord | null;
};

export type Extract = {
  scope: { id: string; name: string } | null; // null: all hospitals
  entries: ExtractEntry[];
  labs: LabItem[];
  diagnoses: string[];
  medications: string[];
};

/** Every hospital the patient can print a record for: each one that wrote an entry, ordered a test or performed one. */
export function extractHospitals(t: Timeline): Array<{ id: string; name: string }> {
  const names = new Map<string, string>();
  for (const r of t.records) names.set(r.hospitalId, r.hospital);
  for (const l of t.labs) {
    names.set(l.hospitalId, l.hospital);
    names.set(l.orderingHospitalId, l.orderedFrom);
  }
  return [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

export function recordExtract(t: Timeline, hospitalId: string): Extract {
  const scope = hospitalId === "all" ? null : (extractHospitals(t).find((h) => h.id === hospitalId) ?? null);
  const inScope = (id: string) => !scope || id === scope.id;
  const byId = new Map(t.records.map((r) => [r.id, r]));
  const correctionOf = new Map(t.records.filter((r) => r.contradictsRecordId).map((r) => [r.contradictsRecordId!, r]));

  const entries: ExtractEntry[] = [];
  for (const r of t.records) {
    const original = r.contradictsRecordId ? (byId.get(r.contradictsRecordId) ?? null) : null;
    if (original && inScope(original.hospitalId)) continue; // printed beneath the entry it corrects
    if (!inScope(r.hospitalId)) continue;
    entries.push({ record: r, correction: correctionOf.get(r.id) ?? null, corrects: original });
  }

  // A test belongs to the hospital that ordered it and to the one whose laboratory performed it.
  const labs = t.labs
    .filter((l) => inScope(l.hospitalId) || inScope(l.orderingHospitalId))
    .sort((a, b) => (b.uploadedAt ?? b.orderedAt).localeCompare(a.uploadedAt ?? a.orderedAt));

  // The summary is built from the entries printed, leaving out what a correction has replaced.
  const current = entries.flatMap((e) => (e.correction ? [e.record, e.correction] : [e.record])).filter((r) => r.status === "ACTIVE");
  const diagnoses = [...new Set(current.flatMap((r) => r.diagnosis.map((d) => d.name)))];
  const medications = [...new Set(current.flatMap((r) => r.medications.filter((m) => m.ongoing).map((m) => m.name)))];
  return { scope, entries, labs, diagnoses, medications };
}

/** Vital signs on one line, leaving out those not measured. */
export function vitalsLine(v: TimelineRecord["vitals"]): string {
  if (!v) return "";
  const parts: string[] = [];
  if (v.blood_pressure) parts.push(`Blood pressure ${v.blood_pressure} mmHg`);
  if (v.temperature_c !== null) parts.push(`Temperature ${v.temperature_c} °C`);
  if (v.pulse_bpm !== null) parts.push(`Pulse ${v.pulse_bpm}/min`);
  if (v.respiratory_rate !== null) parts.push(`Respiratory rate ${v.respiratory_rate}/min`);
  if (v.spo2_percent !== null) parts.push(`SpO₂ ${v.spo2_percent}%`);
  return parts.join(" · ");
}
