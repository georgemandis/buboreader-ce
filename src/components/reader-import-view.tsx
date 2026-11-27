import React, { useState } from "react";
import { Box, Text, useInput } from "ink";
import { Database } from "bun:sqlite";
import { useTheme } from "../theme/context";
import { useChrome, type Hint } from "./chrome";
import { LineInput } from "./line-input";
import { isBack } from "../input/keys";
import { isMouseReport } from "../input/mouse";
import { importFromReader, readerImportSummary, type ReaderSource } from "../imports/reader";
import { ImportAuthError, ImportServiceError } from "../imports/errors";
import { feedbinSource } from "../imports/feedbin";
import { greaderSource, GREADER_SERVICES } from "../imports/greader";
import { minifluxSource } from "../imports/miniflux";
import type { FetchResult } from "../feeds/fetcher";
import { LOCAL_CONTEXT, type SessionContext } from "../edition/context";

// Feeds → i: bring feeds and stars over from another reader. The reader picks
// the service, fills in what it needs, and the import runs. What they typed is
// held only in this component's state, handed to the service's client, and
// dropped when the view closes: never stored, logged or shown back.

interface Field { key: "base" | "username" | "password"; label: string; placeholder?: string; secret?: boolean }
export interface ServiceChoice { key: string; name: string; note: string; fields: Field[] }

export const SERVICES: ServiceChoice[] = [
  { key: "feedbin", name: "Feedbin", note: "Your Feedbin email and password.", fields: [{ key: "username", label: "Email" }, { key: "password", label: "Password", secret: true }] },
  { key: "freshrss", name: "FreshRSS", note: "Your server, username, and the API password from Profile (whoever runs it must allow API access).", fields: [{ key: "base", label: "Server address", placeholder: "https://rss.example.com/api/greader.php" }, { key: "username", label: "Username" }, { key: "password", label: "API password", secret: true }] },
  { key: "miniflux", name: "Miniflux", note: "Your server and an API key from Settings → API Keys.", fields: [{ key: "base", label: "Server address", placeholder: "https://reader.example.com" }, { key: "password", label: "API key", secret: true }] },
  { key: "theoldreader", name: "The Old Reader", note: "Your email and password (set one first if you sign in with Google or Facebook).", fields: [{ key: "username", label: "Email" }, { key: "password", label: "Password", secret: true }] },
  { key: "bazqux", name: "BazQux Reader", note: "Your BazQux email and password.", fields: [{ key: "username", label: "Email" }, { key: "password", label: "Password", secret: true }] },
];

type Source = ReaderSource & { check(): Promise<void> };

/** The client for a service, from what the reader typed. */
export function sourceFor(key: string, f: Record<string, string>): Source {
  switch (key) {
    case "feedbin": return feedbinSource({ email: f.username ?? "", password: f.password ?? "" });
    case "freshrss": return greaderSource({ service: GREADER_SERVICES.freshrss, base: f.base, username: f.username ?? "", password: f.password ?? "" });
    case "theoldreader": return greaderSource({ service: GREADER_SERVICES.theoldreader, username: f.username ?? "", password: f.password ?? "" });
    case "bazqux": return greaderSource({ service: GREADER_SERVICES.bazqux, username: f.username ?? "", password: f.password ?? "" });
    case "miniflux": return minifluxSource({ base: f.base ?? "", apiKey: f.password ?? "" });
  }
  throw new ImportServiceError("That service is not one Bubo can import from.");
}

interface Props {
  db: Database;
  userId: string;
  ctx?: SessionContext;
  onDone: () => void;
  /** Test seams. */
  makeSource?: (key: string, fields: Record<string, string>) => Source;
  fetcher?: (url: string) => Promise<FetchResult>;
}

type Stage = { at: "pick" } | { at: "form" } | { at: "running"; line: string } | { at: "done"; lines: string[] };

const PICK_HINTS: Hint[] = [{ key: "j/k", label: "move", priority: 1 }, { key: "Enter", label: "choose", priority: 1 }, { key: "Esc/u", label: "back", priority: 0 }];
const FORM_HINTS: Hint[] = [{ key: "Enter", label: "next", priority: 1 }, { key: "Tab", label: "next field", priority: 2 }, { key: "Esc", label: "back", priority: 0 }];
const DONE_HINTS: Hint[] = [{ key: "Enter", label: "done", priority: 0 }];

export function ReaderImportView({ db, userId, ctx = LOCAL_CONTEXT, onDone, makeSource = sourceFor, fetcher }: Props) {
  const theme = useTheme();
  const [stage, setStage] = useState<Stage>({ at: "pick" });
  const [choice, setChoice] = useState(0);
  const [field, setField] = useState(0);
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const svc = SERVICES[choice]!;

  useChrome({ breadcrumbs: ["Feeds", stage.at === "pick" ? "Import" : `Import from ${svc.name}`], hints: stage.at === "pick" ? PICK_HINTS : stage.at === "form" ? FORM_HINTS : stage.at === "done" ? DONE_HINTS : [] });

  const run = async (fields: Record<string, string>) => {
    setError(null);
    setStage({ at: "running", line: `Signing in to ${svc.name}…` });
    try {
      const source = makeSource(svc.key, fields);
      await source.check();
      const result = await importFromReader(db, userId, source, ctx, {
        fetcher,
        onStage: (s, detail) => setStage({ at: "running", line: s === "feeds" ? "Bringing your feeds…" : `Bringing your stars${detail ? `: ${Number(detail).toLocaleString("en-US")}` : "…"}` }),
        onProgress: (done, total) => setStage({ at: "running", line: `Fetching your feeds: ${done} of ${total}` }),
      });
      setValues({});   // the credentials go with the form
      setStage({ at: "done", lines: readerImportSummary(result).split("\n") });
    } catch (e) {
      const message = e instanceof ImportAuthError || e instanceof ImportServiceError ? e.message : "The import stopped with an unexpected error. Nothing was lost; try again.";
      setValues(v => ({ ...v, password: "" }));
      setField(Math.max(0, svc.fields.findIndex(f => f.secret)));
      setError(message);
      setStage({ at: "form" });
    }
  };

  useInput((input, key) => {
    if (isMouseReport(input)) return;
    if (stage.at === "pick") {
      if (isBack(input, key)) { onDone(); return; }
      if (input === "j" || key.downArrow) setChoice(i => Math.min(i + 1, SERVICES.length - 1));
      if (input === "k" || key.upArrow) setChoice(i => Math.max(i - 1, 0));
      if (key.return) { setValues({}); setField(0); setError(null); setStage({ at: "form" }); }
      return;
    }
    if (stage.at === "form") {
      if (key.escape) { setValues({}); setStage({ at: "pick" }); return; }
      if (key.tab) setField(i => (i + 1) % svc.fields.length);
      return;
    }
    if (stage.at === "done" && (key.return || isBack(input, key))) onDone();
  });

  if (stage.at === "pick") {
    return (
      <Box flexDirection="column" paddingX={2}>
        <Text>Bring your feeds and starred posts over from another reader.</Text>
        <Box flexDirection="column" marginY={1}>
          {SERVICES.map((s, i) => (
            <Text key={s.key} inverse={i === choice}>{i === choice ? " > " : "   "}{s.name.padEnd(16)}<Text dimColor>{s.note}</Text></Text>
          ))}
        </Box>
        <Text dimColor>What you type is used once to copy your feeds and stars, then forgotten. Never stored.</Text>
        <Text dimColor>Elsewhere (Feedly, Inoreader, NetNewsWire…)? Export OPML there and add its file or address here.</Text>
      </Box>
    );
  }
  if (stage.at === "running") return <Box paddingX={2}><Text>{stage.line}</Text></Box>;
  if (stage.at === "done") {
    return (
      <Box flexDirection="column" paddingX={2}>
        {stage.lines.map((l, i) => <Text key={i} color={i === 0 ? theme.success : undefined}>{l}</Text>)}
      </Box>
    );
  }
  return (
    <Box flexDirection="column" paddingX={2}>
      <Text dimColor>{svc.note}</Text>
      <Box flexDirection="column" marginY={1}>
        {svc.fields.map((f, i) => (
          <Box key={f.key}>
            <Text>{`${f.label}:`.padEnd(17)}</Text>
            <LineInput
              value={values[f.key] ?? ""}
              focus={i === field}
              mask={f.secret}
              placeholder={i === field ? f.placeholder : undefined}
              onChange={v => setValues(old => ({ ...old, [f.key]: v }))}
              onSubmit={() => {
                if (i < svc.fields.length - 1) { setField(i + 1); return; }
                const all = Object.fromEntries(svc.fields.map(x => [x.key, (values[x.key] ?? "").trim()]));
                if (svc.fields.some(x => !all[x.key])) { setError("Fill in every line first."); setField(svc.fields.findIndex(x => !all[x.key])); return; }
                void run(all);
              }}
            />
          </Box>
        ))}
      </Box>
      {error ? <Text color={theme.error}>{error}</Text> : <Text dimColor>Used once, then forgotten. Never stored.</Text>}
    </Box>
  );
}
