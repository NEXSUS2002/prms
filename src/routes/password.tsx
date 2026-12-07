import { createFileRoute, Link, redirect, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { AuthLayout } from "~/components/AuthArt";
import { useMe } from "~/components/session";
import { Banner, ErrorBanner, PasswordInput } from "~/components/ui";
import { authClient } from "~/lib/auth-client";
import { call, messageOf } from "~/lib/call";
import { changeMyPassword } from "~/server/api.functions";

// Two ways in: a practitioner whose password an administrator chose is sent here before anything else (landingFor),
// and any signed-in user can come here from the side menu to change a password.
export const Route = createFileRoute("/password")({
  beforeLoad: ({ context }) => {
    if (!context.session.me) throw redirect({ href: "/" });
  },
  component: PasswordPage,
});

function PasswordPage() {
  const me = useMe();
  const router = useRouter();
  // Fixed when the page opens: after a successful change the session reloads with the flag cleared, and the page
  // should not switch to its "change your password" wording in the moment before it moves on.
  const [forced] = useState(me.user.mustChangePassword);
  const [f, setF] = useState({ current: "", next: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setDone(false);
    if (f.next !== f.confirm) {
      setError("The two new passwords are not the same.");
      return;
    }
    setBusy(true);
    try {
      await call(changeMyPassword({ data: { currentPassword: f.current, newPassword: f.next } }));
      await router.invalidate();
      if (forced) {
        // The account is now the practitioner's own: carry on to the wallet step or the home page of the role.
        await router.navigate({ to: "/" });
        return;
      }
      setF({ current: "", next: "", confirm: "" });
      setDone(true);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    await authClient.signOut();
    await router.invalidate();
    await router.navigate({ to: "/" });
  };

  return (
    <AuthLayout
      headline={forced ? "Make this account your own." : "Keep your account safe."}
      points={[
        { title: "At least 8 characters", text: "A short sentence you can remember is stronger than one complicated word." },
        { title: "Other devices are signed out", text: "Anyone signed in to this account elsewhere has to sign in again with the new password." },
        { title: "Keep it to yourself", text: "No administrator or PRMS staff member will ever ask you for it." },
      ]}
    >
      <div>
        <div className="eyebrow">{forced ? "First sign-in" : "Your account"}</div>
        <h1 className="h1" style={{ marginTop: 8 }}>
          {forced ? "Choose your own password" : "Change your password"}
        </h1>
        <p className="lede">
          {forced
            ? `Welcome, ${me.user.name}. Your hospital's administrator set a temporary password for you. Replace it before you continue, so that only you can sign in as you.`
            : `Signed in as ${me.user.email}.`}
        </p>
      </div>
      <form className="stack" onSubmit={submit}>
        <ErrorBanner message={error} />
        {done ? <Banner tone="ok">Your password has been changed. Other devices have been signed out.</Banner> : null}
        {/* Lets a password manager store the new password under the right account. */}
        <input type="email" name="username" autoComplete="username" value={me.user.email} readOnly hidden />
        <div className="field">
          <label htmlFor="current">{forced ? "Temporary password" : "Current password"}</label>
          <PasswordInput id="current" required value={f.current} onChange={set("current")} autoComplete="current-password" />
        </div>
        <div className="field">
          <label htmlFor="next">New password</label>
          <PasswordInput id="next" required minLength={8} value={f.next} onChange={set("next")} autoComplete="new-password" />
          <span className="hint">At least 8 characters, different from the {forced ? "temporary" : "current"} one</span>
        </div>
        <div className="field">
          <label htmlFor="confirm">New password again</label>
          <PasswordInput id="confirm" required minLength={8} value={f.confirm} onChange={set("confirm")} autoComplete="new-password" />
        </div>
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? "Saving…" : forced ? "Save and continue" : "Change password"}
        </button>
      </form>
      <p className="small muted" style={{ margin: 0 }}>
        {forced ? (
          <>
            Not you?{" "}
            <button type="button" className="link" onClick={signOut} style={{ background: "none", border: 0, padding: 0, cursor: "pointer", font: "inherit" }}>
              Sign out
            </button>
          </>
        ) : (
          <Link className="link" to="/">
            Back to PRMS
          </Link>
        )}
      </p>
    </AuthLayout>
  );
}
