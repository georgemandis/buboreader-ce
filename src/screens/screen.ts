/** The reader's own screens, or the id of one the edition adds (edition/shell.tsx). */
export type Screen = "home" | "posts" | "starred" | "feeds" | "search" | "settings" | "help" | (string & {});

export interface HomeSelection { index: number; scroll: number; filter: string; postId?: number }
export const HOME_START: HomeSelection = { index: 0, scroll: 0, filter: "" };
