import { useEffect, useState } from "react";
import { passphraseStrength, REQUIRED_SCORE, type Strength } from "~/lib/passphraseStrength";

const COLOURS = ["var(--color-danger)", "var(--color-danger)", "var(--color-warning)", "var(--color-warning)", "var(--color-primary)"];

/** Rates a new wallet passphrase as it is typed (src/lib/passphraseStrength.ts). `about`: the user's name, email and so on. */
export function PassphraseMeter({ value, about }: { value: string; about: string[] }) {
  const [strength, setStrength] = useState<Strength | null>(null);
  const aboutKey = about.join("\n");
  useEffect(() => {
    if (!value) {
      setStrength(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      passphraseStrength(value, aboutKey.split("\n")).then(
        (s) => live && setStrength(s),
        () => undefined,
      );
    }, 150);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [value, aboutKey]);
  if (!strength) return null;
  return (
    <div style={{ display: "grid", gap: 4 }} aria-live="polite">
      <div style={{ display: "flex", gap: 4 }} aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} style={{ flex: 1, height: 4, borderRadius: 2, background: i <= strength.score ? COLOURS[strength.score] : "var(--color-border)" }} />
        ))}
      </div>
      <span className="hint">
        Strength: <b>{strength.label}</b>
        {strength.score < REQUIRED_SCORE ? " (it must be Strong)" : ""}
      </span>
    </div>
  );
}
