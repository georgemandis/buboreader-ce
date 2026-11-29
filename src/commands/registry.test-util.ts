/**
 * The `case "x":` labels of the first `switch` in the named function, at that
 * switch's own nesting depth (labels of switches nested in its cases are not
 * included). Read from source, so a test can compare a dispatcher to a registry.
 */
export function topLevelCaseLabels(source: string, functionName: string): string[] {
  const at = source.search(new RegExp(`function ${functionName}\\b`));
  if (at === -1) throw new Error(`no function ${functionName}`);
  const sw = source.indexOf("switch", at);
  const open = source.indexOf("{", sw);
  const labels: string[] = [];
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    if (ch === '"' || ch === "'" || ch === "`") {   // skip a string or template
      const quote = ch;
      for (i++; i < source.length && source[i] !== quote; i++) if (source[i] === "\\") i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") { i = source.indexOf("\n", i); if (i === -1) break; continue; }
    if (ch === "{") depth++;
    else if (ch === "}") { depth--; if (depth === 0) break; }
    else if (depth === 1 && source.startsWith("case ", i)) {
      const m = /^case "([^"]+)":/.exec(source.slice(i, i + 80));
      if (m) labels.push(m[1]);
    }
  }
  return labels;
}
