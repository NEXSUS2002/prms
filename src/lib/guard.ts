import { redirect } from "@tanstack/react-router";
import type { Session } from "~/components/session";
import { homeFor } from "./format";

/**
 * Where a signed-in user should be: a new password if an administrator chose the current one, then the wallet step,
 * then the interface of their role.
 */
export function landingFor(session: Session): string | null {
  const me = session.me;
  if (!me) return null;
  if (me.user.mustChangePassword) return "/password";
  if (me.user.role === "patient" && !me.patientId) return "/register";
  // Everyone needs a wallet address (it is their identity on the ledger). Those who sign transactions also need its
  // sealed key stored, so the wallet can be opened in PRMS. Nurses and laboratory technicians never sign.
  const signs = me.user.role !== "nurse" && me.user.role !== "lab_technician";
  if (!me.user.wallet || (signs && !me.user.walletReady)) return "/wallet";
  return homeFor[me.user.role] ?? "/";
}

/** Used by each role's layout route. The same rule is enforced again on the server for every call. */
export function requireRole(session: Session, role: string) {
  const me = session.me;
  if (!me) throw redirect({ href: "/" });
  const landing = landingFor(session)!;
  if (me.user.role !== role || landing !== homeFor[role]) throw redirect({ href: landing });
}
