import React, { useRef } from "react";
import { Box, Text, type DOMElement } from "ink";
import { useClickable } from "../input/mouse-context";
import { useTerminalSize } from "../hooks/use-terminal-size";
import { useTheme } from "../theme/context";

interface HeaderProps {
  breadcrumbs?: string[];
  /** Home: a dim summary after the title instead of breadcrumbs. */
  summary?: string;
  dividerAt?: number;
  activePane?: "left" | "right";
  onTitleClick?: () => void;
  /** Right-aligned, never truncated: the drain countdown ("Updating to 0.17.0 in 0:42"). */
  status?: string;
}

export function Header({ breadcrumbs = [], summary, dividerAt, activePane, onTitleClick, status }: HeaderProps) {
  const { columns: cols } = useTerminalSize();
  const theme = useTheme();
  // Mouse: clicking "Bubo Reader" goes home (the breadcrumbs are not a target).
  const titleRef = useRef<DOMElement>(null);
  useClickable(titleRef, { onClick: () => onTitleClick?.() });

  // Exactly two rows: title line (truncated, never wrapped) and a rule.
  const title = (
    <Box paddingX={1} height={1}>
      <Box ref={titleRef} flexShrink={0}>
        <Text bold color={theme.title}>Bubo Reader</Text>
      </Box>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        {breadcrumbs.length > 0 ? (
          <Text wrap="truncate-end" dimColor> / {breadcrumbs.join(" / ")}</Text>
        ) : summary ? (
          <Text wrap="truncate-end" dimColor>   {summary}</Text>
        ) : null}
      </Box>
      {status ? (
        <Box flexShrink={0} marginLeft={1}>
          <Text bold color={theme.error}> {status} </Text>
        </Box>
      ) : null}
    </Box>
  );

  if (!dividerAt) {
    return (
      <Box flexDirection="column" height={2} overflowY="hidden">
        {title}
        <Text wrap="truncate" color={theme.rule}>{"─".repeat(cols)}</Text>
      </Box>
    );
  }

  // ━ bold, ─ thin
  // ┭ = bold-left + thin-right + thin-down
  // ┮ = thin-left + bold-right + thin-down
  const leftActive = activePane === "left";
  const leftChar = leftActive ? "━" : "─";
  const rightChar = leftActive ? "─" : "━";
  const junction = leftActive ? "┭" : "┮";
  const leftColor = leftActive ? theme.accent : theme.rule;
  const rightColor = leftActive ? theme.rule : theme.accent;

  return (
    <Box flexDirection="column" height={2} overflowY="hidden">
      {title}
      <Text wrap="truncate">
        <Text color={leftColor}>{leftChar.repeat(dividerAt)}</Text>
        <Text color={theme.rule}>{junction}</Text>
        <Text color={rightColor}>{rightChar.repeat(Math.max(0, cols - dividerAt - 1))}</Text>
      </Text>
    </Box>
  );
}
