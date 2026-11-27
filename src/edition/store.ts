import { Database } from "bun:sqlite";

// Bubo Reader CE keeps nothing in the database beyond the readers' own
// things, so there is nothing extra to stamp or to forget.

export function stampConnection(_db: Database, _userId: string, _sshUser: string | null, _sshIp: string | null): void {}
export function forgetItems(_db: Database, _itemIds: string, _params: (string | number)[] = []): void {}
export function forgetFeeds(_db: Database, _feedIds: string, _params: (string | number)[] = []): void {}
