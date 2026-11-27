import { Database } from "bun:sqlite";
import { createHmac, randomBytes } from "crypto";

// Post ids as the command line prints them.
//
// A post's row id is shared by every account on the instance. Printing it
// would say how many posts the instance has ever stored, how fast that grows,
// and where one person's posts sit among everyone's. So the command line
// never shows a row id: it shows an eight-character token, which is the row
// id passed through a small keyed permutation. The server can turn a token
// back into the row id with no lookup table; nobody else can. The key is
// derived from a secret kept in the database (made the first time it is
// needed) and the account, so the same post has a different token for each
// account and one account's token means nothing to another.
//
// This hides numbering; it is not what protects a post. `getUserPost` is: a
// token that decodes to someone else's post is answered "not in your feeds".

const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";   // base32, lowercase: easy to read out, safe in a shell
const HALF_BITS = 20, HALF = 1 << HALF_BITS, HALF_MASK = HALF - 1;   // two 20-bit halves: row ids up to 2^40
const ROUNDS = 4;
const SECRET_KEY = "post_id_secret";

const secrets = new WeakMap<Database, string>();
function instanceSecret(db: Database): string {
  const cached = secrets.get(db);
  if (cached) return cached;
  let row = db.query("SELECT value FROM settings_global WHERE key = ?").get(SECRET_KEY) as { value: string } | null;
  if (!row) {
    db.run("INSERT OR IGNORE INTO settings_global (key, value) VALUES (?, ?)", [SECRET_KEY, randomBytes(32).toString("hex")]);
    row = db.query("SELECT value FROM settings_global WHERE key = ?").get(SECRET_KEY) as { value: string };   // re-read: another process may have won
  }
  secrets.set(db, row.value);
  return row.value;
}

const keys = new WeakMap<Database, Map<string, Buffer>>();
function accountKey(db: Database, userId: string): Buffer {
  let perDb = keys.get(db);
  if (!perDb) { perDb = new Map(); keys.set(db, perDb); }
  let key = perDb.get(userId);
  if (!key) { key = createHmac("sha256", instanceSecret(db)).update(`post-id:${userId}`).digest(); perDb.set(userId, key); }
  return key;
}

// The round function: 20 bits of HMAC over the round number and the other half.
const round = (key: Buffer, r: number, half: number): number => {
  const d = createHmac("sha256", key).update(`${r}:${half}`).digest();
  return ((d[0]! << 12) | (d[1]! << 4) | (d[2]! >> 4)) & HALF_MASK;
};

// A four-round Feistel network over 40 bits: a permutation of the row ids, different for every key.
function permute(key: Buffer, value: number, decrypt: boolean): number {
  let left = Math.floor(value / HALF), right = value % HALF;
  for (let i = 0; i < ROUNDS; i++) {
    const r = decrypt ? ROUNDS - 1 - i : i;
    if (decrypt) { const t = left; left = right ^ round(key, r, left); right = t; }
    else { const t = right; right = left ^ round(key, r, right); left = t; }
  }
  return left * HALF + right;
}

/** The token the command line shows for a post, for this account. */
export function encodePostId(db: Database, userId: string, id: number): string {
  let v = permute(accountKey(db, userId), id, false);
  let out = "";
  for (let i = 0; i < 8; i++) { out = ALPHABET[v % 32]! + out; v = Math.floor(v / 32); }
  return out;
}

/** The row id a token stands for, for this account; null when the text is not a token at all. */
export function decodePostId(db: Database, userId: string, token: string): number | null {
  if (!/^[a-z2-7]{8}$/.test(token)) return null;
  let v = 0;
  for (const ch of token) v = v * 32 + ALPHABET.indexOf(ch);
  return permute(accountKey(db, userId), v, true);
}
