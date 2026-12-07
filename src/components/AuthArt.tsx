import type { ReactNode } from "react";
import { Icon } from "./ui";

// The photograph behind the green panel (public/auth-bg.jpg). Its licence, CC BY-SA 4.0, requires this credit
// wherever the photograph is shown, so the credit is not hidden on narrow screens.
const PHOTO = {
  what: "University College Hospital, Ibadan",
  by: "Eukoha",
  page: "https://commons.wikimedia.org/wiki/File:University_College_Hospital,_Ibadan.jpg",
  licence: "CC BY-SA 4.0",
  licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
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
              </a>{" "}
              by {PHOTO.by},{" "}
              <a href={PHOTO.licenceUrl} target="_blank" rel="noreferrer">
                {PHOTO.licence}
              </a>
              , via Wikimedia Commons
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
