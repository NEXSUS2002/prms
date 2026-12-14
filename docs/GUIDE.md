# PRMS operator guide

Detailed instructions that the [README](../README.md) leaves out: the built-in wallet, the demonstration,
deployment, every command and troubleshooting.

## The built-in wallet

PRMS has its own wallet, so nothing needs to be installed and it works the same in any browser, on a computer or a
phone. Reading pages needs no wallet. Signing is needed only by patients (approve, revoke), doctors (emergency
override), hospital administrators (verify, suspend staff) and the registrar (admit, suspend hospitals). Nurses' and
technicians' work is recorded on the ledger by the server's relayer account.

**Seeded accounts** already have a wallet. When an action needs a signature, PRMS asks for the wallet passphrase and
says what is being signed. For every seeded account it is **`prms-demo-wallet`** (recovery code
`PRMS-2026-0000-0000-0000`). The pill at the top of the page shows **Wallet open** or **Wallet locked**. An open
wallet locks after 15 minutes without use, on sign-out, and when the page is reloaded; click the pill to lock it at once.

**New accounts** make their wallet on the Wallet page, where PRMS takes them after sign-up (patients) or after the
first password change (staff). They choose a wallet passphrase that the strength meter rates **Strong** (a few
unrelated words work well), different from the sign-in password, and write down the recovery code, which is shown
once. A new practitioner is verified by the
administrator after making the wallet. A hospital applicant makes the administrator's wallet in the application form.

**A forgotten passphrase** is replaced on the Wallet page: **Forgot it? Use the recovery code**. If the recovery
code is lost too, the wallet cannot be opened again; see [threat-model.md](threat-model.md), section 5, for what
happens then.

**Transaction fees.** Each signature costs a little test ETH. When a signing wallet runs low, PRMS sends it some from
the relayer account: at most once every 10 minutes per wallet and to at most 30 wallets a day, and never below the
reserve the relayer keeps for its own work.

What the server stores is the key sealed with the passphrase (PBKDF2-SHA256, 600,000 rounds, then AES-256-GCM) and a
second copy sealed with the recovery code. It never receives the passphrase, the recovery code or the key.

**Security headers.** In production every page is sent with a Content-Security-Policy, so a script injected into
a page cannot run or send anything away. `scripts/csp-browser-check.mjs` checks this in Chrome or Edge, and
`scripts/wallet-browser-check.mjs` drives the wallet's screens through their test cases on a local copy.

The local chain forgets everything when stopped: after restarting `pnpm chain`, run `pnpm bootstrap` again.

## Guided demonstration (about ten minutes)

1. **Cross-hospital safety (FR3).** As `dr_bello`, open Adaeze Okonkwo, New entry. Hypertension with Propranolol
   is blocked because asthma was recorded at another hospital. Amlodipine saves.
2. **Consent (FR1).** As `emeka`, approve Dr Adebayo's request (wallet passphrase `prms-demo-wallet`), then revoke it
   and open the Audit log.
3. **Emergency override (FR2).** As `dr_okafor`, open Musa Ibrahim and use Emergency override. Signed in as
   `musa`, the override is in the audit log.
4. **Immutable addendum (FR4).** As `dr_bello`, dispute the peptic ulcer entry in Folake Adeyemi's record. The
   original stays, marked disputed, and an NSAID that was blocked before is now allowed.
5. **Laboratory (FR5, FR6, FR11).** As `dr_bello`, order a Full blood count for Adaeze at Oke-Ado Teaching
   Hospital. As `lab_haem`, find the requisition in the queue and upload a result. The expired GeneXpert
   requisition is refused. As `lab_rad`, open the chest X-ray requisition and attach images of the film with the
   findings; Chinedu Obi (`chinedu`) and Dr Adebayo, who ordered it, see them.
   **Record copy (FR8).** As `emeka`, open Download, choose Oke-Ado Teaching Hospital and print, or save as PDF:
   the correction Mainland General made is printed under the entry it replaced.
6. **Nursing (FR7).** As `nurse_ojo`, see the three admitted patients and record vital signs.
7. **Administration (FR9, FR10, FR13).** As `admin_a`, verify Dr Umeh and add a department. As `registrar`,
   approve Lakeside District Hospital. Riverbend is refused because its wallet already administers another hospital.

Seeded consent expires 24 hours after seeding. Before a demonstration on Sepolia, run `pnpm demo:refresh`, then
`pnpm demo:check`. Steps 4 and 7 are permanent on the ledger, so rehearse them on the local chain.

## Deployment (Sepolia, Neon, Vercel)

1. **Database.** Create a [Neon](https://neon.tech) project and put its *pooled* connection string in `DATABASE_URL`.
2. **Wallet phrase.** Make a new 12-word phrase used for nothing else (`.env.example` shows a one-line command) and
   put it in `WALLET_MNEMONIC` in your local `.env`. Set `CHAIN=sepolia`, and set `RPC_URL` to a Sepolia endpoint
   (Alchemy, Infura or a public node). `pnpm wallets` shows account 0. Fund it with about 0.15 Sepolia ETH from a
   faucet. The phrase stays on your computer: the deployed server is given only the relayer's key (step 5).
3. **Contract and data.** Run `pnpm bootstrap`, which takes 15–25 minutes on Sepolia. The contract address is saved
   in `deployments/sepolia.json`. The ledger cannot be erased, so seeding again needs a new contract, and
   `pnpm bootstrap` deploys one each time.
4. **Secret.** With `pnpm dev` stopped, run `pnpm secret:rotate`. It replaces the placeholder `BETTER_AUTH_SECRET`
   with a random one and re-encrypts the stored lab results to match.
5. **Hosting.** Import the GitHub repository in Vercel and keep the settings it detects. Add the variables below,
   with `RELAYER_PRIVATE_KEY` set to the relayer's `privateKey` from `wallets.local.json`, and **without**
   `WALLET_MNEMONIC`. Set the function region to Washington, D.C. (`iad1`), next to Neon's `us-east-1`. Then deploy.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string. Left empty, the embedded database is used, which does not work on Vercel |
| `BETTER_AUTH_SECRET` | Signs sessions and derives the lab-result keys. Must be random and kept secret |
| `BETTER_AUTH_URL` | The site's exact address, such as `http://localhost:3000` or `https://your-project.vercel.app` |
| `CHAIN` | `local` or `sepolia` |
| `RPC_URL` | Address of the blockchain node |
| `RELAYER_PRIVATE_KEY` | The relayer's key (account 1), which anchors records and results and pays wallet top-ups. The only key the deployed server needs. Secret |
| `WALLET_MNEMONIC` | Your computer only: the deploy and seed scripts derive every seeded wallet from it. Do not set it on Vercel, where it would expose the registrar's and every seeded user's key. Secret |
| `CONTRACT_ADDRESS` | Read from `deployments/` locally; required on Vercel |
| `SEED_FUND_ETH` | Sepolia only: test ETH the seed gives each wallet (default `0.002`) |

**Updates that change the database.** When an update adds a file to `drizzle/` (a migration), run `pnpm db:migrate`
with the Neon `DATABASE_URL` *before* pushing, so the tables exist when Vercel starts the new version. Migrations
only add tables, empty columns and indexes so far, so the version still running keeps working. Running it twice does nothing.

**Upgrading a deployment made before the built-in wallet.** On the computer that has `wallets.local.json`, with the
Neon `DATABASE_URL` in `.env`: run `pnpm db:migrate` (adds the wallet columns and the top-up table), then `pnpm wallets:seal` (seals
every seeded account's key under `prms-demo-wallet`; running it again does nothing). In Vercel, add
`RELAYER_PRIVATE_KEY`, delete `WALLET_MNEMONIC`, and redeploy. `pnpm demo:check` then confirms that every signer of
the demonstration has a wallet.

Do not run `pnpm dev` against Sepolia while the live site is in use: both would send transactions from the same
relayer account and their transaction numbers (nonces) would clash.

## Commands

| Command | What it does |
|---|---|
| `pnpm chain` | Start the local blockchain (Hardhat) on port 8545 |
| `pnpm bootstrap` | Compile and deploy the contract, migrate, seed. **Resets the database** |
| `pnpm dev` | Development server on port 3000 |
| `pnpm build` / `pnpm start` | Production build, and run it |
| `pnpm test` / `pnpm typecheck` | Automated tests / TypeScript check |
| `pnpm contract:compile` / `pnpm contract:deploy` | Compile the contract / deploy it to the network in `.env` |
| `pnpm db:generate` / `pnpm db:migrate` | Create a migration from the schema / apply migrations |
| `pnpm seed` | Load the seed data (needs a freshly deployed contract) |
| `pnpm wallets` | Show the deployer and relayer addresses and balances |
| `pnpm wallets:seal` | Seal the seeded accounts' keys in a database seeded before the built-in wallet. Changes nothing else |
| `pnpm demo:check` | Read-only: report whether every demonstration step will work today |
| `pnpm demo:refresh` | Renew what expires with time: consents, Emeka's waiting request, open lab tokens |
| `pnpm secret:rotate` | Replace `BETTER_AUTH_SECRET` and re-encrypt stored lab results to match |

## Troubleshooting

| Symptom | Fix |
|---|---|
| "The smart contract has not been deployed" | Run `pnpm bootstrap` with `pnpm chain` running. On Vercel, set `CONTRACT_ADDRESS` |
| "That passphrase does not open this wallet" | Seeded accounts use `prms-demo-wallet`. For your own wallet, use **Forgot it? Use the recovery code** on the Wallet page |
| A seeded account is sent to "Bring in your wallet's key" | The database was seeded before the built-in wallet. Run `pnpm wallets:seal` with that `DATABASE_URL` |
| "Your wallet has no test ETH for the transaction fee" | The relayer is low, or the day's 30 top-ups are used. Fund the relayer (`pnpm wallets` shows its address) |
| Access that worked yesterday is refused | Consent lasts 24 hours. Approve again as the patient, or run `pnpm demo:refresh` |
| "The ledger does not show you as a verified practitioner" | The local chain was restarted. Run `pnpm bootstrap` again |
| Sign-in fails on Vercel | `BETTER_AUTH_URL` must match the address bar exactly. Use the production address, not a preview one |
| Port 3000 or 8545 already in use | Another copy is still running. Close its terminal |
