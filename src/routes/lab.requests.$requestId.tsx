import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Badge, Banner, Hash, useAction } from "~/components/ui";
import { call, messageOf } from "~/lib/call";
import { fmtDateTime, until } from "~/lib/format";
import { LAB_IMAGES, fileSize, type PreparedImage, prepareImage } from "~/lib/labImages";
import type { Data } from "~/lib/types";
import { getLabRequest, uploadResult } from "~/server/api.functions";

export const Route = createFileRoute("/lab/requests/$requestId")({
  loader: async ({ params }) => call(getLabRequest({ data: { requestId: params.requestId } })),
  component: Upload,
});

function Upload() {
  const r = Route.useLoaderData();
  const { requestId } = Route.useParams();
  const act = useAction();
  const [result, setResult] = useState("");
  const [comment, setComment] = useState("");
  const [done, setDone] = useState<Data<typeof uploadResult> | null>(null);
  const [images, setImages] = useState<PreparedImage[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const closed = r.status !== "PENDING";
  const locked = Boolean(done) || closed;

  // The previews are kept in the browser's memory until the page is left.
  const previews = useRef<PreparedImage[]>([]);
  previews.current = images;
  useEffect(() => () => previews.current.forEach((img) => URL.revokeObjectURL(img.preview)), []);

  const addImages = async (input: HTMLInputElement) => {
    const files = Array.from(input.files ?? []);
    input.value = ""; // so that choosing the same file again, after removing it, still counts as a change
    if (!files.length) return;
    const room = LAB_IMAGES.max - images.length;
    setImageError(files.length > room ? `Only ${LAB_IMAGES.max} images can be attached; the first ${room} you chose were added.` : null);
    setPreparing(true);
    const added: PreparedImage[] = [];
    try {
      for (const file of files.slice(0, room)) added.push(await prepareImage(file));
      const total = [...images, ...added].reduce((n, img) => n + img.size, 0);
      if (total > LAB_IMAGES.totalBytes) {
        throw new Error(`Together the images would come to ${fileSize(total)}; the limit is ${fileSize(LAB_IMAGES.totalBytes)}. Attach fewer images.`);
      }
      setImages([...images, ...added]);
    } catch (e) {
      added.forEach((img) => URL.revokeObjectURL(img.preview));
      setImageError(messageOf(e));
    } finally {
      setPreparing(false);
    }
  };

  const removeImage = (i: number) => {
    URL.revokeObjectURL(images[i].preview);
    setImages(images.filter((_, k) => k !== i));
    setImageError(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const upload = { token: r.token ?? "", result, comment, images: images.map(({ name, data }) => ({ name, data })) };
    const res = await act.run(() => call(uploadResult({ data: { requestId, upload } })));
    if (res) setDone(res);
  };

  return (
    <>
      <div>
        <Link className="link small" to="/lab">
          Back to work queue
        </Link>
        <h1 className="h1" style={{ marginTop: 8 }}>
          {r.investigation}
        </h1>
        <p className="lede">
          Requisition <span className="mono">{r.code}</span> · ordered by {r.orderedBy}, {r.orderedFrom}, {fmtDateTime(r.orderedAt)}
        </p>
      </div>
      {done ? (
        <Banner tone="ok">
          <b>Result accepted{done.images ? ` with ${done.images === 1 ? "1 image" : `${done.images} images`}` : ""}.</b> It was encrypted for the ordering physician and anchored on the ledger; the token is now used up.{" "}
          <Hash value={done.txHash} label="anchored" />{" "}
          <Link className="link" to="/lab">
            Back to the queue
          </Link>
        </Banner>
      ) : null}
      {act.error ? (
        <Banner tone="danger">
          <b>Upload refused.</b> {act.error}
        </Banner>
      ) : null}
      <div className="cols">
        <form className="card stack" onSubmit={submit}>
          <h2 className="h2">Result</h2>
          {closed && !done ? <Banner tone="warn">This requisition has already been fulfilled. Its token cannot be used again.</Banner> : null}
          {r.expired && !closed ? <Banner tone="warn">The token for this requisition has expired. An upload will be refused; the doctor must place a new order.</Banner> : null}
          <div className="field">
            <label htmlFor="res">Findings{images.length ? " (optional when images are attached)" : ""}</label>
            <textarea className="textarea" id="res" required={!images.length} style={{ minHeight: 160 }} value={result} onChange={(e) => setResult(e.target.value)} placeholder={"One value per line, for example:\nHaemoglobin 12.1 g/dL\nWhite cell count 7.4 x10^9/L"} disabled={locked} />
          </div>
          <div className="field">
            <label htmlFor="img">Images of the result (optional)</label>
            <input className="input" id="img" type="file" accept="image/*" multiple disabled={locked || preparing || images.length >= LAB_IMAGES.max} onChange={(e) => addImages(e.currentTarget)} />
            <span className="small muted">
              A photo or scan of the analyser printout, film or slide: up to {LAB_IMAGES.max} images, {fileSize(LAB_IMAGES.totalBytes)} in all. Each is reduced in size, and cleared of the hidden details a camera adds, before it is sent.
            </span>
            {preparing ? <span className="small">Preparing images…</span> : null}
            {imageError ? (
              <span className="small" role="alert" style={{ color: "var(--color-danger)" }}>
                {imageError}
              </span>
            ) : null}
            {images.length ? (
              <div className="lab-images">
                {images.map((img, i) => (
                  <figure className="lab-thumb" key={img.preview}>
                    <img src={img.preview} alt={`Image ${i + 1}: ${img.name}`} />
                    <figcaption>
                      <span>
                        {img.name} · {fileSize(img.size)}
                      </span>
                      {!locked ? (
                        <button type="button" className="rm" onClick={() => removeImage(i)} aria-label={`Remove ${img.name}`}>
                          Remove
                        </button>
                      ) : null}
                    </figcaption>
                  </figure>
                ))}
              </div>
            ) : null}
          </div>
          <div className="field">
            <label htmlFor="com">Comment for the physician (optional)</label>
            <input className="input" id="com" value={comment} onChange={(e) => setComment(e.target.value)} disabled={locked} />
          </div>
          <div className="row grow-sm">
            <button className="btn btn-primary" disabled={act.busy || preparing || locked}>
              {act.busy ? "Encrypting and anchoring…" : "Upload result"}
            </button>
            <Link className="btn btn-secondary" to="/lab">
              Cancel
            </Link>
          </div>
        </form>
        <aside className="stack">
          <section className="card">
            <h2 className="h2">Requisition</h2>
            <dl className="kv" style={{ marginTop: 14 }}>
              <dt>Patient</dt>
              <dd>
                {r.patient} <span className="mono small muted">{r.patientCode}</span>
              </dd>
              <dt>Specimen</dt>
              <dd>{r.specimen ?? "Not stated"}</dd>
              <dt>Clinical indication</dt>
              <dd>{r.clinicalIndication ?? "Not stated"}</dd>
              <dt>Token</dt>
              <dd>
                {closed || done ? <Badge>Used</Badge> : r.expired ? <Badge tone="danger">Expired</Badge> : <Badge tone="pending">Valid, expires {until(r.expiresAt)}</Badge>}
                <div style={{ marginTop: 6 }}>
                  <Hash value={"0x" + r.tokenHash} label="token" />
                </div>
              </dd>
            </dl>
          </section>
          <section className="card sunken">
            <h2 className="h3">Write-only access</h2>
            <p className="small" style={{ margin: "6px 0 0" }}>
              The token lets you upload one result for this requisition. It does not let you read the patient's record, and once used or expired it stops working.
            </p>
          </section>
        </aside>
      </div>
    </>
  );
}
