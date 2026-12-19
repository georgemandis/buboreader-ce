import React, { useEffect, useRef, useState } from "react";
import { Text, useInput } from "ink";
import { editLine } from "../input/line-edit";
import { isMouseReport } from "../input/mouse";

// The one text field. Its editing is input/line-edit.ts (arrows, Ctrl-A/E,
// word jumps, kill keys); this draws the line with a block cursor wherever it
// is, and an optional dim suggestion after it when the cursor is at the end.

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** The whole character (grapheme) that starts at or covers code unit `i`. */
function graphemeAt(value: string, i: number): string {
  for (const { segment, index } of graphemes.segment(value)) if (i < index + segment.length) return segment;
  return value[i] ?? "";
}

/** A line with its cursor drawn. Screens that own their key handling (the / filters) render with this. */
export function LineText({ value, cursor, showCursor = true, ghost }: { value: string; cursor: number; showCursor?: boolean; ghost?: string | null }) {
  const c = Math.max(0, Math.min(cursor, value.length));
  if (!showCursor) return <Text>{value}</Text>;
  const atEnd = c >= value.length;
  // The cursor's cell is the whole character under it (an emoji is two code units, a flag four), never half of one.
  const under = atEnd ? " " : (graphemeAt(value, c));
  return (
    <Text>
      {value.slice(0, c)}
      <Text inverse>{atEnd ? " " : under}</Text>
      {atEnd ? null : value.slice(c + under.length)}
      {atEnd && ghost ? <Text dimColor>{ghost}</Text> : null}
    </Text>
  );
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: (value: string) => void;
  focus?: boolean;
  placeholder?: string;
  /** Longest value accepted. */
  max?: number;
  /** A dim completion shown after the cursor when it sits at the end. */
  ghost?: string | null;
  /** Show a dot for each character (a password). */
  mask?: boolean;
}

/** A drop-in for ink-text-input with a real cursor and readline keys. */
export function LineInput({ value, onChange, onSubmit, focus = true, placeholder, max, ghost, mask = false }: Props) {
  const [cursor, setCursor] = useState(value.length);
  // A value we did not produce (a Tab completion, a prefilled draft, a reset) puts the cursor at its end.
  const ours = useRef(value);
  useEffect(() => { if (value !== ours.current) { ours.current = value; setCursor(value.length); } }, [value]);

  useInput((input, key) => {
    if (isMouseReport(input)) return;
    if (key.return) { onSubmit?.(value); return; }
    const r = editLine({ value, cursor }, input, key, { max });
    if (!r.handled) return;
    setCursor(r.cursor);
    if (r.value !== value) { ours.current = r.value; onChange(r.value); }
  }, { isActive: focus });

  if (!value && placeholder) return <Text>{focus ? <Text inverse> </Text> : null}<Text dimColor>{placeholder}</Text></Text>;
  return <LineText value={mask ? "•".repeat([...value].length) : value} cursor={cursor} showCursor={focus} ghost={mask ? null : ghost} />;
}

export default LineInput;
