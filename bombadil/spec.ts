// Bombadil's specification for Bubo Reader CE: the shared properties in common.ts,
// and the keys of this app. scripts/fuzz.sh runs it; README.md says what it has found.
import { weighted, keys, navigation, editing, words, unicode, paste, resize, click, PRINTABLE } from "./common.ts";
export { noCrash, neverExits, noLeakedValues, noReplacementChars, neverBlank, headerOnTop } from "./common.ts";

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
