export interface FeedItem {
  id: number;
  feedId: number;
  guid: string;
  title: string;
  link: string;
  content: string;
  summary: string;
  pubDate: string;
  author: string;
  imageUrl: string | null;
}

export interface Feed {
  id: number;
  url: string;
  title: string;
  siteUrl: string | null;
  lastFetched: string | null;
  lastError: string | null;
}

export interface Subscription {
  id: number;
  userId: string;
  feedId: number;
  category: string;
  addedAt: string;
}

export interface PostWithState extends FeedItem {
  read: number;   // 0 or 1 from SQLite
  starred: number; // 0 or 1 from SQLite
  feedTitle: string;
  category: string;
  /** List rows only, and only for a post with no title: the start of its text (HTML, cut short). */
  excerpt?: string;
}

export interface AppConfig {
  dbPath: string;
  userId: string;
}
