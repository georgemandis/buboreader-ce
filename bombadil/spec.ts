// Bombadil's specification for Bubo Reader CE: the shared properties in common.ts,
// and the keys of this app. scripts/fuzz.sh runs it; README.md says what it has found.
import { weighted, keys, navigation, editing, words, unicode, paste, resize, click, PRINTABLE, rows, settles } from "./common.ts";
import { always } from "@antithesishq/bombadil";
export { noCrash, neverExits, noLeakedValues, noReplacementChars, neverBlank, headerOnTop, noEscapeRemnants } from "./common.ts";

// Every printable key but the ones that quit (q; Ctrl-C is never typed).
const APP = PRINTABLE.filter((k) => k !== "q");

export const app = weighted([
  [30, keys(APP)],
  [20, navigation],
  [6, editing],
  [6, words],
  [2, unicode],
  [1, paste],
  [2, resize],
  [2, click],
]);

// --- Bubo Reader's own properties ------------------------------------------

/** Home (the header with no " / " after the name, a post list under "Newest"). */
const onHome = (r: string[]) => (r[0] ?? "").startsWith(" Bubo Reader ") && !(r[0] ?? "").includes(" / ") && r.some((row) => /^ Newest\b/.test(row));
/** A post's line in a list: the star column, its age (0m, 3h, 2d, 1w, 4mo, 1y), two spaces, its title. */
const POST_ROW = /^ [★ ]\s+\d+(m|h|d|w|mo|y)  \S/;

/**
 * Home lists the unread posts, so the header's "N unread" is the number of posts listed plus the "↓ k more" past the
 * window, and "Nothing new" never stands under a header that counts unread posts. Given 2 seconds to settle. Checked
 * only while read posts are hidden (the footer offers "r show read") and no "/ filter" narrows the list.
 */
export const homeUnreadMatchesList = settles(() => {
  const r = rows();
  if (!onHome(r)) return true;
  if (!r.some((row) => row.includes("r show read")) || r.some((row) => /^ \/ /.test(row))) return true;
  const said = (r[0] ?? "").match(/ (\d+) unread/);
  if (!said) return true;
  const n = Number(said[1]);
  if (r.some((row) => row.includes("Nothing new."))) return n === 0;
  const listed = r.filter((row) => POST_ROW.test(row)).length;
  const more = r.reduce((sum, row) => sum + Number(row.match(/^ [↑↓] (\d+) more/)?.[1] ?? 0), 0);
  return listed + more === n;
});

/** Reading a post, "· i/n ·" is a place in the list: 1 ≤ i ≤ n. */
export const readerPlaceInRange = always(() => {
  for (const row of rows()) {
    const m = row.match(/ · (\d+)\/(\d+) · n next/);
    if (m && !(Number(m[1]) >= 1 && Number(m[1]) <= Number(m[2]))) return false;
  }
  return true;
});
