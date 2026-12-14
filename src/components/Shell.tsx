import { Link, Outlet, useRouter } from "@tanstack/react-router";
import { authClient } from "~/lib/auth-client";
import { call } from "~/lib/call";
import { roleLabel, shortHash } from "~/lib/format";
import { lockWallet, useWallet } from "~/lib/wallet";
import { setWorkingHospital } from "~/server/api.functions";
import { useMe, useSession } from "./session";
import { Icon, WalletDialog } from "./ui";

export type NavItem = { to: string; label: string; icon: string; exact?: boolean };

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark">
        <Icon name="plus" />
      </span>
      PRMS
    </div>
  );
}

/** The wallet pill: whether the user's PRMS wallet is open in this tab. Opens the wallet page when clicked. */
function WalletPill() {
  const me = useMe();
  const { chain } = useSession();
  const wallet = useWallet();
  const bound = me.user.wallet;
  // Nurses and laboratory technicians never sign anything: the PRMS server records their entries and results on the
  // ledger. Their pill only names the network.
  if (me.user.role === "nurse" || me.user.role === "lab_technician") {
    return (
      <span className="wallet" title="Your entries are recorded on the ledger by the PRMS server. You do not need to sign anything.">
        <span className="dot" />
        {chain.chainName}
        {bound ? <span className="addr">· {shortHash(bound)}</span> : null}
      </span>
    );
  }
  const open = Boolean(bound && wallet.open === bound);
  const state = !me.user.walletReady ? "setup" : open ? "open" : "locked";
  const text = { setup: "Set up wallet", open: "Wallet open", locked: "Wallet locked" }[state];
  const hint = {
    setup: "This account's wallet is not set up in PRMS yet. Click to set it up.",
    open: `Your wallet ${bound} is open in this tab. It locks itself after 15 minutes without use. Click to lock it now.`,
    locked: "Your wallet is locked. PRMS asks for your wallet passphrase when you next sign.",
  }[state];
  return (
    <Link
      className="wallet"
      style={{ textDecoration: "none" }}
      to="/wallet"
      title={hint}
      onClick={(e) => {
        if (state !== "open") return;
        e.preventDefault();
        lockWallet();
      }}
    >
      <span className={`dot ${state === "open" ? "" : state === "setup" ? "danger" : "warn"}`} />
      {text}
      {bound ? <span className="addr">· {shortHash(bound)}</span> : null}
    </Link>
  );
}

function HospitalSwitcher() {
  const me = useMe();
  const router = useRouter();
  if (me.affiliations.length < 2) return null;
  return (
    <label className="switcher">
      Working at
      <select
        className="select"
        value={me.hospitalId ?? ""}
        onChange={async (e) => {
          await call(setWorkingHospital({ data: { hospitalId: e.target.value } }));
          await router.invalidate();
        }}
      >
        {me.affiliations.map((a) => (
          <option key={a.hospitalId} value={a.hospitalId}>
            {a.hospitalName}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Shell({ nav }: { nav: NavItem[] }) {
  const me = useMe();
  const router = useRouter();
  const verified = me.working ? me.working.status === "ACTIVE" : true;
  const hospitalSuspended = me.working?.hospitalStatus === "SUSPENDED";
  const where = me.working?.hospitalName ?? (me.user.role === "registrar" ? "Network registry" : "My health record");
  const signOut = async () => {
    lockWallet();
    await authClient.signOut();
    await router.invalidate();
    await router.navigate({ to: "/" });
  };
  return (
    <div className="vp">
      <div className="app">
        <aside className="side">
          <Brand />
          <nav className="nav" aria-label={roleLabel[me.user.role]}>
            {nav.map((n) => (
              <Link key={n.to} to={n.to} activeOptions={{ exact: n.exact ?? false }} activeProps={{ "aria-current": "page" }}>
                <Icon name={n.icon} />
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="side-foot">
            <span className="role">
              {roleLabel[me.user.role]}
              {me.working && me.user.role !== "hospital_admin" ? (verified ? " · Verified" : " · Not verified") : ""}
            </span>
            <b>{me.user.name}</b>
            <span>{where}</span>
            <Link to="/password" style={{ marginTop: 10 }}>
              Change password
            </Link>
            <button type="button" onClick={signOut}>
              Sign out
            </button>
          </div>
        </aside>
        <div className="main">
          <header className="top">
            <Brand />
            <div className="crumb">
              {where}
              {me.working?.departmentName ? ` / ${me.working.departmentName}` : ""}
            </div>
            <div className="row">
              <HospitalSwitcher />
              <WalletPill />
              <Link className="btn btn-ghost hide-lg" to="/password" style={{ minHeight: 32, padding: "0 10px" }}>
                Password
              </Link>
              <button type="button" className="btn btn-ghost hide-lg" onClick={signOut} style={{ minHeight: 32, padding: "0 10px" }}>
                Sign out
              </button>
            </div>
          </header>
          <main className="content">
            {hospitalSuspended ? (
              <div className="banner banner-danger" role="status">
                <Icon name="warn" />
                <div>
                  <b>{me.working!.hospitalName} is suspended on the network.</b> The registrar has suspended this hospital, so its staff cannot work with patient records until it is reinstated.
                </div>
              </div>
            ) : me.working && !verified && me.user.role !== "hospital_admin" ? (
              <div className="banner banner-warn" role="status">
                <Icon name="warn" />
                <div>
                  <b>Your account is {me.working.status === "SUSPENDED" ? "suspended" : "not yet verified"}.</b> Your hospital's administrator must verify your licence on the ledger before you can work with patient records.
                </div>
              </div>
            ) : null}
            <Outlet />
            <WalletDialog />
          </main>
        </div>
      </div>
    </div>
  );
}
