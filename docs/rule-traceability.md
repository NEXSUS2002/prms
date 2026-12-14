# Rule-to-Guideline Traceability

This document explains how the Contraindication Engine's rules were taken from the national treatment guideline, how much of the guideline they cover, and where they fall short. The rules themselves are in [src/data/contraindication_rules.json](../src/data/contraindication_rules.json). The statement-by-statement audit of the guideline is in [guideline-audit.csv](guideline-audit.csv).

## 1. Source and edition

All rules come from one document: **Nigeria Standard Treatment Guidelines, 3rd edition (Federal Ministry of Health, 2022)**. The PDF has 430 pages, and its printed page numbers run to 404. Page references give the printed number first, then the PDF page (the first 25 or 26 pages of the PDF are not numbered).

Every rule is tied to this edition. If a new edition is published, the audit in section 3 has to be run on it before the rules are relied on again. The edition is recorded in the rule file and checked by the tests.

## 2. Guideline-to-Rule Translation Method

### 2.1 How the guideline was read

The rules were built in two phases.

1. **Development (rule base version 1.0, 19 rules).** The guideline sections for the conditions in the prototype's catalogue were read, and clear contraindications were chosen. This selection was purposive, not systematic.
2. **Systematic audit (version 1.1, December 2026).** The whole guideline was searched for prohibition wording, and every sentence found was classified by hand. The audit checked the 19 existing rules against the text, measured how much of the guideline they cover, and found three statements that were within scope but not encoded (section 5).

### 2.2 How statements were identified

The text was extracted from the PDF with `pdftotext -layout`. A sentence became a **candidate statement** if it contained any of these phrases (case ignored):

> contraindicated, contra-indicated, do not, don't, should not, must not, avoid, not be given, not be used, not be prescribed, not be administered, not be combined, not to be given, not to be used, not recommended, never

The search covered the whole guideline, not only the "Notable Adverse Drug Reactions, Contraindications and Caution" sections, because some prohibitions are written in the drug-treatment text (for example CR05, CR11 and CR19). It found **308 sentences**. One sentence (S167) holds two separate statements, so there are **309 statements**, numbered S001 to S308 plus S167b. For each one, the script records the chapter, the condition, the subheading and the page.

### 2.3 How each statement was classified

Each statement was read in its context in the PDF and given one code. The codes for statements that are not drug contraindications are:

- NOT_DRUG: advice that is not about a medicine.
- NOT_CI: about a medicine, but a dose, duration, administration or counselling instruction, or heading text.
- DUP: a word-for-word repeat.

The codes for drug contraindication statements are:

| Code | Meaning |
|---|---|
| ENC | Encoded by a rule (fully, or "partly" when only the part PRMS can record is encoded) |
| GAP | Within scope but not encoded (used during the audit; none remain) |
| CAT | The drug or the condition is not in the prototype's catalogue |
| AGE | Depends on the patient's age |
| LACT | Applies to breastfeeding, which PRMS does not record |
| ALLERGY | Applies to a hypersensitivity |
| CLIN | Needs a measurement or laboratory value |
| DOSE | Applies only to some doses |
| JUDGE | Needs clinical judgement, an examination finding or a severity grade (this includes relative contraindications) |

A statement is **within the prototype's scope** when PRMS can record both of its sides:

- for a drug and a condition, both are in the catalogues (51 drugs and 25 diagnoses);
- for two drugs, both are in the drug catalogue;

and the restriction depends on nothing else. The catalogues were fixed before the audit, so the scope was not drawn around the existing rules. The audit still found three in-scope statements that had no rule.

The decisions are kept in [scripts/guideline-audit/classification.py](../scripts/guideline-audit/classification.py), with a note for each one that needed explaining.

### 2.4 Translation rules: how ambiguity was resolved

These decisions were applied in the same way to every statement. Each rule's `interpretation` field records which ones it relied on.

1. **Drug classes and individual drugs.** When the guideline names a class ("beta blockers", "NSAIDs", "ACEI and ARB", "anticholinergic drugs", "oral anti-diabetic medications"), the rule lists every drug of that class in the catalogue, and records the class in `drug_classes`. A test checks that the list matches the catalogue exactly, so adding a new beta-blocker to the catalogue without adding it to CR01 makes the tests fail. When the guideline names one drug, only that drug is listed. Exceptions named in the text are kept: CR12 leaves out doxycycline because the statement does.
2. **Names and abbreviations.** Brand names, older names and abbreviations are mapped to the catalogue's names: Timoptol to timolol, phenobarbitone to phenobarbital, valproate to sodium valproate, DTG to dolutegravir, EFV to efavirenz.
3. **Severity and other qualifiers.** A statement limited to a severity or a finding that PRMS does not record (for example "severe renal or hepatic impairment" in S129, or "tympanic perforation" in S060) is **not** encoded as the plain diagnosis. Doing so would block patients whom the guideline does not restrict. These statements are coded JUDGE. In the same way, a statement about "severe asthma" would not be encoded as "asthma". The asthma statements that are encoded (CR01, CR02) have no qualifier.
4. **Statements with several conditions.** Only the conditions PRMS can record are encoded, and the rule is marked "partly" in the audit (10 statements). For example, CR01 encodes the asthma part of "Do not use beta blockers in asthmatics and heart failure", because heart failure is not in the diagnosis catalogue.
5. **Narrower conditions than PRMS records.** PRMS records pregnancy without the trimester. A first-trimester restriction is applied to the whole pregnancy only when another statement in the guideline gives the restriction without a trimester (CR07). This is the stricter reading, and it is recorded as such.
6. **Statements that disagree.** When two statements in the guideline differ, the rule follows the more specific prohibition and notes the other one. For example, CR11 follows "Avoid metformin and long-acting sulphonylureas … in individuals with poor kidney and liver function", and notes that the same page says sulphonylureas should be "used with care" in kidney disease.
7. **Reading clinical terms as diagnoses.** Phrases such as "poor kidney and liver function", "kidney disease" and "prostatic enlargement" are read as the closest diagnosis in the catalogue: chronic kidney disease, chronic liver disease and benign prostatic hyperplasia. Each such reading is written in the rule's `interpretation`.
8. **Strength of wording.** "Contraindicated", "should not", "must not", "avoid" and "not recommended" are all encoded as BLOCK, because the prototype has a single action. Statements that only describe a risk are not prohibitions, so they are not in the audit. CR16 is the one rule taken from a risk statement, and it is labelled as interpretive.

### 2.5 Verification

[scripts/guideline-audit/build_audit.py](../scripts/guideline-audit/build_audit.py) checks every rule against the guideline text. It confirms that:

- the quoted statement is on the cited PDF page;
- that PDF page carries the cited printed page number;
- the chapter, section and subheading are the ones the text sits under;
- the rule's `audit_statements` are exactly the statements classified as encoded by it.

It stops with an error if any of these fails. [tests/rules.test.ts](../tests/rules.test.ts) then tests each rule (TC-CR01 to TC-CR22) in every combination it covers. For each drug–diagnosis pair, it checks:

- the diagnosis already on record;
- the diagnosis entered in the same consultation;
- a disputed record;
- a clean history.

For each drug–drug pair, it checks:

- both directions;
- both drugs in one prescription;
- a stopped medicine;
- a disputed record.

The tests also check:

- every drug and diagnosis the rules name is in the catalogues;
- no pair belongs to two rules;
- the coverage figures below can be recomputed from the audit file.

## 3. Coverage

The guideline contains **115 drug contraindication statements**. They come from the 308 sentences with prohibition wording; the other 194 statements were not drug contraindications (NOT_DRUG 90, NOT_CI 100, DUP 4).

**28 of them are within the prototype's scope, and all 28 are encoded (28/28 = 100%).** 25 before the audit, and 3 added after it as CR20 to CR22. 10 of the 28 are encoded only in part. Measured against every drug contraindication statement in the guideline, **28/115 = 24.3%** are encoded.

The other 87 statements were left out for these reasons:

| Reason | Statements |
|---|---|
| Patient's age (AGE) | 34 |
| Drug or condition outside the prototype's catalogue (CAT) | 32 |
| Needs clinical judgement, an examination finding or a severity grade (JUDGE) | 8 |
| Hypersensitivity (ALLERGY) | 7 |
| Needs a measurement or laboratory value (CLIN) | 2 |
| Breastfeeding (LACT) | 2 |
| Dose-dependent (DOSE) | 2 |

The 28 statements map to 21 rules, because some rules encode the same advice given in more than one chapter. CR16 is the 22nd rule; it comes from a risk statement (section 2.4, item 8).

## 4. Traceability matrix

Table N: Rule-to-Guideline Traceability Matrix. Notation used in the encoded logic:

- `patient.has(x)` means that diagnosis x is in one of the patient's active records (at any hospital) or is entered with the prescription.
- `patient.takes(x)` means that x is an ongoing medicine in one of the patient's active records, or another drug in the same prescription.

TC-CRnn tests are in [tests/rules.test.ts](../tests/rules.test.ts). TC-FR3 tests run the seeded patient histories in [tests/scenarios.test.ts](../tests/scenarios.test.ts).

<!-- matrix:start (written by scripts/guideline-audit/build_audit.py) -->
| Rule | Drug or class + condition or drug | Page and section | Guideline text (quoted) | Encoded logic | Tests |
|---|---|---|---|---|---|
| CR01 | beta blocker + asthma | p. 18 (PDF p. 44); Chapter 1: Cardiovascular System Disorders > Hypertension > Notable Adverse Drug Reactions, Contraindications and Caution | "Do not use beta blockers in asthmatics and heart failure" | `IF patient.has(asthma) AND prescription.drug IN beta_blocker {propranolol, atenolol, bisoprolol, carvedilol} THEN BLOCK` | TC-CR01, TC-FR3-01 |
| CR02 | timolol + asthma / heart block | p. 123 (PDF p. 149); Chapter 6: Eye Disorders > Glaucoma > Contraindications | "Timoptol is contraindicated in Asthmatics and patients with heart block." | `IF (patient.has(asthma) OR patient.has(heart_block)) AND prescription.drug == timolol THEN BLOCK` | TC-CR02 |
| CR03 | nsaid + peptic ulcer disease | p. 71 (PDF p. 97); Chapter 3: Dental and Oral Disorders > Pulpitis > Notable Adverse Drug Reactions, Contraindications and Caution | "Aspirin and other NSAIDs … Do not prescribe for patients with peptic ulcer disease" | `IF patient.has(peptic_ulcer_disease) AND prescription.drug IN nsaid {acetylsalicylic_acid, ibuprofen, diclofenac, naproxen} THEN BLOCK` | TC-CR03, TC-FR3-06, TC-FR3-11 |
| CR04 | ace inhibitor / arb + pregnancy | p. 18 (PDF p. 44); Chapter 1: Cardiovascular System Disorders > Hypertension > Notable Adverse Drug Reactions, Contraindications and Caution | "ACEI and ARB are teratogenic, contraindicated in pregnancy and to be used with caution in women in reproductive age group." | `IF patient.has(pregnancy) AND prescription.drug IN ace_inhibitor or arb {lisinopril, enalapril, losartan, valsartan} THEN BLOCK` | TC-CR04, TC-FR3-04 |
| CR05 | warfarin + pregnancy | p. 318 (PDF p. 343); Chapter 14: Rheumatic and Musculoskeletal Disorders > Antiphospholipid Syndrome > Drug Treatment | "Tabs warfarin INR target 2 - 3 if single event; INR 3 - 4 if recurrent venous thrombosis. NOT TO BE USED IN PREGNANCY because of teratogenicity" | `IF patient.has(pregnancy) AND prescription.drug == warfarin THEN BLOCK` | TC-CR05 |
| CR06 | sodium valproate + pregnancy | p. 45 (PDF p. 71); Chapter 2: Central Nervous System Disorders > Seizures/Epilepsies > Notable Adverse Drug Reactions, Contraindications and Caution | "Valproate is contraindicated in pregnant women because of risk of spina bifida" | `IF patient.has(pregnancy) AND prescription.drug == sodium_valproate THEN BLOCK` | TC-CR06 |
| CR07 | metronidazole + pregnancy | p. 69 (PDF p. 95); Chapter 3: Dental and Oral Disorders > Periodontitis > Notable Adverse Drug Reactions, Contraindications and Caution | "Metronidazole is contraindicated in pregnancy" | `IF patient.has(pregnancy) AND prescription.drug == metronidazole THEN BLOCK` | TC-CR07 |
| CR08 | tetracycline / doxycycline + pregnancy | p. 376 (PDF p. 401); Chapter 15: Skin, Hair and Nail Diseases > Acne Vulgaris (Pimples) > Notable Adverse Drug Reactions, Contraindications and Caution | "Tetracyclines, and doxycycline are contraindicated in pregnancy and in children less than 12 years" | `IF patient.has(pregnancy) AND prescription.drug IN {tetracycline, doxycycline} THEN BLOCK` | TC-CR08 |
| CR09 | ciprofloxacin + pregnancy | p. 336 (PDF p. 361); Chapter 15: Skin, Hair and Nail Diseases > Cellulitis > Notable Adverse Drug Reactions, Contraindications and Caution | "Ciprofloxacin is contraindicated in growing adolescents and children below 12 years; also contraindicated in pregnancy" | `IF patient.has(pregnancy) AND prescription.drug == ciprofloxacin THEN BLOCK` | TC-CR09 |
| CR10 | methotrexate + pregnancy | p. 363 (PDF p. 388); Chapter 15: Skin, Hair and Nail Diseases > Psoriasis > Notable Adverse Drug Reactions, Contraindications caution and Contraindications | "Methotrexate: … Contraindicated in pregnancy and breast feeding." | `IF patient.has(pregnancy) AND prescription.drug == methotrexate THEN BLOCK` | TC-CR10 |
| CR11 | metformin / glibenclamide + chronic kidney disease / chronic liver disease | p. 104 (PDF p. 130); Chapter 5: Endocrine Disorders > Diabetes Mellitus > Drug Treatment | "Avoid metformin and long-acting sulphonylureas such as glibenclamide in individuals with poor kidney and liver function" | `IF (patient.has(chronic_kidney_disease) OR patient.has(chronic_liver_disease)) AND prescription.drug IN {metformin, glibenclamide} THEN BLOCK` | TC-CR11, TC-FR3-10 |
| CR12 | tetracycline + chronic kidney disease | p. 164 (PDF p. 190); Chapter 8: Genito-Urinary System Disorders (Nephrology, Urology and Venereology) > Chlamydial Infection (other than Lymphogranuloma venereum) > Notable Adverse Drug Reactions, Contraindications and Caution | "With the exception of doxycycline, tetracyclines may exacerbate renal failure and should not be given to patients with kidney disease" | `IF patient.has(chronic_kidney_disease) AND prescription.drug == tetracycline THEN BLOCK` | TC-CR12 |
| CR13 | anticholinergic + glaucoma / benign prostatic hyperplasia | p. 42 (PDF p. 68); Chapter 2: Central Nervous System Disorders > Parkinsonism > Notable Adverse Drug Reactions, Contraindications and Caution | "Anticholinergic drugs: … Their use is contraindicated in the presence of glaucoma and prostatic enlargement" | `IF (patient.has(glaucoma) OR patient.has(benign_prostatic_hyperplasia)) AND prescription.drug IN anticholinergic {trihexyphenidyl} THEN BLOCK` | TC-CR13 |
| CR14 | acetazolamide + sickle cell disease | p. 123 (PDF p. 149); Chapter 6: Eye Disorders > Glaucoma > Contraindications | "Acetazolamide is contraindicated in patients with pre-existing systemic acidosis, patients with sicke [sic] cell disease and allergy to sulphonamides." | `IF patient.has(sickle_cell_disease) AND prescription.drug == acetazolamide THEN BLOCK` | TC-CR14, TC-FR3-08 |
| CR15 | efavirenz + psychotic disorder | p. 237 (PDF p. 263); Chapter 10: Infectious Diseases/Infestations > Human Immunodeficiency Virus (HIV) Infection > Drug Treatment | "For these reasons, EFV is contraindicated in patients who already have psychiatric manifestations." | `IF patient.has(psychotic_disorder) AND prescription.drug == efavirenz THEN BLOCK` | TC-CR15 |
| CR16 | ace inhibitor + arb | p. 3 (PDF p. 29); Chapter 1: Cardiovascular System Disorders > Acute Coronary Syndrome > Drug Treatment | "There is increased risk of hyperkalaemia, hypotension, and impaired renal function when angiotensin-II receptor antagonists are taken with ACE Inhibitors" | `IF prescription.drug IN ace_inhibitor {lisinopril, enalapril} AND patient.takes(arb {losartan, valsartan}), or the other way round, THEN BLOCK` | TC-CR16, TC-FR3-02 |
| CR17 | potassium supplement + potassium sparing diuretic | p. 15 (PDF p. 41); Chapter 1: Cardiovascular System Disorders > Heart Failure > Notable Adverse Drug Reactions, Contraindications and Caution | "Unless there is a compelling indication, do not combine potassium supplements with potassium-sparing drugs" | `IF prescription.drug IN potassium_supplement {potassium_chloride} AND patient.takes(potassium_sparing_diuretic {spironolactone}), or the other way round, THEN BLOCK` | TC-CR17 |
| CR18 | dolutegravir + carbamazepine / phenytoin / phenobarbital / rifampicin / nevirapine | p. 236 (PDF p. 262); Chapter 10: Infectious Diseases/Infestations > Human Immunodeficiency Virus (HIV) Infection > Drug Treatment | "Avoid co-administration of DTG with carbamazepine, nevirapine, phenytoin, phenobarbitone, rifampicin, dofetilide" | `IF prescription.drug IN dolutegravir AND patient.takes({carbamazepine, phenytoin, phenobarbital, rifampicin, nevirapine}), or the other way round, THEN BLOCK` | TC-CR18, TC-FR3-09, TC-FR3-12 |
| CR19 | heparin + streptokinase | p. 3 (PDF p. 29); Chapter 1: Cardiovascular System Disorders > Acute Coronary Syndrome > Drug Treatment | "Heparin should not be given with streptokinase" | `IF prescription.drug IN heparin AND patient.takes(streptokinase), or the other way round, THEN BLOCK` | TC-CR19 |
| CR20 | carbamazepine + pregnancy | p. 44 (PDF p. 70); Chapter 2: Central Nervous System Disorders > Seizures/Epilepsies > Drug Treatment | "Partial seizures • Carbamazepine … Not recommended in pregnancy" | `IF patient.has(pregnancy) AND prescription.drug == carbamazepine THEN BLOCK` | TC-CR20 |
| CR21 | biguanide / sulphonylurea + pregnancy | p. 104 (PDF p. 130); Chapter 5: Endocrine Disorders > Diabetes Mellitus > Drug Treatment | "Oral anti-diabetic medications should be avoided in Type 1 diabetes patients and should not be used during pregnancy and breast-feeding." | `IF patient.has(pregnancy) AND prescription.drug IN biguanide or sulphonylurea {metformin, glibenclamide} THEN BLOCK` | TC-CR21 |
| CR22 | efavirenz + pregnancy | p. 237 (PDF p. 263); Chapter 10: Infectious Diseases/Infestations > Human Immunodeficiency Virus (HIV) Infection > Drug Treatment | "Foetal abnormalities observed in animal models; efavirenz should not be used in pregnant women or women who might become pregnant while on therapy" | `IF patient.has(pregnancy) AND prescription.drug == efavirenz THEN BLOCK` | TC-CR22 |

Interpretation notes:

- **CR01.** Class statement: 'beta blockers' is expanded to every systemic beta-blocker in the drug catalogue (class beta_blocker); timolol eye drops have their own rule, CR02. Heart failure is not in the diagnosis catalogue, so only the asthma part is encoded.
- **CR02.** Timoptol is a brand of timolol. Both conditions are encoded.
- **CR03.** Class statement: 'Aspirin and other NSAIDs' is expanded to every NSAID in the drug catalogue (class nsaid). The peptic ulcer section (page 141) gives the same advice.
- **CR04.** Class statement: 'ACEI and ARB' is expanded to classes ace_inhibitor and arb. The caution for women of reproductive age is advice, not a prohibition, and is not encoded.
- **CR05.** Corrected in version 1.1: version 1.0 cited page 432, which does not exist in this edition (the last printed page is 404), and paraphrased the text. Encoded as written.
- **CR06.** 'Valproate' is read as sodium valproate, the only valproate in the drug catalogue.
- **CR07.** Two other statements limit this to the first trimester (pages 132 and 160). PRMS records pregnancy without the trimester, and page 69 states the contraindication without one, so the rule applies to the whole pregnancy. This is stricter than the two first-trimester statements.
- **CR08.** Only the pregnancy part is encoded. PRMS does not use the patient's age in the engine, and it does not record breastfeeding (also named on page 164).
- **CR09.** Only the pregnancy part is encoded. The age limits (under 12 years here, under 18 years on page 133) and breastfeeding (page 168) are not.
- **CR10.** Only the pregnancy part is encoded; PRMS does not record breastfeeding.
- **CR11.** 'Poor kidney and liver function' is read as the diagnoses chronic kidney disease and chronic liver disease, because PRMS does not record kidney or liver function tests. A later sentence on the same page says sulphonylureas should only be 'used with care' in kidney disease, so blocking glibenclamide in chronic kidney disease follows the first sentence and is stricter than the second.
- **CR12.** 'Kidney disease' is read as chronic kidney disease, the only kidney diagnosis in the catalogue. Doxycycline is left out, as the statement says.
- **CR13.** Class statement: 'anticholinergic drugs' is expanded to class anticholinergic (trihexyphenidyl). 'Prostatic enlargement' is read as benign prostatic hyperplasia.
- **CR14.** The source misspells 'sickle'; the quotation keeps the original and marks it [sic]. Systemic acidosis (a laboratory finding) and sulphonamide allergy are not encoded.
- **CR15.** 'Psychiatric manifestations' is broader than the catalogue: psychotic disorder is the only psychiatric diagnosis in it, so other psychiatric conditions are not caught.
- **CR16.** Interpretive. The guideline states an increased risk, not a prohibition, so this statement is not among the audit's prohibition sentences. The prototype has no warning level, so it blocks the combination: this is stricter than the source. Class pair ace_inhibitor and arb.
- **CR17.** Class statement: potassium supplements with potassium-sparing drugs. 'Unless there is a compelling indication' calls for a clinical judgement the prototype cannot record, so the rule blocks in every case.
- **CR18.** 'Phenobarbitone' is read as phenobarbital. Dofetilide is not in the drug catalogue and is not encoded.
- **CR19.** Encoded as written.
- **CR20.** Added in version 1.1: the guideline audit found this statement had not been encoded. 'Not recommended' is weaker wording than 'contraindicated'; the prototype has no warning level, so it blocks.
- **CR21.** Added in version 1.1: the guideline audit found this statement had not been encoded. Class statement: 'oral anti-diabetic medications' is expanded to classes biguanide and sulphonylurea (insulin is not oral). Type 1 diabetes is not in the diagnosis catalogue and breastfeeding is not recorded, so only the pregnancy part is encoded. The rule follows this edition's wording; whether that wording matches current practice is a question for clinical review.
- **CR22.** Added in version 1.1: the guideline audit found this half of the sentence had not been encoded (the other half is CR15). 'Women who might become pregnant' cannot be recorded, so only a recorded pregnancy triggers the rule. As with CR21, the rule follows this edition's wording.
<!-- matrix:end -->

## 5. Corrections made by the audit

- **CR05 (warfarin in pregnancy).** Version 1.0 cited page 432, a page this edition does not have, and paraphrased the text ("Heparin safer in pregnancy; warfarin is teratogenic"). The statement is on page 318, under Antiphospholipid Syndrome. The citation now quotes it word for word.
- **CR14 (acetazolamide in sickle cell disease).** The guideline misspells "sickle" as "sicke". The quotation keeps the original and marks it [sic].
- **Three statements within scope had no rule.** These are carbamazepine in pregnancy (page 44), oral anti-diabetic medicines in pregnancy (page 104) and efavirenz in pregnancy (page 237). They were encoded as CR20, CR21 and CR22.
- **CR16 (ACE inhibitor with ARB) is interpretive.** The guideline says the combination raises the risk of hyperkalaemia, hypotension and renal impairment, but it does not prohibit it. The rule blocks it, which is stricter than the source. This is now stated in the rule.

## 6. Known limitations of the rule base

- **One edition.** The rules encode the 3rd edition (2022) as written, including where other guidance may now differ (CR21 and CR22 are examples). They are not updated automatically.
- **Interpretation was involved.** Section 2.4 lists the judgements, and each rule records the ones it relied on. One person classified all 309 statements. No second reviewer checked them, so no agreement between reviewers was measured. A pharmacist or clinician reviewing the 22 rules, and a sample of the excluded statements, would strengthen this.
- **No prospective clinical validation.** The rules have been tested on synthetic patients only. There is no evidence yet of how often they would fire in real practice, how often doctors would find them wrong, or whether they change outcomes.
- **Pairwise only.** Each rule compares one drug with one diagnosis or with one other drug. Effects that need three or more medicines (polypharmacy), or that add up across medicines (for example several drugs that harm the kidney), are not modelled.
- **No dose, age or laboratory logic.** Dose-dependent restrictions, age limits, weight, breastfeeding, allergies and laboratory values are not used. 47 of the 87 excluded statements depend on one of these.
- **One action.** Every rule blocks. Relative contraindications, cautions and "not recommended" are all treated as absolute, and there is no way to record a "compelling indication" and go ahead (CR17).
- **The engine sees only coded entries.** A rule fires only if the diagnosis or medicine was recorded in PRMS from the catalogue lists. Free-text notes, and records kept outside PRMS, are not seen.
- **The audit frame is a lower bound.** The search finds prohibition wording. A contraindication written in other words (as a risk, in a table, or as "dangerous in") can be missed. CR16 shows such a statement exists. The true number of contraindication statements may therefore be higher than 115.

## 7. Reproducing the audit

```bash
pnpm test        # TC-CR01 to TC-CR22 and the audit checks; does not need the PDF
python scripts/guideline-audit/build_audit.py "Nigerian Standard treatment Guidelines.pdf"
                 # needs Python 3 and pdftotext (Poppler); rewrites docs/guideline-audit.csv and the matrix above,
                 # and stops with an error if any rule does not match the guideline
```
