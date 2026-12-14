// Run once on a database that was seeded before the built-in wallet existed (`pnpm wallets:seal`).
// For every account, and every application still waiting for the registrar, whose wallet is listed in
// wallets.local.json but has no stored keystore, it seals the private key under the demonstration wallet passphrase
// and stores it. It changes nothing else, and running it again does nothing.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getDbHandle } from "~/db/index.server";
import { addMissingKeystores, DEMO_WALLET_PASSPHRASE } from "~/server/seed.server";
import { finish, reason } from "./finish";

async function main() {
  const file = resolve(process.cwd(), "wallets.local.json");
  if (!existsSync(file)) throw new Error("wallets.local.json was not found. It is written by  pnpm seed  on the computer that seeded the database.");
  const { wallets } = JSON.parse(readFileSync(file, "utf8")) as { wallets: Array<{ address: string; privateKey: string; role: string }> };
  const handle = getDbHandle();
  await handle.migrate(); // adds the keystore column if this database does not have it yet
  console.log(`Database: ${handle.kind}. Sealing the keys of accounts and waiting applications that have no stored wallet keystore ...`);
  const { sealed, withoutKey } = await addMissingKeystores(wallets.filter((w) => w.role !== "relayer"));
  console.log(`Sealed ${sealed} wallets with the passphrase "${DEMO_WALLET_PASSPHRASE}".`);
  if (withoutKey) console.log(`${withoutKey} accounts or applications have a wallet that is not in wallets.local.json; their owners bring in the key on the Wallet page.`);
  await handle.close();
}

main()
  .then(() => finish(0))
  .catch((e) => {
    console.error("\nSealing failed:", reason(e));
    finish(1);
  });
