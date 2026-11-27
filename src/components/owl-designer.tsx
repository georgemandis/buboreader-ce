import React, { useRef, useState } from "react";
import { Box, Text, useInput } from "ink";
import { Database } from "bun:sqlite";
import { useTheme } from "../theme/context";
import { isMouseReport } from "../input/mouse";
import { isBack } from "../input/keys";
import { useTerminalSize } from "../hooks/use-terminal-size";
import { useChrome, type Hint } from "./chrome";
import { OwlArt, readOwl, saveOwl } from "./owl";
import { EARS, EYES, PROPS, OWL_COLORS, cleanQuip, randomDesign, type OwlDesign, type OwlColor, type Part } from "./owl-design";

interface Props { db: Database; userId: string; onBack: () => void; /** A holiday owl is covering the Settings owl today. */ holidayToday?: boolean }

type RowKey = "ears" | "eyes" | "prop" | "color" | "propColor" | "quip";
const ROWS: { key: RowKey; label: string }[] = [
  { key: "ears", label: "Ears" },
  { key: "eyes", label: "Eyes" },
  { key: "prop", label: "Prop" },
  { key: "color", label: "Owl colour" },
  { key: "propColor", label: "Prop colour" },
  { key: "quip", label: "Quip" },
];
const PARTS: Record<"ears" | "eyes" | "prop", Part[]> = { ears: EARS, eyes: EYES, prop: PROPS };
const LABEL_WIDTH = 11;   // "Prop colour"
const VALUE_WIDTH = 7;    // "magenta"
const LIST_HINTS: Hint[] = [{ key: "j/k", label: "part", priority: 1 }, { key: "h/l", label: "change", priority: 1 }, { key: "r", label: "surprise me", priority: 2 }, { key: "Enter", label: "save", priority: 1 }, { key: "Esc/u", label: "back", priority: 0 }];
const QUIP_HINTS: Hint[] = [{ key: "↑/↓", label: "part", priority: 1 }, { key: "type", label: "your quip", priority: 2 }, { key: "Enter", label: "save", priority: 1 }, { key: "Esc", label: "back", priority: 0 }];

// Settings → Owl: a supporter's owl, built from parts. Changes are a draft the
// preview follows; Enter saves it, back leaves it. On the Quip row every
// printable key is text, so only the arrows, Enter and Esc act there.
export function OwlDesigner({ db, userId, onBack, holidayToday = false }: Props) {
  const theme = useTheme();
  const { columns, rows: termRows } = useTerminalSize();
  // The draft and the cursor live in a ref: several keys can arrive in one
  // chunk (autorepeat over SSH, a paste) and each must see what the one before
  // it did, which state read during render would not show until the next frame.
  const state = useRef<{ draft: OwlDesign; row: number } | null>(null);
  if (state.current === null) state.current = { draft: readOwl(db, userId), row: 0 };
  const [, redraw] = useState(0);
  const set = (next: Partial<{ draft: OwlDesign; row: number }>) => { state.current = { ...state.current!, ...next }; redraw(n => n + 1); };
  const { draft, row } = state.current;
  const selected = ROWS[row].key;
  useChrome({ hints: selected === "quip" ? QUIP_HINTS : LIST_HINTS });

  const move = (dir: 1 | -1) => set({ row: Math.max(0, Math.min(ROWS.length - 1, state.current!.row + dir)) });
  const step = (k: Exclude<RowKey, "quip">, dir: 1 | -1) => {
    const d = state.current!.draft;
    if (k === "color" || k === "propColor") {
      const i = OWL_COLORS.indexOf(d[k]);
      set({ draft: { ...d, [k]: OWL_COLORS[(i + dir + OWL_COLORS.length) % OWL_COLORS.length] } });
      return;
    }
    const list = PARTS[k];
    const i = Math.max(0, list.findIndex(p => p.id === d[k]));
    set({ draft: { ...d, [k]: list[(i + dir + list.length) % list.length].id } });
  };
  const quip = (text: string) => set({ draft: { ...state.current!.draft, quip: text } });
  const save = () => { saveOwl(db, userId, state.current!.draft); onBack(); };

  useInput((input, key) => {
    if (isMouseReport(input)) return;
    const on = ROWS[state.current!.row].key;   // not `selected`: see the ref above
    if (key.return) { save(); return; }
    if (key.downArrow) { move(1); return; }
    if (key.upArrow) { move(-1); return; }
    if (on === "quip") {
      if (key.escape) { onBack(); return; }
      if (key.backspace || key.delete) { quip(state.current!.draft.quip.slice(0, -1)); return; }
      if (key.ctrl || key.meta || key.tab || key.leftArrow || key.rightArrow) return;
      if (input) quip(cleanQuip(state.current!.draft.quip + input));   // a pasted chunk arrives whole
      return;
    }
    if (isBack(input, key)) { onBack(); return; }
    if (input === "j") move(1);
    if (input === "k") move(-1);
    if (input === "l" || key.rightArrow) step(on, 1);
    if (input === "h" || key.leftArrow) step(on, -1);
    if (input === "r") set({ draft: randomDesign(state.current!.draft) });
  });

  const ink = (c: OwlColor) => (c === "theme" ? theme.accent : c);
  const value = (k: Exclude<RowKey, "quip">): { text: string; color?: string } => {
    if (k === "color" || k === "propColor") return { text: draft[k], color: ink(draft[k]) };
    const art = PARTS[k].find(p => p.id === draft[k])?.art ?? "";
    return { text: art || "none" };
  };
  const centre = (s: string) => {
    const pad = Math.max(0, VALUE_WIDTH - s.length);
    return " ".repeat(Math.floor(pad / 2)) + s + " ".repeat(Math.ceil(pad / 2));
  };

  // Beside the preview a row needs 4 (padding) + 14 (owl) + 4 (gap) + 28 (the
  // Quip row with twelve characters and its cursor). Narrower than that the
  // preview goes above the rows, and when the screen is too short for both
  // (the app gives a screen rows - 4 lines) the rows win.
  const room = termRows - 4;
  const stacked = columns < 50;
  const showPreview = !stacked || room >= 5 + ROWS.length;
  const showNote = holidayToday && room >= (stacked && showPreview ? 5 : 0) + ROWS.length + 1;
  return (
    <Box flexDirection="column" paddingX={2}>
      <Box flexDirection={stacked ? "column" : "row"}>
        {showPreview ? <Box width={14} flexShrink={0} marginRight={stacked ? 0 : 4}><OwlArt design={draft} /></Box> : null}
        <Box flexDirection="column" flexShrink={0}>
          {ROWS.map((r, i) => {
            const on = i === row;
            const v = r.key === "quip" ? null : value(r.key);
            return (
              <Box key={r.key}>
                <Text color={theme.accent}>{on ? "> " : "  "}</Text>
                <Text bold={on}>{r.label.padEnd(LABEL_WIDTH)}</Text>
                <Text>{"  "}</Text>
                {v ? (
                  <>
                    <Text dimColor>{"< "}</Text>
                    <Text color={v.color} dimColor={v.text === "none"}>{centre(v.text)}</Text>
                    <Text dimColor>{" >"}</Text>
                  </>
                ) : (
                  <Text>{draft.quip}{on ? "_" : ""}</Text>
                )}
              </Box>
            );
          })}
        </Box>
      </Box>
      {showNote ? <Text dimColor wrap="truncate-end">A holiday owl is visiting Settings today. Yours is back tomorrow.</Text> : null}
    </Box>
  );
}
