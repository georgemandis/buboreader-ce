import { notesText } from "../../release-notes";
import { agentGuide } from "../../agent/guide";
import type { Invocation } from "../registry";

// whatsnew and agents: text about the reader rather than the reader's data.

export const runWhatsnew = ({ flags }: Invocation): string => notesText(flags["--all"] ? Infinity : 5);

export const runAgents = ({ db, userId, ctx }: Invocation): string => agentGuide(db, userId, ctx);
