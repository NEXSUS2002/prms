// The rule base of the Contraindication Engine, rule by rule, and its traceability to the guideline.
// TC-CR01 to TC-CR22 exercise every drug/condition and drug/drug pair of every rule. The other tests check the rule
// file against the catalogues and against the guideline audit in docs/guideline-audit.csv, so the coverage figures
// in docs/rule-traceability.md are recomputed on every run.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import drugCatalogue from "~/data/drug_catalogue.json";
import diagnosisCatalogue from "~/data/diagnosis_catalogue.json";
import { checkContraindications, RULES, type EngineRecord } from "~/lib/engine";

const EDITION = "Nigeria Standard Treatment Guidelines, 3rd ed. (Federal Ministry of Health, 2022)";
const record = (over: Partial<EngineRecord>): EngineRecord => ({ id: "rec_test", status: "ACTIVE", diagnosis: [], prescribed_medications: [], ...over });
const taking = (drug: string, ongoing = true, status = "ACTIVE") => record({ status, prescribed_medications: [{ drug, ongoing }] });
/** "ALLOW", or the id of the rule that blocked */
const outcome = (history: EngineRecord[], drugs: string[], diagnoses: string[] = []) => {
  const r = checkContraindications(history, drugs, diagnoses);
  return r.allowed ? "ALLOW" : r.ruleId;
};

describe("rule base: one test per rule", () => {
  for (const rule of RULES) {
    if (rule.type === "DRUG_DIAGNOSIS_CONFLICT") {
      it(`TC-${rule.id} blocks ${rule.drugs.join(", ")} for ${rule.diagnoses!.join(", ")}, and not otherwise`, () => {
        for (const drug of rule.drugs) {
          for (const dx of rule.diagnoses!) {
            // Recorded earlier, at this or another hospital.
            expect(outcome([record({ diagnosis: [dx] })], [drug]), `${drug}, ${dx} on record`).toBe(rule.id);
            // Entered in the same consultation as the prescription.
            expect(outcome([], [drug], [dx]), `${drug}, ${dx} entered with it`).toBe(rule.id);
            // A record the patient has disputed does not count.
            expect(outcome([record({ status: "DISPUTED", diagnosis: [dx] })], [drug]), `${drug}, ${dx} disputed`).toBe("ALLOW");
          }
          expect(outcome([], [drug]), `${drug} with a clean history`).toBe("ALLOW");
        }
      });
    } else {
      it(`TC-${rule.id} blocks ${rule.drugs.join(", ")} with ${rule.conflicts_with!.join(", ")}, either way round, and not otherwise`, () => {
        for (const a of rule.drugs) {
          for (const b of rule.conflicts_with!) {
            expect(outcome([taking(b)], [a]), `${a} added to ongoing ${b}`).toBe(rule.id);
            expect(outcome([taking(a)], [b]), `${b} added to ongoing ${a}`).toBe(rule.id);
            expect(outcome([], [a, b]), `${a} and ${b} in one prescription`).toBe(rule.id);
            expect(outcome([taking(b, false)], [a]), `${a} after ${b} was stopped`).toBe("ALLOW");
            expect(outcome([taking(b, true, "DISPUTED")], [a]), `${a}, ${b} on a disputed record`).toBe("ALLOW");
          }
        }
      });
    }
  }
});

describe("rule base: traceability", () => {
  const drugs = new Map(drugCatalogue.map((d) => [d.id, d.class]));
  const diagnoses = new Set(diagnosisCatalogue.map((d) => d.id));

  it("the rules are CR01 to CR22, in order, each with the action BLOCK", () => {
    expect(RULES.map((r) => r.id)).toEqual(Array.from({ length: 22 }, (_, i) => `CR${String(i + 1).padStart(2, "0")}`));
    for (const r of RULES) expect((r as unknown as { action: string }).action, r.id).toBe("BLOCK");
  });

  it("every drug and diagnosis a rule names is in the catalogues, so no rule is silently dead", () => {
    for (const r of RULES) {
      for (const d of [...r.drugs, ...(r.conflicts_with ?? [])]) expect(drugs.has(d), `${r.id}: ${d}`).toBe(true);
      for (const d of r.diagnoses ?? []) expect(diagnoses.has(d), `${r.id}: ${d}`).toBe(true);
    }
  });

  it("a rule that names a drug class lists exactly the catalogue's drugs of that class", () => {
    const members = (classes: string[]) => [...drugs].filter(([, c]) => classes.includes(c)).map(([id]) => id).sort();
    for (const r of RULES) {
      if (r.drug_classes) expect([...r.drugs].sort(), r.id).toEqual(members(r.drug_classes));
      if (r.conflicts_with_classes) expect([...r.conflicts_with!].sort(), r.id).toEqual(members(r.conflicts_with_classes));
    }
  });

  it("no drug/condition or drug/drug pair belongs to two rules, so every block names one source", () => {
    const owner = new Map<string, string>();
    for (const r of RULES) {
      for (const a of r.drugs) {
        for (const b of r.diagnoses ?? r.conflicts_with ?? []) {
          const key = r.diagnoses ? `${a}+${b}` : [a, b].sort().join("+");
          expect(owner.get(key), `${key} in ${r.id}`).toBeUndefined();
          owner.set(key, r.id);
        }
      }
    }
  });

  it("every rule cites the 3rd edition with its page, chapter, section and quoted statement, and says how it was read", () => {
    for (const r of RULES) {
      const s = r.source;
      expect(s.document, r.id).toBe(EDITION);
      expect(s.printed_page, r.id).toBeGreaterThanOrEqual(1);
      expect(s.printed_page, r.id).toBeLessThanOrEqual(404); // the last printed page of this edition
      expect(s.pdf_page - s.printed_page, r.id).toBeGreaterThanOrEqual(25); // the front matter is not numbered
      for (const field of [s.chapter, s.section, s.subheading, s.statement, r.interpretation]) expect(field?.length, r.id).toBeGreaterThan(3);
    }
  });
});

describe("guideline audit (docs/guideline-audit.csv)", () => {
  /** A CSV reader for the file build_audit.py writes: quoted fields may hold commas, quotes and line breaks. */
  function parseCsv(text: string): Record<string, string>[] {
    const rows: string[][] = [];
    let row: string[] = [], field = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') (field += '"'), i++;
        else if (ch === '"') quoted = false;
        else field += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ",") row.push(field), (field = "");
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(field), rows.push(row), (row = []), (field = "");
      } else field += ch;
    }
    if (field || row.length) row.push(field), rows.push(row);
    const [head, ...body] = rows;
    return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
  }
  const audit = parseCsv(readFileSync("docs/guideline-audit.csv", "utf8").replace(/^﻿/, ""));
  const count = (code: string, column = "code") => audit.filter((r) => r[column] === code).length;
  const NOT_A_DRUG_CONTRAINDICATION = ["NOT_DRUG", "NOT_CI", "DUP"];

  it("reproduces the coverage figures stated in docs/rule-traceability.md", () => {
    expect(audit.length).toBe(309); // 308 sentences; S167 holds two statements
    const n = audit.filter((r) => !NOT_A_DRUG_CONTRAINDICATION.includes(r.code)).length;
    expect(audit.length - n).toBe(194);
    expect(n).toBe(115);
    expect(count("ENC")).toBe(28);
    expect(count("ENC", "code_at_audit")).toBe(25);
    expect(count("GAP", "code_at_audit")).toBe(3);
    expect(count("GAP")).toBe(0); // nothing within scope is left unencoded
    expect({ CAT: count("CAT"), AGE: count("AGE"), JUDGE: count("JUDGE"), ALLERGY: count("ALLERGY"), CLIN: count("CLIN"), LACT: count("LACT"), DOSE: count("DOSE") })
      .toEqual({ CAT: 32, AGE: 34, JUDGE: 8, ALLERGY: 7, CLIN: 2, LACT: 2, DOSE: 2 });
    const doc = readFileSync("docs/rule-traceability.md", "utf8");
    for (const figure of ["115 drug contraindication statements", "28 of them are within", "25 before the audit", "28/115 = 24.3%"])
      expect(doc, figure).toContain(figure);
  });

  it("each rule's audit_statements are exactly the statements coded as encoded by it, and only CR16 has none", () => {
    const ids = new Set(RULES.map((r) => r.id));
    for (const row of audit.filter((r) => r.code === "ENC")) expect(ids.has(row.rule_or_drug), row.statement).toBe(true);
    for (const r of RULES) {
      const rows = audit.filter((a) => a.code === "ENC" && a.rule_or_drug === r.id).map((a) => a.statement).sort();
      expect([...r.audit_statements].sort(), r.id).toEqual(rows);
      expect(rows.length > 0, r.id).toBe(r.id !== "CR16"); // CR16 states a risk, not a prohibition
    }
  });
});
