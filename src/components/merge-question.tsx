import React, { useState } from "react";
import { Box, Text, useInput } from "ink";
import { useTheme } from "../theme/context";
import { useChrome, type Hint } from "./chrome";
import { isMouseReport } from "../input/mouse";
import type { MergeChoice } from "../edition/accounts";

// Asked when a key with feeds of its own is connected to an account that
// already has feeds. Nothing changes until the reader has chosen, and the
// one choice that replaces feeds on their other computers asks once more.

const HINTS: Hint[] = [{ key: "1/2/3", label: "choose", priority: 1 }, { key: "Esc", label: "later", priority: 0 }];
const SURE_HINTS: Hint[] = [{ key: "y", label: "yes", priority: 1 }, { key: "n", label: "no", priority: 0 }];

export function MergeQuestion({ onAnswer, onLater }: { onAnswer: (choice: MergeChoice) => void; onLater: () => void }) {
  const theme = useTheme();
  // Both choices that throw feeds away ask once more: this screen can appear while the reader is mid-keystroke on another.
  const [sure, setSure] = useState<null | "keep-account" | "keep-key">(null);
  useChrome({ breadcrumbs: ["Your account"], hints: sure ? SURE_HINTS : HINTS });

  useInput((input, key) => {
    if (isMouseReport(input)) return;
    if (sure) {
      if (input === "y") onAnswer(sure); else if (input === "n" || key.escape) setSure(null);
      return;
    }
    if (input === "1") onAnswer("merge");
    else if (input === "2") setSure("keep-account");
    else if (input === "3") setSure("keep-key");
    else if (key.escape) onLater();
  });

  if (sure) {
    return (
      <Box flexDirection="column" paddingX={2} paddingY={1}>
        <Text color={theme.error}>{sure === "keep-key" ? "This replaces the feeds on every computer that uses your account. Are you sure?" : "This drops the feeds, stars and saved searches this key has. Are you sure?"}</Text>
        <Text dimColor>{sure === "keep-key" ? "y replaces them with this key's. n goes back." : "y drops them and opens your account's. n goes back."}</Text>
      </Box>
    );
  }
  return (
    <Box flexDirection="column" paddingX={2} paddingY={1}>
      <Text color={theme.accent}>This key has its own feeds, and so does your Less Software account.</Text>
      <Box flexDirection="column" marginY={1}>
        <Text>  1  Merge them (recommended)</Text>
        <Text>  2  Keep the account's; drop this key's</Text>
        <Text>  3  Keep this key's; replace the account's</Text>
      </Box>
      <Text dimColor>Nothing changes until you choose. Esc decides later; you will be asked again.</Text>
    </Box>
  );
}
