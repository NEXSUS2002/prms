// How hard a new wallet passphrase would be to guess (threat model, section 5, W3).
//
// Anyone who obtains a stored keystore can test guesses at its passphrase offline, as fast as their hardware allows,
// slowed only by the 600,000 PBKDF2 rounds. Length alone is a poor guide ("password1234" is 12 characters), so the
// passphrase is rated with zxcvbn (Wheeler, USENIX Security 2016), which estimates how many guesses an attacker who
// tries common passwords, words, names, dates, keyboard patterns and the user's own details would need. A new
// passphrase must reach zxcvbn's top score, 4: at least 10^10 guesses, which zxcvbn describes as strong protection
// when the attacker guesses offline against a slow hash, as here.
//
// This runs in the browser only, because the server never sees the passphrase. A modified browser could skip it,
// which harms only that user's own wallet.
import type { ZxcvbnResult } from "@zxcvbn-ts/core";
import { passphraseProblem } from "./keystore";

export const REQUIRED_SCORE = 4;
export const STRENGTH_LABELS = ["Very weak", "Weak", "Fair", "Good", "Strong"] as const;
export type Strength = { score: 0 | 1 | 2 | 3 | 4; label: (typeof STRENGTH_LABELS)[number]; problem: string | null };

// zxcvbn's lists are English. These are the Nigerian words a guesser would also try first: states, cities, common
// first names and surnames, and everyday words. Most likely first, as zxcvbn ranks a word by its position.
const NIGERIAN_WORDS = `
lagos abuja ibadan kano naija nigeria portharcourt benin enugu abeokuta kaduna jos ilorin onitsha aba owerri warri
calabar uyo akure osogbo ogbomosho ife ikeja lekki surulere yaba ikoyi victoria island maiduguri zaria sokoto
katsina bauchi gombe yola makurdi lokoja minna asaba awka abakaliki umuahia yenagoa nsukka ijebu ado ekiti oyo ogun
ondo osun kwara kogi niger plateau nasarawa benue taraba adamawa borno yobe jigawa kebbi zamfara bayelsa rivers delta
edo anambra imo abia ebonyi akwa ibom cross river fct
adebayo ade ayo bola chinedu chioma chukwuemeka emeka ngozi nkechi obinna olu oluwaseun seun tunde tolu
funmi funmilayo yetunde kemi bisi femi segun sola tayo wale bayo dayo kunle lanre gbenga jide kayode yemi tope
temitope damilola oluwafemi olumide babatunde adewale adeola adeyemi afolabi bankole ogunleye oladipo adeleke
adekunle akinola akande balogun
musa ibrahim aminu abubakar fatima aisha halima hauwa zainab usman sani bello garba danjuma kabiru yusuf suleiman
umar aliyu lawal mohammed muhammad ahmed abdullahi idris nuhu hassan hussaini
chiamaka ifeoma uche ifeanyi chidi kelechi ikenna nnamdi okafor okonkwo eze obi nwosu chukwu chinonso chinwe ada
adaeze amaka nneka obioma onyeka ugochukwu uchenna ebuka somto tochukwu
blessing precious godwin goodluck favour gift mercy peace joy patience comfort victory emmanuel samuel daniel
grace faith hope esther deborah ruth sunday monday friday
jollof suya amala eba fufu egusi ogbono pounded yam garri puff okada danfo keke wahala oga abeg omo chop nepa
supereagles eagles wizkid davido burna afrobeats nollywood
`.trim().split(/\s+/).map((w) => w.toLowerCase());

let checker: Promise<(passphrase: string, inputs: string[]) => ZxcvbnResult> | null = null;

/** Loads zxcvbn and its word lists (about a megabyte) only when a passphrase is being chosen. */
function load() {
  checker ??= Promise.all([import("@zxcvbn-ts/core"), import("@zxcvbn-ts/language-common"), import("@zxcvbn-ts/language-en")]).then(([core, common, en]) => {
    const zxcvbn = new core.ZxcvbnFactory({
      translations: en.translations,
      graphs: common.adjacencyGraphs,
      dictionary: { ...common.dictionary, ...en.dictionary, nigeria: NIGERIAN_WORDS },
      useLevenshteinDistance: true,
    });
    return (passphrase: string, inputs: string[]) => zxcvbn.check(passphrase, inputs);
  });
  return checker;
}

/** Words about this user and this site (name, email, hospital), which a guesser who knows the target tries first. */
export function personalWords(about: string[]): string[] {
  const words = new Set(["prms", "wallet", "passphrase", "patient", "hospital", "doctor", "health", "record", "nurse"]);
  for (const text of about) {
    const lower = text.toLowerCase().trim();
    if (lower) words.add(lower.replace(/@.*/, ""));
    for (const w of lower.split(/[^a-z0-9]+/)) if (w.length >= 3) words.add(w);
  }
  return [...words];
}

/** How strong a new wallet passphrase is, and, if it is refused, why and what to change. */
export async function passphraseStrength(passphrase: string, about: string[] = []): Promise<Strength> {
  const result = (await load())(passphrase, personalWords(about));
  const score = result.score;
  let problem = passphraseProblem(passphrase);
  if (!problem && score < REQUIRED_SCORE) {
    const warning = result.feedback.warning ? `${result.feedback.warning} ` : "";
    const suggestion = result.feedback.suggestions[0] ?? "Add another word or two that have nothing to do with you.";
    problem = `${warning}This passphrase is rated ${STRENGTH_LABELS[score]}; a wallet passphrase must be rated Strong, because anyone who stole the stored wallet could test guesses at it without limit. ${suggestion}`;
  }
  return { score, label: STRENGTH_LABELS[score], problem };
}
