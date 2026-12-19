// What every Bubo TUI must do, whatever state Bombadil drives it into. This
// file is the same in every Bubo app; an app's own properties and keys are in
// spec.ts beside it. See README.md for how to run it and what it has found.
import { always, eventually } from "@antithesishq/bombadil";
import { actions, extract, weighted } from "@antithesishq/bombadil/terminal";
import { CharSet } from "@antithesishq/bombadil/actions";
import { CharSets, typeFromSet, pasteText } from "@antithesishq/bombadil/terminal/defaults/actions";

/** The screen, one string per row. */
export const screen = extract((s) => {
  const rows: string[] = [];
  for (let i = 0; i < s.grid.size.rows; i++) rows.push(s.grid.rowText(i));
  return rows;
});
export const size = extract((s) => s.grid.size);
const exitStatus = extract((s) => s.exitStatus);

const anyRow = (test: (row: string) => boolean) => screen.current.some(test);

// --- Properties -----------------------------------------------------------

/** The crash guard's line ("… hit an error and had to close") never shows. */
export const noCrash = always(() => !anyRow((r) => r.includes("hit an error")));

/** The program never exits: the specs leave out every key that quits, so an exit is a crash or a bug. */
export const neverExits = always(() => exitStatus.current === null);

/** No JavaScript value leaks onto the screen. */
const LEAKS = ["undefined", "NaN", "[object Object]", "Invalid Date", "Infinity"];
export const noLeakedValues = always(() => !anyRow((r) => LEAKS.some((l) => r.includes(l))));

/** The terminal never shows U+FFFD: a lone surrogate or broken UTF-8 got drawn. */
export const noReplacementChars = always(() => !anyRow((r) => r.includes("\uFFFD")));

/** The screen is never left blank for long: a render that drew nothing. */
export const neverBlank = always(eventually(() => anyRow((r) => r.trim() !== "")).within(2, "seconds"));

/**
 * The app's header (" Bubo <App>") is the top row: no screen grows past the window and pushes it off, and a resize
 * leaves no old lines above it. A window too small for the app may say so instead. Given 3 seconds to settle.
 */
const settled = () => (screen.current[0] ?? "").startsWith(" Bubo ") || anyRow((r) => r.includes("Make this window"));
export const headerOnTop = always(eventually(settled).within(3, "seconds"));

/**
 * No escape sequence is left on screen as text: a key that arrives with others (a paste, a slow link) is either a key or
 * gone, never its tail ("[6~" from Page Down, "[200~" from a paste's start). Only remnants of three or more characters
 * are looked for: the specs type single keys like "[" and "A" side by side, which a person may type too.
 */
const REMNANT = /\[(?:[0-9]{1,3}(?:;[0-9]+)*~|1;[0-9][A-DHF])/;
/** The app has drawn its first frame (before it, the terminal echoes keys typed while start.sh seeds, as ^[[6~). */
const appDrawn = () => (screen.current[0] ?? "").startsWith(" Bubo ");
export const noEscapeRemnants = always(() => !appDrawn() || !anyRow((r) => REMNANT.test(r)));

/** The rows of the screen now (for the specs' own properties). */
export const rows = (): string[] => screen.current;

/** A property that must hold once the screen has settled: within `seconds` of any state, some state has it. */
export const settles = (holds: () => boolean, seconds = 2) => always(eventually(holds).within(seconds, "seconds"));

// --- Actions --------------------------------------------------------------

/** One key from `keys`, each as likely as the others. */
export const keys = (list: string[]) => actions(() => list.map((k) => ({ TypeText: { CharSet: [{ Literal: k }] } })));

/** Movement and editing keys every screen and field shares. */
export const NAV = ["\r", "\t", "\x1b", "\x1b[A", "\x1b[B", "\x1b[C", "\x1b[D", "\x1b[H", "\x1b[F", "\x1b[5~", "\x1b[6~", "\x7f", "\x1b[3~", " ", "j", "k"];
/** readline keys in a text field: Ctrl-A E B F K U W, Alt-B Alt-F. Ctrl-C and Ctrl-D are left out: they quit. */
export const EDITING = ["\x01", "\x05", "\x02", "\x06", "\x0b", "\x15", "\x17", "\x1bb", "\x1bf"];

/** Every printable ASCII key: on a list screen most of them do something. Take out the ones that quit. */
export const PRINTABLE = Array.from({ length: 0x7f - 0x20 }, (_, i) => String.fromCharCode(0x20 + i));

export const navigation = keys(NAV);
export const editing = keys(EDITING);

/**
 * Short words (never a q: on a list screen q quits), with the odd wide, accented, joined or two-code-unit character
 * among them. Bombadil's terminal draws a flag (🇯🇵) 4 columns wide and a family joined with ZWJ (👨‍👩‍👧) 6, as many
 * terminals do, where the apps measure 2: worth typing, to keep the apps right in those terminals.
 */
export const words = actions(() => [
  { TypeText: { Regexp: "[a-pr-z]{2,10}( [a-pr-z]{1,10}){0,3}" } },
  { TypeText: { CharSet: [{ Literal: "🎑" }, { Literal: "👨‍👩‍👧" }, { Literal: "🇯🇵" }, { Literal: "é" }, { Literal: "e\u0301" }, { Literal: "漢字" }, { Literal: "שלום" }] } },
]);
/** Letters and symbols beyond ASCII (UNICODE_SAFE also holds ASCII, and its q would quit). */
export const unicode = typeFromSet(CharSet.union(
  CharSets.UNICODE_LATIN_EXTENDED, CharSets.UNICODE_GREEK, CharSets.UNICODE_CYRILLIC, CharSets.UNICODE_CJK,
  CharSets.UNICODE_HANGUL, CharSets.UNICODE_EMOTICONS, CharSets.UNICODE_SYMBOLS_PICTOGRAPHS_SAFE,
));
export const paste = pasteText("one\ntwo\tthree 🎑 four");

/** The window changes size, down to tiny and up to wide. */
export const resize = actions(() => [{ Resize: { columns: [20, 200], rows: [5, 60] } }]);

/** A click anywhere (the apps turn mouse reporting on). */
export const click = actions(() => [{ Click: { row: [0, Math.max(0, size.current.rows - 1)], column: [0, Math.max(0, size.current.columns - 1)] } }]);

export { weighted };
