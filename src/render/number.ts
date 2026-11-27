/** A count for people: 12,345. Always en-US grouping, so a frame reads the same on every server. */
export const count = (n: number): string => Math.round(n).toLocaleString("en-US");
