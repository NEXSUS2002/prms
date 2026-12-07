import type { ReactNode } from "react";
import { Icon } from "./ui";

// The photograph behind the green panel (public/auth-bg.jpg): "Doctor examines patient with stethoscope", released
// into the public domain by the US National Cancer Institute (image 4523). No credit is legally required, but the
// source is named anyway, as it would be in any academic work.
const PHOTO = {
  what: "Doctor examines patient with stethoscope",
  by: "National Cancer Institute",
  page: "https://commons.wikimedia.org/wiki/File:Doctor_examines_patient_with_stethoscope.jpg",
  licence: "public domain",
};

export function AuthLayout({ headline, points, children, wide }: { headline: string; points?: Array<{ title: string; text: string }>; children: ReactNode; wide?: boolean }) {
  return (
    <div className="vp">
      <div className="auth">
        <section className="auth-art">
          <div className="brand">
            <span className="brand-mark">
              <Icon name="plus" />
            </span>
            PRMS
          </div>
          <p className="big">{headline}</p>
          <div className="stack">
            {points?.length ? (
              <ul className="auth-points extra">
                {points.map((p) => (
                  <li key={p.title}>
                    <Icon name="check" />
                    <span>
                      <b>{p.title}</b>
                      <br />
                      {p.text}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="auth-credit">
              Photo:{" "}
              <a href={PHOTO.page} target="_blank" rel="noreferrer">
                {PHOTO.what}
              </a>
              , {PHOTO.by}, {PHOTO.licence}, via Wikimedia Commons
            </p>
          </div>
        </section>
        <section className="auth-form" style={wide ? { maxWidth: 600 } : undefined}>
          {children}
        </section>
      </div>
    </div>
  );
}
