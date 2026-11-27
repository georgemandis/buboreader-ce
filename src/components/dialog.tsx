import React from "react";
import { useTheme } from "../theme/context";
import { Box, Text, useInput } from "ink";
import { useChrome } from "./chrome";

const DIALOG_HINTS = [{ key: "y", label: "yes", priority: 0 }, { key: "n", label: "no", priority: 0 }];

interface DialogProps {
  title: string;
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function Dialog({ title, message, onConfirm, onCancel }: DialogProps) {
  useChrome({ hints: DIALOG_HINTS });
  useInput((input, key) => {
    if (input === "y" || input === "Y") onConfirm();
    if (input === "n" || input === "N" || key.escape) onCancel();
  });

  const theme = useTheme();
  // alignSelf keeps the box its natural height inside a row container (a
  // stretched dialog is a 28-row frame around three lines of text).
  return (
    <Box flexDirection="column" alignSelf="flex-start" borderStyle="round" borderColor={theme.title} paddingX={2} paddingY={1}>
      <Text bold color={theme.title}>{title}</Text>
      <Text>{message}</Text>
    </Box>
  );
}
