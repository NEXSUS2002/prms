import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { AuthLayout } from "~/components/AuthArt";
import { PassphraseMeter } from "~/components/PassphraseMeter";
import { useMe, useSession } from "~/components/session";
import { Badge, Banner, ErrorBanner, Icon, PasswordInput } from "~/components/ui";
import { authClient } from "~/lib/auth-client";
import { call, messageOf } from "~/lib/call";
import { shortHash } from "~/lib/format";
import { MIN_PASSPHRASE } from "~/lib/keystore";
import { passphraseStrength } from "~/lib/passphraseStrength";
import { changeWalletPassphrase, keepNewWalletOpen, lockWallet, makeWallet, unlockWallet, useWallet } from "~/lib/wallet";
import { createWallet } from "~/server/api.functions";

export const Route = createFileRoute("/wallet")({
  beforeLoad: ({ context }) => {
    const me = context.session.me;
    if (!me) throw redirect({ href: "/" });
    if (me.user.role === "patient" && !me.patientId) throw redirect({ href: "/register" });
  },
  component: WalletPage,
});

/** Runs one step of the page, with its busy state and error message. */
function useStep() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

/** A new passphrase, typed twice, with its strength shown as it is typed. */
function NewPassphrase({ value, onChange, again, onAgain, about, label = "Wallet passphrase" }: { value: string; onChange: (v: string) => void; again: string; onAgain: (v: string) => void; about: string[]; label?: string }) {
  return (
    <>
      <div className="field">
        <label htmlFor="np">{label}</label>
        <PasswordInput id="np" required minLength={MIN_PASSPHRASE} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="new-password" />
        <PassphraseMeter value={value} about={about} />
        <span className="hint">
          It must be rated Strong: a few unrelated words work well, such as a short sentence nobody would expect from you. Use a different one from your PRMS sign-in password: the server sees that password, and must never be able to open your wallet.
        </span>
      </div>
      <div className="field">
        <label htmlFor="np2">Type it again</label>
        <PasswordInput id="np2" required value={again} onChange={(e) => onAgain(e.target.value)} autoComplete="new-password" />
      </div>
    </>
  );
}

/** Why a new passphrase is refused (too easy to guess, or typed differently twice), or null. */
const checkNew = async (p: string, again: string, about: string[]) => (await passphraseStrength(p, about)).problem ?? (p !== again ? "The two passphrases are not the same." : null);

function WalletPage() {
  const me = useMe();
  const { chain } = useSession();
  const router = useRouter();
  const wallet = useWallet();
  const bound = me.user.wallet;
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);

  const signOut = async () => {
    lockWallet();
    await authClient.signOut();
    await router.invalidate();
    await router.navigate({ to: "/" });
  };

  return (
    <AuthLayout
      headline="Your wallet is your signature."
      points={[
        { title: "Made and opened on your device", text: "Your key is sealed with your wallet passphrase before it leaves this browser. PRMS stores only the sealed copy." },
        { title: "You sign, not the server", text: "Consent, emergency access and staff verification are signed by you, and the ledger checks the signature." },
        { title: `Network: ${chain.chainName}`, text: "PRMS pays the small transaction fees on this test network for you." },
      ]}
    >
      <div>
        <div className="eyebrow">Wallet</div>
        <h1 className="h1" style={{ marginTop: 8 }}>
          {recoveryCode ? "Write down your recovery code" : me.user.walletReady ? "Your wallet" : bound ? "Bring in your wallet's key" : "Create your wallet"}
        </h1>
        <p className="lede">Signed in as {me.user.name}.</p>
      </div>

      {recoveryCode ? (
        <RecoveryCode code={recoveryCode} onDone={() => router.navigate({ to: "/" })} />
      ) : me.user.walletReady ? (
        <ReadyWallet open={wallet.open === bound} />
      ) : (
        <SetUpWallet existing={bound} onCreated={setRecoveryCode} />
      )}

      <p className="small muted" style={{ margin: 0 }}>
        Not you?{" "}
        <button type="button" className="link" style={{ background: "none", border: 0, padding: 0, cursor: "pointer", font: "inherit" }} onClick={signOut}>
          Sign out
        </button>
      </p>
    </AuthLayout>
  );
}

/** Makes a new wallet, or seals the key of the wallet already bound to the account (a seeded or earlier account). */
function SetUpWallet({ existing, onCreated }: { existing: string | null; onCreated: (code: string) => void }) {
  const me = useMe();
  const router = useRouter();
  const step = useStep();
  const [importing, setImporting] = useState(Boolean(existing));
  const [privateKey, setPrivateKey] = useState("");
  const [p, setP] = useState("");
  const [again, setAgain] = useState("");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    step.run(async () => {
      const problem = await checkNew(p, again, [me.user.name, me.user.email]);
      if (problem) throw new Error(problem);
      const w = await makeWallet(p, me.bindingMessage, importing ? privateKey : undefined);
      if (existing && w.address !== existing) throw new Error(`That key belongs to ${shortHash(w.address)}, not to ${shortHash(existing)}, the wallet bound to this account.`);
      await call(createWallet({ data: { address: w.address, signature: w.signature, keystore: w.keystore } }));
      keepNewWalletOpen(w);
      onCreated(w.recoveryCode);
      await router.invalidate();
    });
  };

  return (
    <form className="card stack" onSubmit={submit}>
      <ErrorBanner message={step.error} />
      {existing ? (
        <Banner tone="warn">
          This account is bound to the wallet <span className="mono">{shortHash(existing)}</span>, but its key is not stored in PRMS yet. Paste the key once and choose a passphrase. The key is sealed in this browser and never sent as it is.
        </Banner>
      ) : (
        <p className="small" style={{ margin: 0 }}>
          PRMS makes a new wallet in this browser and seals it with a passphrase you choose. You will use the passphrase whenever you sign: to give or withdraw consent, to verify staff, or for emergency access.
        </p>
      )}
      {importing ? (
        <div className="field">
          <label htmlFor="pk">Private key</label>
          <PasswordInput id="pk" required className="mono" value={privateKey} onChange={(e) => setPrivateKey(e.target.value)} autoComplete="off" placeholder="0x…" />
          <span className="hint">For the demonstration accounts, this is the account's privateKey in wallets.local.json.</span>
        </div>
      ) : null}
      <NewPassphrase value={p} onChange={setP} again={again} onAgain={setAgain} about={[me.user.name, me.user.email]} />
      <button className="btn btn-primary btn-block" disabled={step.busy}>
        <Icon name="key" /> {step.busy ? "Sealing your wallet…" : importing ? "Seal and store the key" : "Create my wallet"}
      </button>
      {!existing ? (
        <button type="button" className="link small" style={{ background: "none", border: 0, padding: 0, cursor: "pointer", textAlign: "left" }} onClick={() => setImporting(!importing)}>
          {importing ? "Make a new wallet instead" : "I already have a wallet key"}
        </button>
      ) : null}
    </form>
  );
}

/** Shown once, straight after the wallet is made. */
function RecoveryCode({ code, onDone }: { code: string; onDone: () => void }) {
  const [kept, setKept] = useState(false);
  return (
    <div className="card stack">
      <Banner tone="ok">
        <b>Your wallet is ready.</b> If you forget your wallet passphrase, this recovery code is the only way to set a new one. PRMS cannot show it again.
      </Banner>
      <div className="mono" style={{ fontSize: 22, letterSpacing: 2, textAlign: "center", padding: "12px 0" }}>
        {code}
      </div>
      <button type="button" className="btn btn-secondary" onClick={() => navigator.clipboard?.writeText(code)}>
        Copy the code
      </button>
      <label className="check">
        <input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />
        <span>I have written the code down and kept it somewhere safe, away from this device.</span>
      </label>
      <button className="btn btn-primary btn-block" disabled={!kept} onClick={onDone}>
        <Icon name="check" /> Continue
      </button>
    </div>
  );
}

/** The wallet once it is set up: open or lock it, or set a new passphrase. */
function ReadyWallet({ open }: { open: boolean }) {
  const me = useMe();
  const router = useRouter();
  const step = useStep();
  const [mode, setMode] = useState<"none" | "change" | "recover">("none");
  const [secret, setSecret] = useState("");
  const [p, setP] = useState("");
  const [again, setAgain] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const signs = !["nurse", "lab_technician"].includes(me.user.role);

  const unlock = (e: React.FormEvent) => {
    e.preventDefault();
    step.run(async () => {
      await unlockWallet(secret);
      setSecret("");
    });
  };
  const change = (e: React.FormEvent) => {
    e.preventDefault();
    step.run(async () => {
      const problem = await checkNew(p, again, [me.user.name, me.user.email]);
      if (problem) throw new Error(problem);
      await changeWalletPassphrase(me.user.email, secret, mode === "recover" ? "recovery" : "passphrase", p);
      setDone("Your new wallet passphrase is set. Your recovery code has not changed.");
      setMode("none");
      setSecret("");
      setP("");
      setAgain("");
    });
  };

  return (
    <>
      <div className="card stack">
        <div className="row between">
          <div>
            <div className="h3">PRMS wallet</div>
            <div className="small muted mono">{me.user.wallet}</div>
          </div>
          {open ? <Badge tone="active">Open</Badge> : <Badge tone="muted">Locked</Badge>}
        </div>
        {!signs ? <p className="small muted" style={{ margin: 0 }}>In your role you never sign: the PRMS server records your entries on the ledger. The wallet is your identity on the ledger, which your hospital verifies.</p> : null}
        <ErrorBanner message={step.error} />
        {done ? <Banner tone="ok">{done}</Banner> : null}
        {mode === "none" ? (
          open ? (
            <button className="btn btn-secondary" onClick={lockWallet}>
              Lock now
            </button>
          ) : (
            <form className="stack" onSubmit={unlock}>
              <div className="field">
                <label htmlFor="up">Wallet passphrase</label>
                <PasswordInput id="up" required value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
              </div>
              <button className="btn btn-secondary" disabled={step.busy}>
                {step.busy ? "Opening…" : "Open wallet"}
              </button>
            </form>
          )
        ) : (
          <form className="stack" onSubmit={change}>
            <div className="field">
              <label htmlFor="cur">{mode === "recover" ? "Recovery code" : "Current wallet passphrase"}</label>
              <PasswordInput id="cur" required className={mode === "recover" ? "mono" : undefined} value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
            </div>
            <NewPassphrase label="New wallet passphrase" value={p} onChange={setP} again={again} onAgain={setAgain} about={[me.user.name, me.user.email]} />
            <div className="row grow-sm">
              <button className="btn btn-primary" disabled={step.busy}>
                {step.busy ? "Sealing…" : "Set the new passphrase"}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setMode("none")}>
                Cancel
              </button>
            </div>
          </form>
        )}
        {mode === "none" ? (
          <div className="row" style={{ gap: 16 }}>
            <button type="button" className="link small" style={{ background: "none", border: 0, padding: 0, cursor: "pointer" }} onClick={() => (setMode("change"), setDone(null))}>
              Change passphrase
            </button>
            <button type="button" className="link small" style={{ background: "none", border: 0, padding: 0, cursor: "pointer" }} onClick={() => (setMode("recover"), setDone(null))}>
              Forgot it? Use the recovery code
            </button>
          </div>
        ) : null}
      </div>
      <button className="btn btn-primary btn-block" onClick={() => router.navigate({ to: "/" })}>
        <Icon name="check" /> Continue
      </button>
    </>
  );
}
