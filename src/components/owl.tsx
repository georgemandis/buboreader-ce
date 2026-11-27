import React from "react";
import { Box, Text } from "ink";
import { Database } from "bun:sqlite";
import { useTheme } from "../theme/context";
import { getUserSetting, setUserSetting } from "../db/queries";
import { parseDesign, serializeDesign, designParts, type OwlDesign, type OwlColor } from "./owl-design";

// Decorative Settings owl. Free accounts get the sleepy plain owl; supporters
// design their own (owl-design.ts, persisted in user_settings as "owl"). The
// three named variants are the owls supporters could pick before the designer.

/** Something the owl wears for a day: art in place of the owl, a name under it, and where the name links. */
export type OwlCostume = { id: string; name: string[]; art: string[]; link: string };

export type OwlVariant = "classic" | "nightjar" | "snowy";
export const OWL_VARIANTS: OwlVariant[] = ["classic", "nightjar", "snowy"];

const ART: Record<"plain" | OwlVariant, string[]> = {
  plain: [
    "  ,___,",
    "  [-_-]",
    "  /)v )",
    '  -"-"-',
    "   zzz",
  ],
  classic: [
    "  ,___,",
    "  [O.O]  <3",
    "  /)v )",
    '  -"-"-',
    "   hoot",
  ],
  nightjar: [
    "  ^^^^^",
    "  [0.0]",
    "  /)v )",
    '  -"-"-',
    "  night",
  ],
  snowy: [
    "  ,^_^,",
    "  [o.o]  <3",
    "  /)v )",
    '  -"-"-',
    "  snowy",
  ],
};

export function owlLines(kind: "plain" | OwlVariant): string[] {
  return ART[kind];
}

export function readOwl(db: Database, userId: string): OwlDesign {
  return parseDesign(getUserSetting(db, userId, "owl"));
}

/** Lines the owl box needs: the everyday owl, or a holiday's art plus its name. */
export function owlBoxHeight(holiday: OwlCostume | null): number {
  return holiday ? holiday.art.length + holiday.name.length : ART.plain.length;
}

export function saveOwl(db: Database, userId: string, d: OwlDesign): void {
  setUserSetting(db, userId, "owl", serializeDesign(d));
}

/** A design drawn in its own colours. No holiday logic: the designer previews with this. */
export function OwlArt({ design }: { design: OwlDesign }) {
  const theme = useTheme();
  const ink = (c: OwlColor) => (c === "theme" ? theme.accent : c);
  const { lines, prop } = designParts(design);
  return (
    <Box flexDirection="column">
      {lines.map((line, i) => (
        // Siblings, not nested: a prop in the theme colour must not inherit the owl's.
        <Box key={i}>
          <Text color={ink(design.color)}>{line || " "}</Text>
          {i === 1 && prop ? <Text color={ink(design.propColor)}>{"  "}{prop}</Text> : null}
        </Box>
      ))}
    </Box>
  );
}

// On a holiday the holiday owl visits in place of everyone's owl, a supporter's
// design included: its art, then its name as a link (the same OSC 8 form as
// the About box). The indent stays outside the link so only the words are
// clickable.
export function Owl({ kind, holiday = null }: { kind: "plain" | OwlVariant | OwlDesign; holiday?: OwlCostume | null }) {
  const theme = useTheme();
  if (holiday) {
    return (
      <Box flexDirection="column">
        {holiday.art.map((line, i) => <Text key={i} color={theme.accent} wrap="truncate">{line}</Text>)}
        {holiday.name.map((line, i) => {
          const words = line.trimStart();
          const indent = line.slice(0, line.length - words.length);
          return <Text key={`n${i}`} wrap="truncate">{indent}{`\x1b]8;;${holiday.link}\x07`}{words}{"\x1b]8;;\x07"}</Text>;
        })}
      </Box>
    );
  }
  if (typeof kind !== "string") return <OwlArt design={kind} />;
  return (
    <Box flexDirection="column">
      {owlLines(kind).map((line, i) => <Text key={i} color={theme.accent}>{line}</Text>)}
    </Box>
  );
}
