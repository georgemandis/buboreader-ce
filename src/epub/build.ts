import { zipSync, strToU8, type Zippable } from "fflate";
import { randomUUID } from "node:crypto";
import type { PostWithState } from "../types";
import { prepareChapter, renderChapterXhtml, escapeXml } from "./xhtml";
import { fetchImages, type EpubImage } from "./images";
import { SERVICE } from "../edition/identity";

interface ChapterEntry {
  post: PostWithState;
  id: string;
  file: string;
  xhtml: string;
}

const CONTAINER_XML = `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`;

export async function buildEpub(posts: PostWithState[], opts: { title: string }): Promise<Uint8Array> {
  const sorted = [...posts].sort(
    (a, b) => (a.feedTitle || "").localeCompare(b.feedTitle || "") || (a.pubDate || "").localeCompare(b.pubDate || "")
  );

  const prepared = sorted.map((post, i) => ({
    post,
    id: `ch${i + 1}`,
    file: `chapter-${i + 1}.xhtml`,
    chapter: prepareChapter(post.content || post.summary || "", post.link || SERVICE.fallbackBase),
  }));

  const images = await fetchImages(prepared.flatMap(p => p.chapter.imageUrls));
  const srcMap = new Map<string, string>();
  for (const [url, img] of images) srcMap.set(url, `images/${img.filename}`);

  const chapters: ChapterEntry[] = prepared.map(p => ({
    post: p.post,
    id: p.id,
    file: p.file,
    xhtml: renderChapterXhtml(
      p.chapter,
      p.post.title || "(untitled)",
      [p.post.feedTitle, p.post.pubDate?.slice(0, 10)].filter(Boolean).join(" · "),
      srcMap
    ),
  }));

  const uuid = randomUUID();
  const files: Zippable = {
    // Per the EPUB OCF spec: first entry, named "mimetype", stored uncompressed.
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(CONTAINER_XML),
    "OEBPS/content.opf": strToU8(contentOpf(uuid, opts.title, chapters, [...images.values()])),
    "OEBPS/nav.xhtml": strToU8(navXhtml(opts.title, chapters)),
    "OEBPS/toc.ncx": strToU8(tocNcx(uuid, opts.title, chapters)),
  };
  for (const c of chapters) files[`OEBPS/${c.file}`] = strToU8(c.xhtml);
  for (const img of images.values()) files[`OEBPS/images/${img.filename}`] = img.data;

  return zipSync(files);
}

function contentOpf(uuid: string, title: string, chapters: ChapterEntry[], images: EpubImage[]): string {
  const manifest = [
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`,
    ...chapters.map(c => `<item id="${c.id}" href="${c.file}" media-type="application/xhtml+xml"/>`),
    ...images.map((img, i) => `<item id="im${i + 1}" href="images/${img.filename}" media-type="${img.mediaType}"/>`),
  ].join("\n    ");
  const spine = chapters.map(c => `<itemref idref="${c.id}"/>`).join("\n    ");
  const modified = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  return `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:${uuid}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:language>en</dc:language>
    <dc:creator>Bubo Reader</dc:creator>
    <meta property="dcterms:modified">${modified}</meta>
  </metadata>
  <manifest>
    ${manifest}
  </manifest>
  <spine toc="ncx">
    ${spine}
  </spine>
</package>
`;
}

function navXhtml(title: string, chapters: ChapterEntry[]): string {
  const items = chapters
    .map(c => `<li><a href="${c.file}">${escapeXml(c.post.title || "(untitled)")}</a></li>`)
    .join("\n      ");
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>${escapeXml(title)}</title></head>
<body>
  <nav epub:type="toc">
    <h1>${escapeXml(title)}</h1>
    <ol>
      ${items}
    </ol>
  </nav>
</body>
</html>
`;
}

function tocNcx(uuid: string, title: string, chapters: ChapterEntry[]): string {
  const points = chapters
    .map((c, i) => `<navPoint id="${c.id}" playOrder="${i + 1}">
      <navLabel><text>${escapeXml(c.post.title || "(untitled)")}</text></navLabel>
      <content src="${c.file}"/>
    </navPoint>`)
    .join("\n    ");
  return `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="urn:uuid:${uuid}"/></head>
  <docTitle><text>${escapeXml(title)}</text></docTitle>
  <navMap>
    ${points}
  </navMap>
</ncx>
`;
}
