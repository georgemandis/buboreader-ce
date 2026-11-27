// The owl designer's model: the parts a supporter can pick, the saved design,
// and how a design is drawn into the five lines of the Settings owl.
//
// Ears, eyes, the body and the quip are plain ASCII so every terminal font
// lines them up. Props may use other symbols because a prop is the last thing
// on its line: a terminal that draws one wide cannot push anything out of
// place. No emoji anywhere.

export type OwlColor = "theme" | "red" | "green" | "yellow" | "blue" | "magenta" | "cyan" | "white";
export const OWL_COLORS: OwlColor[] = ["theme", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];

export interface Part { id: string; art: string }

// Five columns each.
export const EARS: Part[] = [
  { id: "tufts", art: ",___," },
  { id: "spikes", art: "^^^^^" },
  { id: "snowy", art: ",^_^," },
  { id: "cat", art: "/\\_/\\" },
  { id: "curly", art: "{___}" },
  { id: "horns", art: "\\___/" },
  { id: "round", art: ".---." },
  { id: "messy", art: "~~~~~" },
  { id: "whiskers", art: "=^_^=" },
  { id: "tophat", art: "_[_]_" },
  { id: "party", art: "_/^\\_" },
  { id: "beanie", art: "_===_" },
  { id: "bowler", art: '.-"-.' },
];

// Three columns each, drawn inside [ ].
export const EYES: Part[] = [
  { id: "wide", art: "O.O" },
  { id: "zero", art: "0.0" },
  { id: "small", art: "o.o" },
  { id: "happy", art: "^.^" },
  { id: "sleepy", art: "-_-" },
  { id: "squint", art: ">.<" },
  { id: "dizzy", art: "@.@" },
  { id: "starry", art: "*.*" },
  { id: "wonky", art: "o.O" },
  { id: "money", art: "$.$" },
  { id: "out", art: "x.x" },
  { id: "hash", art: "#.#" },
  { id: "plus", art: "+.+" },
  { id: "flat", art: "=.=" },
  { id: "teary", art: "T.T" },
  { id: "content", art: "u.u" },
  { id: "tiny", art: "'.'" },
  { id: "puzzled", art: "?.?" },
];

// Up to five columns, right of the eyes.
export const PROPS: Part[] = [
  { id: "heart", art: "<3" },
  { id: "none", art: "" },
  { id: "heartbreak", art: "</3" },
  { id: "coffee", art: "c[_]" },
  { id: "feed", art: ")))" },
  { id: "code", art: "</>" },
  { id: "snore", art: "zZz" },
  { id: "what", art: "!?" },
  { id: "plusone", art: "+1" },
  { id: "snowman", art: "☃" },
  { id: "node", art: "☋" },
  { id: "shamrock", art: "☘" },
  { id: "umbrella", art: "☂" },
  { id: "note", art: "♪" },
  { id: "notes", art: "♫" },
  { id: "pencil", art: "✎" },
  { id: "flag", art: "⚑" },
  { id: "moon", art: "☾" },
  { id: "star", art: "★" },
  { id: "spade", art: "♠" },
  { id: "infinity", art: "∞" },
  { id: "pilcrow", art: "¶" },
  { id: "section", art: "§" },
];

/** ears, eyes and prop are part ids, so a drawing can be touched up later. */
export interface OwlDesign { ears: string; eyes: string; prop: string; color: OwlColor; propColor: OwlColor; quip: string }

export const QUIP_MAX = 12;

// The three owls supporters could pick before the designer; an old saved
// "classic" / "nightjar" / "snowy" reads as its design and draws the same.
export const PRESETS: Record<"classic" | "nightjar" | "snowy", OwlDesign> = {
  classic: { ears: "tufts", eyes: "wide", prop: "heart", color: "theme", propColor: "theme", quip: "hoot" },
  nightjar: { ears: "spikes", eyes: "zero", prop: "none", color: "theme", propColor: "theme", quip: "night" },
  snowy: { ears: "snowy", eyes: "small", prop: "heart", color: "theme", propColor: "theme", quip: "snowy" },
};
export const DEFAULT_DESIGN: OwlDesign = PRESETS.classic;

/** Printable ASCII only, at most QUIP_MAX characters. */
export function cleanQuip(s: string): string {
  return s.replace(/[^\x20-\x7e]/g, "").slice(0, QUIP_MAX);
}

const has = (list: Part[], id: unknown): id is string => typeof id === "string" && list.some(p => p.id === id);
const isColor = (c: unknown): c is OwlColor => (OWL_COLORS as unknown[]).includes(c);

/** The saved `owl` setting → a design. Each unreadable field falls back to its default. */
export function parseDesign(raw: string | null): OwlDesign {
  if (raw && Object.hasOwn(PRESETS, raw)) return PRESETS[raw as keyof typeof PRESETS];
  let v: any = null;
  try { v = JSON.parse(raw ?? ""); } catch {}
  if (!v || typeof v !== "object" || Array.isArray(v)) return DEFAULT_DESIGN;
  return {
    ears: has(EARS, v.ears) ? v.ears : DEFAULT_DESIGN.ears,
    eyes: has(EYES, v.eyes) ? v.eyes : DEFAULT_DESIGN.eyes,
    prop: has(PROPS, v.prop) ? v.prop : DEFAULT_DESIGN.prop,
    color: isColor(v.color) ? v.color : DEFAULT_DESIGN.color,
    propColor: isColor(v.propColor) ? v.propColor : DEFAULT_DESIGN.propColor,
    quip: typeof v.quip === "string" ? cleanQuip(v.quip) : DEFAULT_DESIGN.quip,
  };
}

export function serializeDesign(d: OwlDesign): string {
  const { ears, eyes, prop, color, propColor, quip } = d;
  return JSON.stringify({ ears, eyes, prop, color, propColor, quip: cleanQuip(quip) });
}

const art = (list: Part[], id: string) => (list.find(p => p.id === id) ?? list[0]).art;

/** Five lines with the prop held apart, so it can take its own colour. */
export function designParts(d: OwlDesign): { lines: string[]; prop: string } {
  const quip = cleanQuip(d.quip);
  // Centred under the owl the way "hoot" and "zzz" always were; long quips slide left.
  const indent = Math.max(0, Math.ceil((9 - quip.length) / 2));
  return {
    lines: [
      `  ${art(EARS, d.ears)}`,
      `  [${art(EYES, d.eyes)}]`,
      "  /)v )",
      '  -"-"-',
      quip ? " ".repeat(indent) + quip : "",
    ],
    prop: art(PROPS, d.prop),
  };
}

/** Five lines as plain text, the prop two spaces right of the eyes. */
export function designLines(d: OwlDesign): string[] {
  const { lines, prop } = designParts(d);
  return lines.map((l, i) => (i === 1 && prop ? `${l}  ${prop}` : l));
}

/** Surprise me: new parts and colours, the quip kept. */
export function randomDesign(current: OwlDesign, rand: () => number = Math.random): OwlDesign {
  const pick = <T,>(list: T[]): T => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
  return { ears: pick(EARS).id, eyes: pick(EYES).id, prop: pick(PROPS).id, color: pick(OWL_COLORS), propColor: pick(OWL_COLORS), quip: current.quip };
}
