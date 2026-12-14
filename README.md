# PRMS: Patient Records Management System

A decentralised, unified electronic health record for a network of hospitals. Patients control who reads their
record through a smart contract on Ethereum, doctors see one timeline across every hospital, and a
contraindication engine blocks unsafe prescriptions using history recorded anywhere on the network.

Final-year project, Department of Computer Science, University of Ibadan.

**Smart contract (Ethereum Sepolia):** [`0x8b041dacf83b85dea2b4eddb365087682bf72929`](https://sepolia.etherscan.io/address/0x8b041dacf83b85dea2b4eddb365087682bf72929)
<!-- After deploying to Vercel, add a line here:  **Live app:** https://your-project.vercel.app -->

## Features

- **Patient consent (FR1).** Patients approve, decline and revoke doctors' access by signing with their own PRMS wallet. Consent lasts 24 hours.
- **Emergency override (FR2).** A verified doctor can open a record without consent for one hour. It is logged on the ledger and in the patient's audit log.
- **Contraindication engine (FR3).** 22 rules from the *Nigeria Standard Treatment Guidelines*, 3rd ed. (2022), check every prescription against history from all hospitals. Each rule quotes its source page, and [docs/rule-traceability.md](docs/rule-traceability.md) shows how the rules were drawn from the guideline and how much of it they cover.
- **Immutable addendum (FR4).** Records are never edited or deleted. A dispute adds a linked correction and the original stays, marked disputed.
- **Laboratory workflow (FR5, FR6, FR11).** Orders issue single-use, time-limited tokens to a department, at any hospital that accepts them. Technicians see only the requisition, and upload the findings with up to four images (a printout, scan or film), encrypted for the ordering doctor and covered by the result's anchored hash.
- **Nursing (FR7)** and **unified timeline (FR8).** Ward lists and vital signs; one chronological record across hospitals, which the patient can print or save as a PDF, whole or one hospital at a time.
- **Network administration (FR9, FR10, FR12, FR13).** The registrar admits hospitals, administrators verify staff and define departments, clinicians choose their working hospital.
- **Built-in wallet.** No browser extension or wallet app. The key is made in the browser and sealed with a wallet passphrase that only its owner knows, plus a one-time recovery code; the server stores the sealed copy, cannot open it, and pays the small test-network fees. Passphrases must be rated Strong by the zxcvbn estimator, and a Content-Security-Policy stops injected scripts from running in the page.
- **Accounts.** Anyone can register, but only as a patient. Staff accounts are created by their hospital's administrator with a temporary password, which the practitioner must replace at the first sign-in before anything else works. Every password field has a button that shows or hides the password.

Six roles: patient, doctor, nurse, laboratory technician, hospital administrator and platform registrar.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["Web app (PWA)"]
    W["Built-in wallet<br/>key sealed with the owner's passphrase"]
  end
  UI -->|"server functions"| API["TanStack Start on Nitro<br/>business rules, Better Auth"]
  API -->|"Drizzle ORM"| DB[("PostgreSQL (Neon)")]
  API -->|"checks access, anchors hashes"| SC[["PRMSRegistry contract<br/>Ethereum Sepolia"]]
  UI --> W
  W -->|"consent, override, verification, hospital approval"| SC
```

- **The contract decides access.** The server asks `hasAccess(patient, doctor)` on the contract before serving a record.
- **The browser is never trusted.** It sends only a transaction hash; the server reads the transaction from the chain and checks its event.
- **The server cannot sign for users.** It holds only the relayer's key (for anchoring) and the users' sealed keystores, which it cannot open.
- **No clinical data on the chain**, only hashes, consent and identifiers. Records form a SHA-256 hash chain anchored on the ledger.
- **Lab results are encrypted** with AES-256-GCM under a key derived for the ordering physician. Roles are enforced on the server.

## Technology

| Layer | Technology |
|---|---|
| Web app | React 19, TanStack Start and Router, Tailwind CSS 4 (installable PWA) |
| Server and auth | TanStack Start server functions on Nitro, Better Auth |
| Database | PostgreSQL (Neon) through Drizzle ORM; embedded PGlite for local use |
| Blockchain | Solidity 0.8.24 contract, viem, built-in wallet (Web Crypto: PBKDF2 and AES-GCM); Hardhat for the local chain |
| Tests and hosting | Vitest; Vercel |

## Getting started

You need **Node.js 24** and **pnpm 10**. No wallet extension is needed. Local mode runs its own blockchain and
database, so no online accounts are needed.

```bash
pnpm install
cp .env.example .env    # Windows: copy .env.example .env
pnpm chain              # terminal 1: local blockchain, leave it running
pnpm bootstrap          # terminal 2: deploy the contract, create the tables, load the seed data
pnpm dev                # http://localhost:3000
```

Every seeded account uses the password **`Prms@Demo2026`**. All people and hospitals in the seed data are invented.

| Account | Role |
|---|---|
| `emeka@prms.test`, `adaeze@prms.test`, `musa@prms.test` | Patients |
| `dr_bello@prms.test`, `dr_okafor@prms.test` | Doctors |
| `nurse_ojo@prms.test` | Nurse |
| `lab_haem@prms.test` | Laboratory technician |
| `admin_a@prms.test` | Hospital administrator |
| `registrar@prms.test` | Platform registrar |

When PRMS asks for the wallet passphrase, every seeded account's is **`prms-demo-wallet`** (recovery code
`PRMS-2026-0000-0000-0000`). These are published so anyone can try the demonstration; a wallet made in the app is
sealed with a passphrase only its owner knows.

## Testing

```bash
pnpm test               # 123 automated tests: FR1–FR13, accounts, the built-in wallet and its protections, the lab-token threat model and every contraindication rule, on a fresh local chain and database
```

The 66-case manual test plan is in [seed/TEST_SCENARIOS.md](seed/TEST_SCENARIOS.md).

Two scripts check in a real browser (Chrome or Edge) what the suite cannot: `scripts/wallet-browser-check.mjs` drives
the built-in wallet's screens through TC-WAL-01, TC-WAL-02 and TC-WAL-04 to TC-WAL-07, and
`scripts/csp-browser-check.mjs` checks the Content-Security-Policy. The wallet check changes accounts and wallets, so
it runs only on a local copy; the steps are at the top of the file.

## Project structure

```
contracts/     PRMSRegistry.sol smart contract
src/routes/    Pages for the six roles
src/server/    Business rules and server functions
src/lib/       Contraindication engine, wallet, auth
src/db/        Database schema
seed/          Seed data and test plan
scripts/       Deploy, seed and demonstration scripts
```

## More

- [docs/GUIDE.md](docs/GUIDE.md): the built-in wallet, the ten-minute demonstration, deployment to Sepolia, Neon and
  Vercel, all commands, and troubleshooting.
- [docs/threat-model.md](docs/threat-model.md): STRIDE analysis of the delegated laboratory tokens, relayer key
  compromise and wallet loss, each threat tied to the test that exercises it.
- [docs/rule-traceability.md](docs/rule-traceability.md): the rule-to-guideline traceability matrix, the translation
  method, the coverage of the guideline and the limits of the rule base. The audit of every guideline statement is in
  [docs/guideline-audit.csv](docs/guideline-audit.csv), and [scripts/guideline-audit/](scripts/guideline-audit/)
  rebuilds it from the guideline PDF.

## Credits

The photograph on the sign-in page, *Doctor examines patient with stethoscope* (2005), was released into the public
domain by the US National Cancer Institute ([Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Doctor_examines_patient_with_stethoscope.jpg)).
The interface uses the Poppins and IBM Plex typefaces, both under the SIL Open Font License.
