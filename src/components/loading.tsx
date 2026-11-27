import React, { type ReactNode, useEffect, useRef, useState, memo } from "react";
import { Box, Newline, Text, useInput, useStdout } from "ink";
import { PROBE_SEQUENCE, parseProbeReplies, chooseProtocol } from "../images/terminal-caps";
import { useProtocolStore } from "../images/protocol-context";
import { useTheme } from "../theme/context";
import { useTerminalSize } from "../hooks/use-terminal-size";

const TITLE_ART = [
  "█▄▄ █ █ █▄▄ █▀█   █▀█ █▀▀ ▄▀█ █▀▄ █▀▀ █▀█",
  "█▄█ █▄█ █▄█ █▄█   █▀▄ ██▄ █▀█ █▄▀ ██▄ █▀▄",
];

import { VERSION } from "../version.js";

const BlinkingCursor = memo(function BlinkingCursor() {
  const [show, setShow] = useState(true);
  useEffect(() => {
    const blink = setInterval(() => setShow((v) => !v), 530);
    return () => clearInterval(blink);
  }, []);
  return <Text color={useTheme().cursor}>{show ? "\u2588" : " "}</Text>;
});

// How long the opening screen stays up. Long enough to read it, and never
// shorter than the terminal probe below (400 ms). Tests shorten it (test/preload.ts).
let splashMs = 2000;
export function setSplashMs(ms: number): void { splashMs = Math.max(450, ms); }

interface LoadingProps {
  onDone: () => void;
  children?: ReactNode;
}

export function Loading({ onDone, children }: LoadingProps) {
  const theme = useTheme();
  const protocolStore = useProtocolStore();
  const { rows, columns: cols } = useTerminalSize();

  // Probe the terminal for image protocols while no key handlers are mounted.
  // Replies come back through useInput as plain fragments.
  const { stdout } = useStdout();
  const probe = useRef({ buf: "", done: false });
  const finishProbe = () => {
    if (probe.current.done) return;
    probe.current.done = true;
    protocolStore.set(chooseProtocol(parseProbeReplies(probe.current.buf), protocolStore.env()));
  };
  useInput((input) => {
    if (probe.current.done) return;
    probe.current.buf += input;
    if (/\[\?[\d;]*c/.test(probe.current.buf)) finishProbe(); // DA1 reply ends the probe
  });
  useEffect(() => {
    if (stdout?.isTTY) stdout.write(PROBE_SEQUENCE);
    const t = setTimeout(finishProbe, 400);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      onDone();
    }, splashMs);

    return () => {
      clearTimeout(timer);
    };
  }, [onDone]);

  return (
    <Box
      flexDirection="column"
      height={rows}
      width={cols}
      alignItems="center"
      justifyContent="center"
    >
      {TITLE_ART.map((line, i) => <Text key={i} color={theme.title}>{line}</Text>)}
      <Text>
        <Newline />
        <Text dimColor>v{VERSION}</Text>
        <Text></Text>
        <BlinkingCursor />
      </Text>
      <Box marginTop={1} flexDirection="column" alignItems="center">
        <Text dimColor>An irrationally minimal RSS reader for the terminal.</Text>
        <Text dimColor>A Less Software product by George Mandis</Text>
      </Box>
      {children}
    </Box>
  );
}
