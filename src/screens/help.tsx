import React, { useState } from "react";
import { Box, Text, useInput } from "ink";
import helpMd from "../help/help.md" with { type: "text" };
import { helpExtras, type HelpExtras } from "../edition/shell";
import type { SessionContext } from "../edition/context";
import { remoteCommand } from "../edition/identity";
import { ContentRenderer } from "../render/content";
import { useTerminalSize } from "../hooks/use-terminal-size";
import { isMouseReport } from "../input/mouse";
import { useChrome } from "../components/chrome";
import { isHalfDown, isHalfUp } from "../input/keys";

const HELP_CHROME = { breadcrumbs: ["Help"], hints: [{ key: "j/k", label: "scroll", priority: 1 }, { key: "^d/^u", label: "½ page", priority: 7 }, { key: "g/G", label: "top/end", priority: 7 }, { key: "Esc/u", label: "back", priority: 0 }] };

/** The shared help with the edition's words in its slots, then the edition's own sections. */
export function helpMarkdown(extras: HelpExtras = { slots: {}, sections: "" }): string {
  const shared = helpMd.replace(/\{\{([a-z-]+)\}\}/g, (_, name: string) => (name === "connect" ? remoteCommand() : extras.slots[name] ?? ""));
  return extras.sections ? `${shared.trim()}\n\n${extras.sections.trim()}\n` : `${shared.trim()}\n`;
}

export function HelpScreen({ ctx, onBack }: { ctx: SessionContext; onBack: () => void }) {
  return <MarkdownPage markdown={helpMarkdown(helpExtras(ctx))} breadcrumbs={["Help"]} onBack={onBack} />;
}

/** A page of markdown that scrolls: Help, and What's new in Settings. */
export function MarkdownPage({ markdown, breadcrumbs, onBack }: { markdown: string; breadcrumbs: string[]; onBack: () => void }) {
  const { columns, rows } = useTerminalSize();
  const [offset, setOffset] = useState(0);
  const height = Math.max(3, rows - 4);
  useChrome({ ...HELP_CHROME, breadcrumbs });
  useInput((input, key) => {
    if (isMouseReport(input)) return;
    if (key.escape || input === "q" || input === "u") { onBack(); return; }
    if (input === "j" || key.downArrow) setOffset(o => o + 1);
    if (input === "k" || key.upArrow) setOffset(o => Math.max(0, o - 1));
    if (isHalfDown(input, key)) setOffset(o => o + Math.floor(height / 2));
    if (isHalfUp(input, key)) setOffset(o => Math.max(0, o - Math.floor(height / 2)));
    if (input === "g") setOffset(0);
    if (input === "G") setOffset(99999);
  });
  return (
    <Box flexDirection="column" paddingX={2}>
      <ContentRenderer markdown={markdown} width={Math.max(20, columns - 4)} height={height} scrollOffset={offset} onClampedOffset={setOffset} />
    </Box>
  );
}
