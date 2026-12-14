import { type InputHTMLAttributes, type ReactNode, useCallback, useState } from "react";
import { messageOf } from "~/lib/call";
import { shortHash } from "~/lib/format";
import { cancelUnlock, submitPassphrase, useWallet } from "~/lib/wallet";
import { useSession } from "./session";

const PATHS: Record<string, string> = {
  plus: "M12 5v14M5 12h14",
  home: "M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3",
  flask: "M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3",
  timeline: "M12 3v18M12 7h7M12 12h5M12 17h7M5 7h.01M5 12h.01M5 17h.01",
  key: "M15 7a4 4 0 1 1-3.9 5H7v3H4v-3H2v-2h9.1A4 4 0 0 1 15 7z",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  users: "M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.5a6.5 6.5 0 0 1 3.5 5.5",
  hospital: "M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M3 21h18M8 8h3M8 12h3M8 16h3",
  bed: "M3 18V7M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5M7 11.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  check: "M5 12l5 5 9-10",
  warn: "M12 3l10 18H2zM12 10v5M12 18h.01",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  print: "M7 9V3h10v6M7 18H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M7 14h10v7H7z",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  "eye-off": "M3 3l18 18M10.6 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1M6.6 6.6C3.9 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2",
};

export function Icon({ name }: { name: keyof typeof PATHS | string }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name] ?? PATHS.plus} />
    </svg>
  );
}

/**
 * A password field with an eye button that shows or hides what was typed. It takes the same props as an <input>,
 * so it works both in forms read with FormData (sign-in) and in controlled forms (sign-up).
 */
export function PasswordInput({ className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [shown, setShown] = useState(false);
  const label = shown ? "Hide password" : "Show password";
  return (
    <div className="pw">
      <input {...props} className={className ? `input ${className}` : "input"} type={shown ? "text" : "password"} />
      <button type="button" className="pw-toggle" onClick={() => setShown((s) => !s)} aria-label={label} aria-pressed={shown} title={label}>
        <Icon name={shown ? "eye-off" : "eye"} />
      </button>
    </div>
  );
}

export function Badge({ tone = "muted", children }: { tone?: "active" | "pending" | "danger" | "chain" | "muted"; children: ReactNode }) {
  return <span className={`badge b-${tone}`}>{children}</span>;
}

export function Banner({ tone, children, icon }: { tone: "ok" | "warn" | "danger" | "chain"; children: ReactNode; icon?: string }) {
  return (
    <div className={`banner banner-${tone}`} role={tone === "danger" ? "alert" : "status"}>
      <Icon name={icon ?? (tone === "ok" ? "check" : tone === "chain" ? "clock" : "warn")} />
      <div>{children}</div>
    </div>
  );
}

/** A transaction hash. On Sepolia it links to Etherscan. */
export function Hash({ value, label }: { value: string | null | undefined; label?: string }) {
  const { chain } = useSession();
  if (!value) return null;
  const text = `${label ? label + " " : ""}${shortHash(value)}`;
  if (chain.explorer && value.length === 66) {
    return (
      <a className="hash" href={`${chain.explorer}/tx/${value}`} target="_blank" rel="noreferrer" title={value}>
        {text}
      </a>
    );
  }
  return (
    <span className="hash" title={value}>
      {text}
    </span>
  );
}

export function Modal({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="scrim">
      <div className="modal" role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </div>
    </div>
  );
}

export type TxStage = "idle" | "wallet" | "ledger";

/**
 * Runs an action that needs a wallet signature: `sign` signs with the user's wallet and returns the transaction hash,
 * `confirm` tells the server, which checks the transaction on the ledger before changing anything.
 */
export function useTx() {
  const [stage, setStage] = useState<TxStage>("idle");
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(sign: () => Promise<string>, confirm: (txHash: string) => Promise<T>): Promise<T | undefined> => {
    setError(null);
    try {
      setStage("wallet");
      const txHash = await sign();
      setStage("ledger");
      return await confirm(txHash);
    } catch (e) {
      setError(messageOf(e));
      return undefined;
    } finally {
      setStage("idle");
    }
  }, []);
  return { stage, busy: stage !== "idle", error, setError, run };
}

export function TxModal({ stage, title }: { stage: TxStage; title: string }) {
  const wallet = useWallet();
  // While the wallet asks for its passphrase, its own dialog is shown instead.
  if (stage === "idle" || wallet.request) return null;
  return (
    <Modal label={title}>
      <div className="row">
        <span className="spinner" />
        <h2 className="h2">{title}</h2>
      </div>
      {stage === "wallet" ? (
        <p style={{ margin: 0 }}>Signing with your PRMS wallet and sending the transaction…</p>
      ) : (
        <p style={{ margin: 0 }}>Signed. Waiting for the transaction to be included on the ledger…</p>
      )}
    </Modal>
  );
}

/**
 * The wallet's passphrase prompt. A page that signs asks the wallet for its key; while the wallet is locked, this
 * dialog says what is about to be signed and asks for the wallet passphrase. It is rendered once, in the app shell.
 */
export function WalletDialog() {
  const wallet = useWallet();
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!wallet.request) return null;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await submitPassphrase(passphrase);
      setPassphrase("");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    setPassphrase("");
    setError(null);
    cancelUnlock();
  };
  return (
    <Modal label="Sign with your wallet">
      <form className="stack" onSubmit={submit}>
        <div className="row">
          <Icon name="key" />
          <h2 className="h2">Sign with your wallet</h2>
        </div>
        <div className="card" style={{ padding: 12 }}>
          <div className="small muted">You are about to sign</div>
          <div>{wallet.request.action}</div>
        </div>
        <ErrorBanner message={error} />
        <div className="field">
          <label htmlFor="wallet-passphrase">Wallet passphrase</label>
          <PasswordInput id="wallet-passphrase" autoFocus required value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="off" />
          <span className="hint">Your wallet stays open in this tab for 15 minutes, so you are not asked again for each signature.</span>
        </div>
        <div className="row grow-sm">
          <button className="btn btn-primary" disabled={busy || !passphrase}>
            {busy ? "Opening…" : "Sign"}
          </button>
          <button type="button" className="btn btn-secondary" onClick={close} disabled={busy}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Runs a plain server action and tracks its state. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(messageOf(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}

export function ErrorBanner({ message }: { message: string | null }) {
  return message ? <Banner tone="danger">{message}</Banner> : null;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="muted" style={{ margin: 0 }}>{children}</p>;
}
