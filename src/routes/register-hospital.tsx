import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { AuthLayout } from "~/components/AuthArt";
import { PassphraseMeter } from "~/components/PassphraseMeter";
import { Badge, Banner, ErrorBanner, PasswordInput } from "~/components/ui";
import { call, messageOf } from "~/lib/call";
import { bindingMessage, MIN_PASSPHRASE } from "~/lib/keystore";
import { passphraseStrength } from "~/lib/passphraseStrength";
import { makeWallet } from "~/lib/wallet";
import { submitApplication } from "~/server/api.functions";

export const Route = createFileRoute("/register-hospital")({ component: RegisterHospital });

const STATES = ["Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno", "Cross River", "Delta", "Ebonyi", "Edo", "Ekiti", "Enugu", "Federal Capital Territory", "Gombe", "Imo", "Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi", "Kogi", "Kwara", "Lagos", "Nasarawa", "Niger", "Ogun", "Ondo", "Osun", "Oyo", "Plateau", "Rivers", "Sokoto", "Taraba", "Yobe", "Zamfara"];
const LABS = ["Haematology", "Radiology", "Chemical Pathology", "Medical Microbiology", "Histopathology", "Blood Bank"];

function RegisterHospital() {
  const [f, setF] = useState({ name: "", level: "secondary", state: "Lagos", city: "", facilityRegistrationNo: "", adminName: "", adminEmail: "", adminPassword: "", walletPassphrase: "", walletPassphraseAgain: "", other: "" });
  const [labs, setLabs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ reference: string; name: string; adminName: string; recoveryCode: string } | null>(null);
  // What a guesser who knows this application would try first in the administrator's wallet passphrase.
  const about = [f.adminName, f.adminEmail, f.name, f.city, f.state];
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const departments = [...labs, ...f.other.split(",").map((x) => x.trim()).filter(Boolean)];
      const problem = (await passphraseStrength(f.walletPassphrase, about)).problem ?? (f.walletPassphrase !== f.walletPassphraseAgain ? "The two wallet passphrases are not the same." : null);
      if (problem) throw new Error(problem);
      if (f.walletPassphrase === f.adminPassword) throw new Error("Choose a wallet passphrase that is different from the sign-in password.");
      // The administrator's wallet is made here, in this browser. Only its sealed keystore is sent with the application.
      const w = await makeWallet(f.walletPassphrase, bindingMessage(f.adminEmail.trim().toLowerCase()));
      const { walletPassphrase: _p, walletPassphraseAgain: _a, ...form } = f;
      const res = await call(submitApplication({ data: { ...form, departments, adminWallet: w.address, adminKeystore: w.keystore, adminWalletSignature: w.signature } }));
      setDone({ ...res, recoveryCode: w.recoveryCode });
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      wide
      headline="Bring your hospital onto the network."
      points={[
        { title: "Apply", text: "Tell us about the facility and who will administer it." },
        { title: "Registrar review", text: "The platform registrar checks the facility registration." },
        { title: "Hospital recorded on the ledger", text: "The administrator's wallet, made with this form, becomes the only one that can verify your staff." },
        { title: "Add your departments and staff", text: "Doctors, nurses and laboratory staff, each with a verified licence." },
      ]}
    >
      <div>
        <div className="eyebrow">Hospital registration</div>
        <h1 className="h1" style={{ marginTop: 8 }}>
          Register a hospital
        </h1>
        <p className="lede">For hospital management. Patients and staff do not use this form.</p>
      </div>

      {done ? (
        <div className="stack">
          <Banner tone="warn" icon="clock">
            <b>Application received.</b> It is waiting for the platform registrar. Once the hospital is recorded on the ledger, the administrator can sign in with the email and password given here.
          </Banner>
          <dl className="kv card tight">
            <dt>Reference</dt>
            <dd className="mono">{done.reference}</dd>
            <dt>Hospital</dt>
            <dd>{done.name}</dd>
            <dt>Administrator</dt>
            <dd>{done.adminName}</dd>
            <dt>Status</dt>
            <dd>
              <Badge tone="pending">Awaiting registrar</Badge>
            </dd>
          </dl>
          <Banner tone="ok">
            <b>The administrator's wallet recovery code:</b> <span className="mono">{done.recoveryCode}</span>. If the wallet passphrase is forgotten, this code is the only way to set a new one, and PRMS cannot show it again. Write it down and keep it with the hospital's management records.
          </Banner>
          <Link className="btn btn-secondary btn-block" to="/">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form className="stack" onSubmit={submit}>
          <ErrorBanner message={error} />
          <div className="field">
            <label htmlFor="hn">Hospital name</label>
            <input className="input" id="hn" required value={f.name} onChange={set("name")} />
          </div>
          <div className="grid2 keep2">
            <div className="field">
              <label htmlFor="lv">Level of care</label>
              <select className="select" id="lv" value={f.level} onChange={set("level")}>
                <option value="primary">Primary</option>
                <option value="secondary">Secondary</option>
                <option value="tertiary">Tertiary</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="st">State</label>
              <select className="select" id="st" value={f.state} onChange={set("state")}>
                {STATES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid2 keep2">
            <div className="field">
              <label htmlFor="ct">City or town</label>
              <input className="input" id="ct" required value={f.city} onChange={set("city")} />
            </div>
            <div className="field">
              <label htmlFor="fr">Facility registration number</label>
              <input className="input mono" id="fr" required value={f.facilityRegistrationNo} onChange={set("facilityRegistrationNo")} />
              <span className="hint">As issued by the State Ministry of Health</span>
            </div>
          </div>
          <fieldset style={{ border: 0, padding: 0, margin: 0 }} className="stack-sm">
            <legend className="label" style={{ padding: 0, marginBottom: 6 }}>
              Laboratory departments your hospital has
            </legend>
            <div className="grid2 keep2">
              {LABS.map((l) => (
                <label className="check" key={l}>
                  <input type="checkbox" checked={labs.includes(l)} onChange={(e) => setLabs(e.target.checked ? [...labs, l] : labs.filter((x) => x !== l))} />
                  <span>{l}</span>
                </label>
              ))}
            </div>
            <div className="field" style={{ marginTop: 8 }}>
              <label htmlFor="od">
                Other laboratory departments <span className="small muted">(optional, separate with commas)</span>
              </label>
              <input className="input" id="od" placeholder="For example, Immunology" value={f.other} onChange={set("other")} />
            </div>
            <span className="hint">Tick or type only what your hospital runs. After approval you add your clinical departments and wards, and can change this list, from the hospital profile.</span>
          </fieldset>
          <hr className="divider" />
          <div className="grid2">
            <div className="field">
              <label htmlFor="an">Administrator's name</label>
              <input className="input" id="an" required value={f.adminName} onChange={set("adminName")} />
            </div>
            <div className="field">
              <label htmlFor="ae">Administrator's email</label>
              <input className="input" id="ae" type="email" required value={f.adminEmail} onChange={set("adminEmail")} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="ap">Administrator's password</label>
            <PasswordInput id="ap" required minLength={8} value={f.adminPassword} onChange={set("adminPassword")} autoComplete="new-password" />
            <span className="hint">The administrator signs in with this once the hospital is approved.</span>
          </div>
          <div className="grid2">
            <div className="field">
              <label htmlFor="aw">Administrator's wallet passphrase</label>
              <PasswordInput id="aw" required minLength={MIN_PASSPHRASE} value={f.walletPassphrase} onChange={set("walletPassphrase")} autoComplete="new-password" />
              <PassphraseMeter value={f.walletPassphrase} about={about} />
            </div>
            <div className="field">
              <label htmlFor="aw2">Type it again</label>
              <PasswordInput id="aw2" required value={f.walletPassphraseAgain} onChange={set("walletPassphraseAgain")} autoComplete="new-password" />
            </div>
          </div>
          <span className="hint" style={{ marginTop: -8 }}>
            PRMS makes the administrator's wallet in this browser and seals it with this passphrase, which must be rated Strong and differ from the password. The wallet signs every staff verification for the hospital.
          </span>
          <button className="btn btn-primary btn-block" disabled={busy}>
            {busy ? "Submitting…" : "Submit application"}
          </button>
        </form>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        Already on the network?{" "}
        <Link className="link" to="/">
          Sign in
        </Link>
      </p>
    </AuthLayout>
  );
}
