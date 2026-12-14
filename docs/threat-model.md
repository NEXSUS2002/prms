# Threat Model

This document sets out what PRMS protects, who it protects it from, and how far each protection goes. It covers three areas in detail: the delegated laboratory token workflow, compromise of the relayer key, and loss of a user's wallet. Every threat the prototype claims to stop is tied to an automated test. Threats it does not stop are listed as residual risks, not left out.

## 1. Assets

| Asset | Where it is kept |
|---|---|
| Clinical records and laboratory results | Off-chain database; each record's and result's hash is anchored on the ledger |
| Consent and emergency-access events | On the ledger, signed by the patient or the doctor |
| Laboratory tokens (delegated authority to upload one result) | Secret in the database; hash, department, expiry and "used" flag on the ledger |
| The relayer key (the server's wallet, which anchors hashes, registers tokens and pays wallet top-ups) | The server's environment, as `RELAYER_PRIVATE_KEY` |
| The registrar key (admits hospitals; can replace the relayer) | The registrar's built-in wallet (section 5) |
| Users' wallet keys (sign consent, verification and emergency access) | Made in the user's browser; the server stores them only sealed with the user's passphrase (section 5) |

## 2. Adversaries

| ID | Adversary | Can | Cannot |
|---|---|---|---|
| A1 | Outsider | Reach the public web app | Sign in as anyone else |
| A2 | Authenticated insider in the wrong place: a technician of another department or hospital, a doctor, a nurse or a patient | Call any server function with their own session; sign with their own wallet | Use another person's session |
| A3 | Holder of a leaked token secret (a screenshot, a shared screen) who also has some account | Everything A2 can, plus present the secret | — |
| A4 | Database insider: a database operator, a stolen backup or an injection flaw | Read and change any row in the off-chain database | Use the relayer key; write to the ledger |
| A5 | Relayer-key thief | Send any transaction the relayer may send | Change the database; act as the registrar |
| A6 | Full server compromise | Everything A4 and A5 can | Change past ledger history |

## 3. Delegated laboratory tokens

This is the component evaluated in depth (Algorithm 4).

### How it works

1. When a doctor orders a test, the server creates a random 32-byte secret for each investigation.
2. The server computes `SHA-256(parent requisition id + department id + secret)` and registers that hash on the ledger, with the department and an expiry (24 hours for haematology, 14 days for radiology, and so on).
3. Only a verified technician working in the receiving department is given the secret, and only while the requisition is open.
4. When the result is uploaded, the server recomputes the hash and checks it against the ledger. It then anchors the result's hash with the token, which marks the token as used, in one contract call.

### Threats, controls and evidence (STRIDE)

| ID | STRIDE | Threat | By | Control | Test | Outcome |
|---|---|---|---|---|---|---|
| T1 | Spoofing | Guess a token secret | A1–A3 | 256-bit random secret; only its hash is public | TC-TOK-01 | Not practical |
| T2 | Spoofing | Use a leaked secret from another hospital's laboratory, another department or another role | A3 | Role check, then the requisition's department must be the technician's working department | TC-TOK-02, TC-FR6-05 | Refused (403), token unharmed |
| T3 | Spoofing | Upload while suspended or not yet verified | A2 | The affiliation's status is checked before a token is handed out; at upload, verification is also checked on the ledger | TC-FR10-06 | Refused (403) |
| T4 | Tampering | Use one requisition's token on another (substitution) | A2, A3 | The hash binds the token to its requisition and department | TC-TOK-03; "a wrong token is rejected" | Refused (403) |
| T5 | Tampering | Reuse a token (replay) | A2 | Requisition status in the database and the "used" flag on the ledger | TC-FR6-02/03 | Refused (400) |
| T6 | Tampering | Replay after marking the requisition open again in the database | A4 | "Used" flag on the ledger | TC-TOK-05 | Refused (400) |
| T7 | Tampering | Use an expired token | A2 | Expiry in the database and on the ledger | TC-FR6-04 | Refused (400) |
| T8 | Tampering | Revive an expired token by editing its expiry in the database | A4 | The ledger keeps the expiry set at registration | TC-TOK-06 | Refused (400) |
| T9 | Tampering | Re-address a requisition to another department in the database, and recompute its hash | A4 | The hash covers the department; the ledger knows only the hash registered at ordering | TC-TOK-07 | Refused (403, then 400) |
| T10 | Tampering | Two uploads at the same moment | A2, or by accident | Row lock on the requisition, and single use on the ledger | concurrent-upload test | Exactly one accepted |
| T11 | Repudiation | A result is changed or denied later | A2, A4 | The result's hash, which covers the image fingerprints, is anchored with its token; images are checked against those fingerprints before they are shown | TC-TOK-04, FR6 image tests | Any change is detectable |
| T12 | Information disclosure | A technician learns the patient's history | A2 | The technician sees only the requisition: initial and surname, patient code, test, specimen, indication | TC-FR6-01, TC-FR6-06 | Not disclosed |
| T13 | Information disclosure | The secret shows up in the doctor's or patient's screens | A2 | The secret is returned only to the receiving department, and only while the requisition is open | TC-TOK-01, TC-TOK-04 | Not disclosed |
| T14 | Information disclosure | Another doctor or technician reads the result or its images | A2 | Encrypted for the ordering physician; served only to that doctor and the patient | TC-FR6-07, FR6 image tests | Refused or shown sealed |
| T15 | Elevation of privilege | Call the contract directly to register a token or anchor a result | A2 (own wallet) | `onlyRelayer` in the contract | TC-TOK-08 | Transaction reverts |
| T16 | Elevation of privilege | The relayer itself re-registers, reuses, or uses an expired or unknown token | A5 | `require` checks in the contract | TC-TOK-08 | Transaction reverts |
| T17 | Denial of service | Bad attachments use up the token | A2 | Files are checked before anything is anchored | FR6 image tests | Token still valid |
| T18 | Denial of service | The ledger or relayer is unavailable | — | Fail closed: nothing is saved, and the token stays usable | TC-TOK-09 | Upload refused until the ledger is back |

**Two layers.** For T6, T8 and T9, the server checks the token on the ledger before it writes, and refuses with a clear message (400). As a mutation check, that server check was deleted and the tests were run again. Each attack was then stopped by the contract itself: the transaction reverts and the server reports a ledger error (502). In a design that keeps the token's state in the same database, an A4 adversary would get through both, because both would be rows the adversary can edit.

## 4. Relayer key compromise

**Who holds the key.** The relayer key sits in the server's environment (on Vercel), as `RELAYER_PRIVATE_KEY`. Until December 2026 the deployed server derived it from `WALLET_MNEMONIC`, the phrase that also produces the registrar's key and every seeded user's key. The server now runs with the relayer's key alone, and the phrase stays on the computer that deploys and seeds (TC-KEY-01).

**If it is stolen (A5).** The thief can:

- anchor false hashes;
- register tokens;
- spend open laboratory tokens;
- spend the relayer's test ETH.

The thief cannot:

- grant consent;
- verify practitioners;
- log emergency access;
- change records.

Those actions are signed by the users' own wallets, and the contract checks the signer.

**Containment and recovery (TC-TOK-09).** The registrar calls `setRelayer` with a new address. From that block on, the stolen key can write nothing. Until the server has the new key, it fails closed: uploads are refused, nothing is saved, and tokens stay usable.

**Residual risk (TC-TOK-10).** Before the key is replaced, the thief can spend open tokens by anchoring false result hashes. The real upload is then refused, and the doctor has to reorder. This is detectable, because the ledger then holds a result hash for the token that matches no stored result. It is not preventable in the current design.

**If it is lost.** The registrar sets a new relayer. Nothing on the ledger is lost; the old key simply stops being used.

**Full server compromise (A6).** With both the database and the relayer key, an attacker can fabricate a consistent result for any open token: store a result and anchor its hash. The ledger cannot tell this apart from a real upload. A server that also held `WALLET_MNEMONIC` would give A6 the registrar's key and every seeded user's key, which would remove the recovery path above. Two mitigations:

- keep only the relayer key on the server (done: TC-KEY-01; it takes effect once `WALLET_MNEMONIC` is deleted from the Vercel environment);
- in future work, have the technician sign the result hash with their own wallet, so that a server alone cannot produce a valid result.

## 5. Wallet loss and key custody

Users sign with a wallet built into PRMS, not a browser extension. This section covers how its keys are kept, what
protects them, and what happens when one is lost.

### How the built-in wallet keeps a key

1. The key is made in the user's browser, from the browser's cryptographic random source.
2. The browser seals it twice. One copy is sealed under the user's **wallet passphrase**: PBKDF2-SHA256 with 600,000
   rounds derives an AES-256-GCM key. The other copy is sealed under a **recovery code**: 20 characters of Crockford
   base 32 (100 random bits), with 100,000 rounds, shown to the user once. The wallet address is authenticated with
   each copy, as additional data.
3. The browser sends the server three things: the address, the sealed keystore, and a signature, made with the key,
   of a message naming the account ("PRMS wallet binding, Account: …"). The server checks the signature and stores
   the keystore. It never receives the key, the passphrase or the recovery code.
4. To sign, the browser fetches the keystore and opens it with the passphrase. The open key is kept in that tab's
   memory only. It is forgotten after 15 minutes without use, on sign-out and when the page is reloaded.

| Key | Who can use it | What the server holds |
|---|---|---|
| A user's key, made in the app | The user, with the passphrase or the recovery code | The sealed keystore, which it cannot open |
| A seeded demonstration user's key | Anyone: it is sealed under the published passphrase `prms-demo-wallet` | The sealed keystore |
| The relayer key | The server | The key itself (`RELAYER_PRIVATE_KEY`) |
| `WALLET_MNEMONIC` (yields the registrar's, relayer's and seeded users' keys) | Whoever deploys and seeds | Nothing, once it is removed from Vercel (TC-KEY-01) |

### Threats, controls and evidence

| ID | STRIDE | Threat | Control | Evidence |
|---|---|---|---|---|
| W1 | Spoofing | Binding an address whose key one does not hold, or binding one's key to someone else's account | The server requires a signature, made with the key, of a message that names the account | TC-WAL-01 (signature from another key; signature made for another account) |
| W2 | Spoofing | Binding a wallet that belongs to another account | Refused | TC-WAL-01 (Emeka's own key, used for Kunle's account) |
| W3 | Information disclosure | A database insider or a stolen backup (A4) reads the keystores and guesses passphrases offline | Only sealed copies are stored, and each guess costs 600,000 PBKDF2 rounds. A new passphrase must reach zxcvbn's top score (at least 10^10 estimated guesses), with the user's name and email, the site's words and a list of Nigerian places and names counted as easy guesses | TC-WAL-01 (the stored row holds no key, passphrase or recovery code); TC-KS-01, TC-KS-02, TC-KS-06, TC-KS-07 |
| W4 | Tampering | A4 alters a sealed key, or moves it under another address | AES-GCM authenticates the ciphertext and the address: the keystore then fails to open, instead of opening to a different key | TC-KS-02 |
| W5 | Spoofing | A browser modified to seal keys weakly (few rounds) | The server refuses keystores below the minimum rounds or of the wrong shape | TC-WAL-01; TC-KS-04 |
| W6 | Elevation of privilege | A stolen session, or an unattended computer after the wallet has locked | Signing needs the passphrase. Replacing the keystore needs a signature made with the key. The signature names the new sealed key, so it cannot be replayed, and the recovery copy cannot be replaced | TC-WAL-04 |
| W7 | Repudiation | A patient denies a consent, or the server signs on a user's behalf | The server holds no key it can open; the transaction is sent from the patient's own address | TC-WAL-02 (the consent's sender is the patient's address) |
| W8 | Denial of service | Draining the relayer by asking for top-ups | Only signing roles; only when the wallet is low; at most once in 10 minutes and 5 times a day per wallet, and 30 times a day in all; never below the reserve the relayer keeps for its own work. Each top-up is recorded with its transfer | TC-WAL-03 |
| W9 | Elevation of privilege | The deployed server's environment yields every key | The server runs with the relayer's key alone | TC-KEY-01 |
| W10 | Information disclosure | A script injected into a page (cross-site scripting) reads the open key or the passphrase and sends it away | Content-Security-Policy: only PRMS's own script files and inline scripts carrying the page's random nonce run; the page may connect only to PRMS and the blockchain node; no other site may frame it. Server functions refuse cross-site calls | TC-SEC-01, TC-SEC-02; browser check below |

**Browser check of W10 (13 December 2026, Microsoft Edge 158, production build).** With
`scripts/csp-browser-check.mjs`: the sign-in page loaded with no policy violations and no console errors, and React
took over the page (the password show/hide button worked). Code run inside the page then tried what injected code
would try. An inline script did not run, a script from another site was not loaded, and a request carrying data to
another site failed; each was reported as a violation (`script-src-elem inline`, `script-src-elem
https://attacker.example/steal.js`, `connect-src https://attacker.example/collect`). A server-function call marked as
coming from another site was refused with status 403, and the same call from PRMS's own origin passed that check.

**Browser check of the wallet's screens (14 December 2026, Microsoft Edge 159, production build, local chain).** With
`scripts/wallet-browser-check.mjs`, the steps of TC-WAL-01, TC-WAL-02 and TC-WAL-04 to TC-WAL-07 all passed, in two
runs in a row on a freshly bootstrapped copy. `Blessing2026!` was rated Fair and refused, and no wallet was made (W3).
A wrong passphrase was refused with the signing request left open, and after a reload the passphrase was asked for
again (W6). The consent transaction was sent from the patient's own address, and the only funds that address had
received were one top-up of 0.0006 test ETH from the relayer (W7, W8). No page reported a Content-Security-Policy
violation while the wallet sent its transactions to the node (W10). Not yet checked: the wallet on a phone.

**Check on the deployed site (14 December 2026, Sepolia).** `pnpm demo:check` reported every demonstration step ready,
including a sealed wallet for each account that signs during the demonstration. Signed in as the seeded patient Emeka,
a doctor's request for access was approved in the built-in wallet, and the Sepolia block explorer showed Emeka's own
address, not the relayer's, as the sender of the consent transaction (W7). This was one check made by hand. Not yet
checked: the wallet on a phone.

### When a wallet is lost

**The passphrase is forgotten, the recovery code is kept.** The user opens the wallet with the code and chooses a
new passphrase. The key and the address stay the same, so nothing on the ledger changes (TC-WAL-04).

**Both are lost.** The key cannot be recovered: by design, PRMS cannot open the keystore. What follows depends on
the role.

- **Patient.** No record is lost. Records are kept off the ledger under the patient's account, and their hashes are
  anchored. Consent is recorded on the ledger under the patient's address, and the server checks consent against the
  address the account holds now. A new wallet therefore ends every earlier consent (the system fails closed), and the
  patient grants access again. The prototype has no reset in the app: an operator clears the account's wallet after
  confirming the patient's identity in person, and the patient makes a new wallet at the next sign-in.
- **Practitioner.** The same operator step, after which the administrator verifies the new address. The old address
  stays verified on the ledger until it is suspended. The staff page suspends a practitioner's current address only,
  so suspending the old one needs a direct call to the contract.
- **Hospital administrator.** The contract binds each hospital to one administrator address and has no function to
  change it. A hospital whose administrator key is lost can no longer verify or suspend staff. Recovery needs a
  change to the contract: a registrar-only function to replace a hospital's administrator.
- **Registrar.** `transferRegistrar` must be called with the current registrar key, so a lost registrar key is
  permanent. With it goes the power to admit hospitals and to replace the relayer (section 4). A real deployment
  would need a multisignature registrar.

### Limits of a web wallet

- **The page that opens the wallet comes from the server.** A fully compromised server (A6) could send a page that
  records the passphrase as it is typed, and then open that user's keystore. The Content-Security-Policy (W10) does
  not help here, because the same server sends the policy. This is the inherent limit of a wallet inside a web page.
  A separately installed wallet (an extension, a phone app or a hardware device) removes it, at the cost in ease of
  use that the built-in wallet was chosen to avoid.
- **The passphrase must not be the sign-in password.** The server receives the sign-in password at every sign-in.
  Only the hospital application form has both and refuses a match; elsewhere the page only advises it.
- **Passphrase strength is estimated, and checked in the browser.** zxcvbn estimates guesses from known patterns; a
  passphrase it rates Strong can still be guessable by someone with personal knowledge it does not have. The check
  runs in the browser, because the server never sees the passphrase, so a modified browser can skip it; that harms
  only its own user's wallet.
- **The account-to-address binding lives in the database.** The binding signature is checked when the wallet is
  made, but A4 could later point an account at an address of their own, for example to grant a colluding doctor
  consent "as" the patient. Anchoring each binding on the ledger would close this.
- **Demonstration wallets are public.** The seeded accounts' wallets open with a published passphrase, so anyone can
  sign as a seeded person. This is deliberate, so the demonstration can be followed, and applies to seeded accounts
  only.
- **The network cap on top-ups can be overrun slightly.** It is counted before the transfer, so requests from
  different users that arrive at the same moment can pass it together.

## 6. Residual risks (summary)

| Risk | Why it remains | What would address it |
|---|---|---|
| Stolen relayer key spends open tokens before rotation | The relayer alone decides what to anchor | Technician-signed results; monitoring the relayer's transactions |
| Full server compromise fabricates results | The server holds token secrets and the relayer key | Technician-signed results; secrets delivered to the laboratory with the specimen instead of held by the server |
| The server holds token secrets in plain form | The server hands the secret to the department | Store only the hash; deliver the secret out of band |
| A single relayer is a single point of failure for anchoring | One key, one server | A second relayer address or a multisignature registrar |
| A lost passphrase and recovery code end that wallet | PRMS cannot open the sealed key, by design | A reset in the app approved by the hospital administrator, with re-verification |
| A lost hospital-administrator or registrar key cannot be replaced | The contract has no function to rebind them | A registrar-only `replaceHospitalAdmin`; a multisignature registrar |
| A compromised server could capture passphrases | The wallet runs in a page the server sends | A separately installed or integrity-checked client |
| A passphrase rated Strong can still be guessed by someone who knows the user | Strength is estimated from general patterns | A memory-hard function such as Argon2id, to make each guess dearer |
| A database insider can rebind an account's address | The binding lives off the ledger | Anchor the account-to-address binding on the ledger |
