/** "1 line", "2 posts", "3 entries". */
export const plural = (n: number, one: string, many = one + "s"): string => `${n} ${n === 1 ? one : many}`;
