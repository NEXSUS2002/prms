import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useSession } from "~/components/session";
import { labImageUrl, parseResult, TITLE } from "~/components/Timeline";
import { Icon } from "~/components/ui";
import { call } from "~/lib/call";
import { type ExtractEntry, extractHospitals, recordExtract, vitalsLine } from "~/lib/extract";
import { age, fmtDate, fmtDateTime } from "~/lib/format";
import type { LabItem, TimelineRecord } from "~/lib/types";
import { getMyTimeline } from "~/server/api.functions";

// FR8: the patient downloads or prints his or her record, from all hospitals or from one. The page is laid out as a
// document; the browser prints it on paper or, with "Save as PDF" chosen as the printer, saves it as a PDF file.
// The browser does the typesetting, so every name prints correctly, including Yoruba, Igbo and Hausa letters
// such as ọ, ẹ, ṣ and ƙ, which the fonts built into PDF files cannot show.
export const Route = createFileRoute("/patient/record")({
  validateSearch: (search: Record<string, unknown>) => ({
    hospital: typeof search.hospital === "string" && search.hospital ? search.hospital : "all",
  }),
  loader: async () => call(getMyTimeline()),
  // The page title becomes the PDF's suggested file name.
  head: ({ loaderData, match }) => {
    if (!loaderData) return {};
    const scope = recordExtract(loaderData, match.search.hospital).scope;
    return { meta: [{ title: `PRMS record ${loaderData.patient.code} ${scope?.name ?? "all hospitals"} ${new Date().toISOString().slice(0, 10)}` }] };
  },
  component: RecordExtract,
});

const STATUS: Record<string, string> = { FULFILLED: "Result", PENDING: "Result awaited", EXPIRED: "Not performed: the request expired" };

function RecordExtract() {
  const t = Route.useLoaderData();
  const { hospital } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { chain } = useSession();
  const hospitals = useMemo(() => extractHospitals(t), [t]);
  const x = useMemo(() => recordExtract(t, hospital), [t, hospital]);
  const [prepared] = useState(() => new Date().toISOString());
  const p = t.patient;

  return (
    <>
      <div className="no-print stack">
        <div>
          <Link className="link small" to="/patient">
            Back to timeline
          </Link>
          <h1 className="h1" style={{ marginTop: 8 }}>
            Download or print your record
          </h1>
          <p className="lede">
            Choose the hospital whose records you want, or all of them. To keep a soft copy, choose <b>Save as PDF</b> as the printer; to get a paper copy, choose your printer.
          </p>
        </div>
        <div className="card row" style={{ alignItems: "flex-end", gap: 16 }}>
          <div className="field" style={{ flex: "1 1 260px" }}>
            <label htmlFor="scope">Records from</label>
            <select id="scope" className="select" value={x.scope?.id ?? "all"} onChange={(e) => navigate({ search: { hospital: e.target.value }, replace: true })}>
              <option value="all">All hospitals</option>
              {hospitals.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => window.print()}>
            <Icon name="print" />
            Print or save as PDF
          </button>
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          On a phone, open PRMS in Chrome or Safari to save or print: the MetaMask app's browser may not offer printing.
        </p>
      </div>

      <article className="doc" aria-label="Record extract">
        <header className="doc-head">
          <div>
            <div className="doc-brand">PRMS · Patient Records Management System</div>
            <h2 className="doc-title">Medical record</h2>
            <div>{x.scope ? `Entries and laboratory results from ${x.scope.name}` : "Entries and laboratory results from every hospital on the network"}</div>
          </div>
          <div className="doc-prepared">
            Prepared {fmtDateTime(prepared)}
            <br />
            at the patient's request
          </div>
        </header>

        <section className="doc-sec">
          <dl className="doc-kv">
            <dt>Name</dt>
            <dd>{p.name}</dd>
            <dt>PRMS number</dt>
            <dd className="mono">{p.code}</dd>
            <dt>Sex</dt>
            <dd>{p.sex === "F" ? "Female" : "Male"}</dd>
            <dt>Date of birth</dt>
            <dd>
              {fmtDate(p.dateOfBirth)} (age {age(p.dateOfBirth)})
            </dd>
            <dt>Blood group</dt>
            <dd>{p.bloodGroup ?? "Not recorded"}</dd>
            <dt>Genotype</dt>
            <dd>{p.genotype ?? "Not recorded"}</dd>
          </dl>
        </section>

        <section className="doc-sec">
          <h3>Summary</h3>
          <dl className="doc-kv">
            <dt>Diagnoses on record</dt>
            <dd>{x.diagnoses.join("; ") || "None recorded"}</dd>
            <dt>Ongoing medicines</dt>
            <dd>{x.medications.join("; ") || "None recorded"}</dd>
          </dl>
        </section>

        <section className="doc-sec">
          <h3>Clinical entries ({x.entries.length})</h3>
          {!x.entries.length ? <p>No clinical entries.</p> : x.entries.map((e) => <DocEntry key={e.record.id} e={e} />)}
        </section>

        <section className="doc-sec">
          <h3>Laboratory investigations ({x.labs.length})</h3>
          {!x.labs.length ? <p>No laboratory investigations.</p> : x.labs.map((l) => <DocLab key={l.id} l={l} />)}
        </section>

        <footer className="doc-foot">
          This is a copy of the record held in PRMS, prepared at the patient's request. Each clinical entry is linked to the one before it by a SHA-256 fingerprint, and each fingerprint, like each laboratory result's, is anchored on the{" "}
          {chain.chainName} ledger{chain.contractAddress ? <> in contract <span className="mono">{chain.contractAddress}</span></> : null}. An entry changed after it was written would no longer match its anchored fingerprint, so this copy can be checked against the
          ledger.
        </footer>
      </article>
    </>
  );
}

function RecordLines({ r }: { r: TimelineRecord }) {
  const vitals = vitalsLine(r.vitals);
  return (
    <>
      {r.diagnosis.length ? (
        <p>
          <b>Diagnosis:</b> {r.diagnosis.map((d) => d.name).join("; ")}
        </p>
      ) : null}
      {r.notes ? <p>{r.notes}</p> : null}
      {vitals ? <p>{vitals}</p> : null}
      {r.medications.length ? (
        <ul>
          {r.medications.map((m, i) => (
            <li key={i}>
              <b>{m.name}</b>
              {[m.dose, m.frequency, m.duration].filter(Boolean).length ? `: ${[m.dose, m.frequency, m.duration].filter(Boolean).join(", ")}` : ""}
              {m.ongoing && !/ongoing/i.test(m.duration) ? " (ongoing)" : ""}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="doc-hash">
        Fingerprint <span className="mono">{r.recordHash}</span>
        <br />
        {r.txHash ? (
          <>
            Ledger transaction <span className="mono">{r.txHash}</span>
          </>
        ) : (
          "Historic entry, recorded before the ledger was used"
        )}
      </p>
    </>
  );
}

const by = (r: TimelineRecord) => `${r.hospital}, ${r.city} · ${r.author}`;

function DocEntry({ e }: { e: ExtractEntry }) {
  const r = e.record;
  const disputed = r.status === "DISPUTED";
  return (
    <div className={`doc-entry${disputed ? " disputed" : ""}`}>
      <div className="doc-entry-head">
        <b>{TITLE[r.type] ?? r.type}</b>
        <span>{fmtDateTime(r.timestamp)}</span>
      </div>
      <div className="doc-meta">{by(r)}</div>
      {disputed ? <p className="doc-flag">Disputed: this entry was found to be wrong and is replaced by the correction below. It is kept unchanged, because PRMS never erases a clinical entry.</p> : null}
      {e.corrects ? (
        <p className="doc-flag">
          Corrects the entry of {fmtDateTime(e.corrects.timestamp)} at {e.corrects.hospital}
          {e.corrects.diagnosis.length ? `, which recorded: ${e.corrects.diagnosis.map((d) => d.name).join("; ")}` : ""}.
        </p>
      ) : null}
      <RecordLines r={r} />
      {e.correction ? (
        <div className="doc-correction">
          <div className="doc-entry-head">
            <b>Correction</b>
            <span>{fmtDateTime(e.correction.timestamp)}</span>
          </div>
          <div className="doc-meta">{by(e.correction)}</div>
          <RecordLines r={e.correction} />
        </div>
      ) : null}
    </div>
  );
}

function DocLab({ l }: { l: LabItem }) {
  const res = parseResult(l.result);
  return (
    <div className="doc-entry">
      <div className="doc-entry-head">
        <b>
          {l.investigation} <span className="mono">{l.code}</span>
        </b>
        <span>{STATUS[l.status] ?? l.status}</span>
      </div>
      <div className="doc-meta">
        Ordered {fmtDateTime(l.orderedAt)} by {l.orderedBy}, {l.orderedFrom} · performed by {l.department}, {l.hospital}
        {l.uploadedAt ? ` · reported ${fmtDateTime(l.uploadedAt)}` : ""}
      </div>
      {res?.result ? <p className="doc-result">{res.result}</p> : null}
      {res?.comment ? <p>{res.comment}</p> : null}
      {l.images.length ? (
        <div className="doc-images">
          {l.images.map((img, i) => (
            <figure key={img.id}>
              <img src={labImageUrl(img.id)} alt={`${l.investigation}, image ${i + 1}`} />
              <figcaption>
                Image {i + 1} of {l.images.length}: {img.name}
              </figcaption>
            </figure>
          ))}
        </div>
      ) : null}
      {l.txHash ? (
        <p className="doc-hash">
          Ledger transaction <span className="mono">{l.txHash}</span>
        </p>
      ) : null}
    </div>
  );
}
