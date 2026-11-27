import React from "react";
import { Box, Text } from "ink";
import stringWidth from "string-width";
import { useTerminalSize } from "../hooks/use-terminal-size";
import { useTheme } from "../theme/context";
import { fitHints, type Hint } from "./chrome";
import { VERSION } from "../version";

interface FooterProps {
  hints: Hint[];
  dividerAt?: number;
  activePane?: "left" | "right";
}

const CREDIT = `Bubo Reader v${VERSION} by Less Software`;

// The footer is always exactly two rows: a rule and one line of key hints.
// Hints that do not fit are dropped whole by priority (fitHints), and the
// credit only appears when it fits, so the footer can never push the frame
// taller than the terminal.
export function Footer({ hints, dividerAt, activePane }: FooterProps) {
  const { columns: cols } = useTerminalSize();
  const theme = useTheme();
  const keys = fitHints(hints, cols);

  const hintsWidth = keys.reduce((w, k, i) => w + stringWidth(`${k.key} ${k.label}`) + (i > 0 ? 2 : 0), 0);
  const showCredit = hintsWidth + 2 + stringWidth(CREDIT) + 2 <= cols; // paddingX=1 each side

  const content = (
    <Box paddingX={1} height={1} justifyContent="space-between">
      <Text wrap="truncate-end">
        {keys.map((k, i) => (
          <Text key={i}>
            {i > 0 ? "  " : ""}
            <Text bold color={theme.accent}>{k.key}</Text>
            <Text dimColor> {k.label}</Text>
          </Text>
        ))}
      </Text>
      {showCredit && <Text dimColor>{CREDIT}</Text>}
    </Box>
  );

  if (!dividerAt) {
    return (
      <Box flexDirection="column" height={2} overflowY="hidden">
        <Text wrap="truncate" color={theme.rule}>{"─".repeat(cols)}</Text>
        {content}
      </Box>
    );
  }

  const leftActive = activePane === "left";
  const leftChar = leftActive ? "━" : "─";
  const rightChar = leftActive ? "─" : "━";
  const junction = leftActive ? "┵" : "┶";
  const leftColor = leftActive ? theme.accent : theme.rule;
  const rightColor = leftActive ? theme.rule : theme.accent;

  return (
    <Box flexDirection="column" height={2} overflowY="hidden">
      <Text wrap="truncate">
        <Text color={leftColor}>{leftChar.repeat(dividerAt)}</Text>
        <Text color={theme.rule}>{junction}</Text>
        <Text color={rightColor}>{rightChar.repeat(Math.max(0, cols - dividerAt - 1))}</Text>
      </Text>
      {content}
    </Box>
  );
}
