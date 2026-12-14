"""Guideline audit for the Contraindication Engine's rule base.

Usage:  python scripts/guideline-audit/build_audit.py "<path to the guideline PDF>"
Needs:  Python 3.9+, and pdftotext (Poppler) on the PATH. A text file made earlier with
        `pdftotext -enc UTF-8 -layout <pdf> <txt>` can be given instead of the PDF.

The guideline is the Nigeria Standard Treatment Guidelines, 3rd ed. (Federal Ministry of Health, 2022), 430 PDF pages.

What it does:
1. Finds every sentence of the guideline that prohibits or advises against something (the PRO pattern below), with
   its chapter, condition, subheading and page. These are the candidate statements, numbered S001, S002, ...
2. Joins them with the manual decision for each one in classification.py and writes docs/guideline-audit.csv.
3. Checks every rule in src/data/contraindication_rules.json against the guideline: the quoted statement is on the
   cited page, the page number, chapter, section and subheading are right, and the rule's audit_statements are
   exactly the candidate statements classified as encoded by that rule.
4. Prints the coverage figures and rewrites the traceability matrix in docs/rule-traceability.md.
It stops with an error if any check fails.
"""
import csv
import json
import os
import re
import runpy
import shutil
import subprocess
import sys
import unicodedata
from collections import Counter

sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
RULES = os.path.join(ROOT, "src", "data", "contraindication_rules.json")
CASES = os.path.join(ROOT, "seed", "data", "prescription_test_cases.json")
CSV_OUT = os.path.join(ROOT, "docs", "guideline-audit.csv")
DOC = os.path.join(ROOT, "docs", "rule-traceability.md")

classification = runpy.run_path(os.path.join(HERE, "classification.py"))
C, ADDED_AFTER_AUDIT = classification["C"], classification["ADDED_AFTER_AUDIT"]

# ---------------------------------------------------------------- 1. the guideline text
if len(sys.argv) != 2:
    sys.exit(__doc__)
source = sys.argv[1]
if source.lower().endswith(".pdf"):
    if not shutil.which("pdftotext"):
        sys.exit("pdftotext was not found. Install Poppler, or give a text file made with pdftotext -enc UTF-8 -layout.")
    raw = subprocess.run(["pdftotext", "-enc", "UTF-8", "-layout", source, "-"], capture_output=True, check=True).stdout
    text = raw.decode("utf-8")
else:
    text = open(source, encoding="utf-8").read()
# NFKC turns the ligatures of the PDF (for example "ﬁ") back into plain letters.
pages = unicodedata.normalize("NFKC", text).split("\f")
if len(pages) < 430:
    sys.exit(f"expected the 430-page 3rd edition, got {len(pages)} pages")

PRO = re.compile(
    r"contra-?indicat|\bdo not\b|\bdon'?t\b|should not|must not|\bavoid|not be (given|used|prescribed|administered|combined)"
    r"|not to be (given|used)|not recommended|\bnever\b",
    re.I,
)
SUBHEADINGS = {
    "Introduction", "Clinical Features", "Clinical features", "Differential Diagnoses", "Differential Diagnosis",
    "Complications", "Investigations", "Treatment Goals", "Treatment goals", "Treatment Objectives", "Non-drug Treatment",
    "Non-Drug Treatment", "Drug Treatment", "Supportive Measures", "Prevention", "Notes", "Note", "Referral",
    "Notable Adverse Drug Reactions, Contraindications and Caution", "Contraindications", "Treatment", "Diagnosis",
    "Causes", "Aetiology",
}
BULLETS = ("•", "・", "�")
SMALL = {"And", "Of", "In", "The", "Or", "For", "To"}


def title(s):
    words = s.title().split(" ")
    return " ".join(w.lower() if i and w in SMALL else w for i, w in enumerate(words))


def printed_number(page):
    lines = [l.strip() for l in page.splitlines() if l.strip()]
    return lines[-1] if lines and re.fullmatch(r"[0-9]{1,3}|[ivxlc]{1,6}", lines[-1]) else None


# The text is cut into units: a bullet or dash item with its continuation lines, or a run of prose lines.
units = []
chapter = condition = sub = None
pending_chapter = False
prev = ""
recent = []
current = None
for pi, page in enumerate(pages, start=1):
    pp = printed_number(page)
    for rawline in page.splitlines():
        line = rawline.strip()
        if not line or (pp is not None and line == pp):
            continue
        m = re.match(r"^CHAPTER\s+(\d+)\s*:?\s*(.*)$", line)
        if m:
            chapter, pending_chapter, current = f"Chapter {m.group(1)}", True, None
            if m.group(2):
                chapter += ": " + title(m.group(2))
                pending_chapter = False
            prev = line; recent = (recent + [line])[-6:]
            continue
        if pending_chapter:
            chapter += (" " if chapter.endswith(",") else ": ") + title(line)
            # Chapter 8's title runs over two lines.
            pending_chapter = line.endswith(",")
            prev = line; recent = (recent + [line])[-6:]
            continue
        if line == "Introduction" and prev and not prev.startswith(BULLETS) and prev not in SUBHEADINGS:
            # A condition's name is the line above "Introduction", or several lines when a bracket runs over them.
            name, k = [prev], len(recent) - 2  # recent[-1] is prev
            while ")" in name[0] and "(" not in " ".join(name) and k >= 0:  # closed here, opened on a line above
                name.insert(0, recent[k])
                k -= 1
            if name[0].startswith("(") and k >= 0:  # the bracket opens its own line: the name is above it
                name.insert(0, recent[k])
            condition = " ".join(name)
        if line in SUBHEADINGS:
            sub, current = line, None
            prev = line; recent = (recent + [line])[-6:]
            continue
        if line.startswith(BULLETS) or rawline.lstrip().startswith("- ") or current is None:
            current = {"text": line.lstrip("".join(BULLETS) + "- ").strip(), "pdf_page": pi, "chapter": chapter,
                       "condition": condition, "subheading": sub}
            units.append(current)
        else:
            current["text"] += " " + line
        prev = line; recent = (recent + [line])[-6:]

for u in units:
    u["printed_page"] = printed_number(pages[u["pdf_page"] - 1])
    u["text"] = re.sub(r"\s+", " ", u["text"])

candidates = []
for u in units:
    for sentence in re.split(r"(?<=[.;])\s+(?=[A-Z])", u["text"]):
        if PRO.search(sentence):
            candidates.append({**u, "text": sentence.strip()})
for i, c in enumerate(candidates, start=1):
    c["id"] = f"S{i:03d}"

# S167 holds two statements, separated by a bullet that pdftotext prints as a middle dot.
rows = []
for c in candidates:
    if c["id"] == "S167":
        first, second = c["text"].split(" · ", 1)
        rows += [{**c, "text": first}, {**c, "id": "S167b", "text": second}]
    else:
        rows.append(c)

errors = []
if {r["id"] for r in rows} != set(C):
    errors.append(f"the candidate statements ({len(rows)}) do not match classification.py ({len(C)}): "
                  f"missing {sorted(set(C) - {r['id'] for r in rows})}, unclassified {sorted({r['id'] for r in rows} - set(C))}")

# ---------------------------------------------------------------- 2. the audit table
os.makedirs(os.path.dirname(CSV_OUT), exist_ok=True)
with open(CSV_OUT, "w", encoding="utf-8-sig", newline="") as f:
    w = csv.writer(f)
    w.writerow(["statement", "pdf_page", "printed_page", "chapter", "section", "subheading", "text", "code",
                "code_at_audit", "rule_or_drug", "note"])
    for r in rows:
        code, what, note = C.get(r["id"], ("?", "", ""))
        w.writerow([r["id"], r["pdf_page"], r["printed_page"], r["chapter"], r["condition"], r["subheading"], r["text"],
                    code, "GAP" if r["id"] in ADDED_AFTER_AUDIT else code, what, note])

# ---------------------------------------------------------------- 3. the rules against the guideline
rules = json.load(open(RULES, encoding="utf-8"))["rules"]


def squash(s):
    # Line breaks, hyphenation at line ends and bullet characters differ between the PDF and a quotation.
    return re.sub(r"[\s•・·�]", "", s.replace("[sic]", ""))


for rule in rules:
    src = rule["source"]
    page = pages[src["pdf_page"] - 1]
    if printed_number(page) != str(src["printed_page"]):
        errors.append(f"{rule['id']}: PDF page {src['pdf_page']} is printed page {printed_number(page)}, not {src['printed_page']}")
    flat, at = squash(page), 0
    for fragment in src["statement"].split(" … "):
        at = flat.find(squash(fragment), at)
        if at < 0:
            errors.append(f"{rule['id']}: not found on PDF page {src['pdf_page']}: {fragment!r}")
            break
    last = squash(src["statement"].split(" … ")[-1])
    unit = next((u for u in units if u["pdf_page"] == src["pdf_page"] and last in squash(u["text"])), None)
    if unit is None:
        errors.append(f"{rule['id']}: the statement is not in one text unit on PDF page {src['pdf_page']}")
    else:
        for key, got in (("chapter", unit["chapter"]), ("section", unit["condition"])):
            if src[key] != got:
                errors.append(f"{rule['id']}: {key} is {got!r} in the guideline, {src[key]!r} in the rule")
        # A subheading printed over two lines ends with the part the extraction sees.
        if not src["subheading"].endswith(unit["subheading"]):
            errors.append(f"{rule['id']}: subheading is {unit['subheading']!r} in the guideline, {src['subheading']!r} in the rule")
    encoded = sorted(k for k, v in C.items() if v[0] == "ENC" and v[1] == rule["id"])
    if sorted(rule["audit_statements"]) != encoded:
        errors.append(f"{rule['id']}: audit_statements {rule['audit_statements']} but classification.py has {encoded}")
known = {r["id"] for r in rules}
for k, v in C.items():
    if v[0] == "ENC" and v[1] not in known:
        errors.append(f"{k} is classified as encoded by {v[1]}, which is not a rule")
    if v[0] == "GAP":
        errors.append(f"{k} is an unencoded statement within scope (GAP)")

if errors:
    sys.exit("Audit failed:\n  " + "\n  ".join(errors))

# ---------------------------------------------------------------- 4. figures and the matrix
codes = Counter(v[0] for v in C.values())
not_ci = codes["NOT_DRUG"] + codes["NOT_CI"] + codes["DUP"]
n = len(C) - not_ci
m = codes["ENC"]
partly = sum(1 for v in C.values() if v[0] == "ENC" and v[2].startswith("partly"))
outside = {k: codes[k] for k in ("CAT", "AGE", "JUDGE", "ALLERGY", "CLIN", "LACT", "DOSE")}
print(f"candidate sentences:                 {len(candidates)} ({len(C)} statements: S167 holds two)")
print(f"not drug contraindications:          {not_ci} (NOT_DRUG {codes['NOT_DRUG']}, NOT_CI {codes['NOT_CI']}, DUP {codes['DUP']})")
print(f"drug contraindication statements N:  {n}")
print(f"within the prototype's scope:        {m} ({m - len(ADDED_AFTER_AUDIT)} encoded before the audit, "
      f"{len(ADDED_AFTER_AUDIT)} added after it); all encoded, {partly} only in part")
print(f"encoded share of all N:              {m}/{n} = {m / n:.1%}")
print(f"outside the scope:                   {n - m}: " + ", ".join(f"{k} {v}" for k, v in outside.items()))
print(f"rules checked against the guideline: {len(rules)}")
print(f"wrote {os.path.relpath(CSV_OUT, ROOT)}")

cases = json.load(open(CASES, encoding="utf-8"))
catalogue = {d["id"]: d["class"] for d in json.load(open(os.path.join(ROOT, "src", "data", "drug_catalogue.json"), encoding="utf-8"))}


def drug_set(drugs, classes):
    names = ", ".join(drugs)
    if classes:
        return f"{' or '.join(classes)} {{{names}}}"
    return drugs[0] if len(drugs) == 1 else f"{{{names}}}"


def logic(rule):
    drugs = drug_set(rule["drugs"], rule.get("drug_classes"))
    if rule["type"] == "DRUG_DIAGNOSIS_CONFLICT":
        has = " OR ".join(f"patient.has({d})" for d in rule["diagnoses"])
        has = f"({has})" if len(rule["diagnoses"]) > 1 else has
        test = "==" if len(rule["drugs"]) == 1 and not rule.get("drug_classes") else "IN"
        return f"IF {has} AND prescription.drug {test} {drugs} THEN BLOCK"
    other = drug_set(rule["conflicts_with"], rule.get("conflicts_with_classes"))
    return f"IF prescription.drug IN {drugs} AND patient.takes({other}), or the other way round, THEN BLOCK"


def pair(rule):
    left = " / ".join(rule.get("drug_classes") or rule["drugs"]).replace("_", " ")
    right = rule["diagnoses"] if rule["type"] == "DRUG_DIAGNOSIS_CONFLICT" else (rule.get("conflicts_with_classes") or rule["conflicts_with"])
    return f"{left} + {' / '.join(right).replace('_', ' ')}"


def cell(s):
    return str(s).replace("|", "\\|")


lines = ["| Rule | Drug or class + condition or drug | Page and section | Guideline text (quoted) | Encoded logic | Tests |",
         "|---|---|---|---|---|---|"]
for rule in rules:
    s = rule["source"]
    tests = [f"TC-{rule['id']}"] + [c["test_id"] for c in cases if c["expected"] == "BLOCK:" + rule["id"]]
    where = f"p. {s['printed_page']} (PDF p. {s['pdf_page']}); {s['chapter']} > {s['section']} > {s['subheading']}"
    lines.append(f"| {rule['id']} | {cell(pair(rule))} | {cell(where)} | \"{cell(s['statement'])}\" | `{cell(logic(rule))}` | {', '.join(tests)} |")
lines += ["", "Interpretation notes:", ""]
lines += [f"- **{r['id']}.** {r['interpretation']}" for r in rules]

if os.path.exists(DOC):
    doc = open(DOC, encoding="utf-8").read()
    start, end = "<!-- matrix:start (written by scripts/guideline-audit/build_audit.py) -->", "<!-- matrix:end -->"
    if start in doc and end in doc:
        doc = doc[: doc.index(start) + len(start)] + "\n" + "\n".join(lines) + "\n" + doc[doc.index(end):]
        open(DOC, "w", encoding="utf-8", newline="\n").write(doc)
        print(f"updated the matrix in {os.path.relpath(DOC, ROOT)}")
