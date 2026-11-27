import { test, expect } from "bun:test";
import { classifyFailure, hostOf } from "./failure-kind";

const cases: [string, number | null, string][] = [
  ["HTTP 404", 404, "gone"], ["HTTP 410", 410, "gone"],
  ["HTTP 401", 401, "blocked"], ["HTTP 403", 403, "blocked"],
  ["HTTP 429", 429, "rate_limited"],
  ["HTTP 500", 500, "server_error"], ["HTTP 503", 503, "server_error"],
  ["HTTP 418", 418, "http_other"],
  ["Unable to connect. Is the computer able to access the url?", null, "refused"],
  ["getaddrinfo ENOTFOUND nope.invalid", null, "dns"],
  ["The operation timed out.", null, "timeout"],
  ["unable to verify the first certificate", null, "tls"],
  ["certificate has expired", null, "tls"],
  ["Too many redirects", null, "redirect"],
  ["Non-whitespace before first tag.\nLine: 0", null, "not_feed"],
  ["Feed not recognized as RSS 1 or 2.", null, "not_feed"],
  ["ECONNREFUSED", null, "refused"], ["ECONNRESET", null, "refused"],
  ["something new", null, "other"],
];
for (const [error, status, kind] of cases) {
  test(`classifies ${JSON.stringify(error)} as ${kind}`, () => expect(classifyFailure({ error, status })).toBe(kind));
}
test("a status string without a status number still classifies by the number in it", () => {
  expect(classifyFailure({ error: "HTTP 404", status: null })).toBe("gone");
});
test("no error is no kind", () => expect(classifyFailure({ error: null, status: 200 })).toBeNull());
test("hostOf lower-cases and tolerates junk", () => {
  expect(hostOf("https://Example.COM/feed.xml")).toBe("example.com");
  expect(hostOf("not a url")).toBe("");
});
