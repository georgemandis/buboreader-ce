import type { Handler } from "./registry";

// What each core command runs, by its path ("completions install"). Loaded by
// the dispatcher alone (runnable.ts); each handler's own code is loaded when its
// command runs, never before.

const feeds = () => import("./handlers/feeds");
const guides = () => import("./handlers/guides");
const subscriptions = () => import("./handlers/subscriptions");
const exporting = () => import("./handlers/exports");
const reading = () => import("../agent/commands");
const completions = () => import("./completions");
const help = () => import("./help");
const lazy = <M>(load: () => Promise<M>, pick: (m: M) => Handler): Handler => async inv => pick(await load())(inv);

export const CORE_HANDLERS: Record<string, Handler> = {
  "add": lazy(subscriptions, m => m.runAdd),
  "remove": lazy(subscriptions, m => m.runRemove),
  "list": lazy(feeds, m => m.runList),
  "update": lazy(subscriptions, m => m.runUpdate),
  "import": lazy(subscriptions, m => m.runImport),
  "export": lazy(feeds, m => m.runExport),
  "epub": lazy(exporting, m => m.runEpub),
  "html": lazy(exporting, m => m.runHtml),
  "crosspoint": lazy(exporting, m => m.runCrosspoint),
  "search": lazy(reading, m => m.runSearchCommand),
  "posts": lazy(reading, m => m.runPosts),
  "read": lazy(reading, m => m.runRead),
  "mark": lazy(reading, m => m.runMark),
  "star": lazy(reading, m => m.runStar),
  "stats": lazy(feeds, m => m.runStats),
  "whatsnew": lazy(guides, m => m.runWhatsnew),
  "agents": lazy(guides, m => m.runAgents),
  "help": lazy(help, m => m.runHelp),
  "completions": lazy(completions, m => m.runCompletions),
  "completions install": lazy(completions, m => m.runCompletionsInstall),
};
