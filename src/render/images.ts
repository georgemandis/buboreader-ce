// Image handling for article markdown.
//
// Feeds reference images with absolute, protocol-relative or page-relative
// URLs; relative ones only make sense against the post's own link.

export interface ArticleImage {
  alt: string;
  url: string;
  /** The image's title attribute or its <figcaption>, when the post had one. */
  caption?: string;
}

const IMAGE_RE = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"([^"]*)")?\s*\)/g;

export function resolveImageUrl(src: string, baseUrl: string): string {
  try {
    return new URL(src, baseUrl || undefined).toString();
  } catch {
    return src;
  }
}

export function extractImages(markdown: string, baseUrl: string): ArticleImage[] {
  const out: ArticleImage[] = [];
  for (const m of markdown.matchAll(IMAGE_RE)) {
    const caption = m[3]?.trim();
    out.push({ alt: m[1].trim(), url: resolveImageUrl(m[2], baseUrl), ...(caption ? { caption } : {}) });
  }
  return out;
}

// Replace markdown image syntax with a numbered placeholder line that keeps
// the alt text and the absolute URL. The number matches extractImages() order
// so the on-demand viewer can refer to "image 2".
export function replaceImagesWithPlaceholders(markdown: string, baseUrl: string): string {
  let n = 0;
  return markdown.replace(IMAGE_RE, (_m, alt: string, src: string) => {
    n++;
    const label = alt.trim().replace(/[\[\]]/g, "") ;
    const url = resolveImageUrl(src, baseUrl);
    return `\`[image ${n}${label ? `: ${label}` : ""}]\` ${url}`;
  });
}
