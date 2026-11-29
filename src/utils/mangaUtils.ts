import Manga from "../types/manga";

function toChapterNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/** Return the chapter to compare against when a chapter is read on a site. */
export function getStoredChapterForSource(
  manga: Manga,
  sourceKey: string,
): number | null {
  const sources = manga?.sources || {};
  if (sourceKey && sources[sourceKey]) {
    // An existing source owns its own reading progress. Missing progress on
    // that source means chapter zero, rather than borrowing another source's.
    return toChapterNumber(sources[sourceKey].chapter) ?? 0;
  }
  for (const key of [manga?.current_source, "any"]) {
    if (!key) continue;
    const chapter = toChapterNumber(sources[key]?.chapter);
    if (chapter !== null) return chapter;
  }
  return toChapterNumber(manga?.chapter);
}

/**
 * Single source of truth for whether a series is unread.
 *
 * Read status follows the currently selected source. When that source has no
 * chapter recorded (common for sources that have never been read), fall back
 * to the aggregated "any" source and finally to the top-level chapter values.
 * The stored `read` flag is deprecated and intentionally ignored so a stale
 * flag can no longer hide (or invent) unread chapters.
 */
export function isMangaUnread(manga: Manga): boolean {
  const sources = manga?.sources || {};
  const sourceKeys = [manga?.current_source, "any"];
  for (const key of sourceKeys) {
    if (!key) continue;
    const source = sources[key];
    if (!source) continue;
    const chapter = toChapterNumber(source.chapter);
    const latest = toChapterNumber(source.latest);
    if (chapter !== null && latest !== null) {
      return chapter < latest;
    }
  }
  const chapter = toChapterNumber(manga?.chapter);
  const latest = toChapterNumber(manga?.latest);
  if (chapter !== null && latest !== null) {
    return chapter < latest;
  }
  return false;
}

export function getNextChapterUrl(
  old_chapters: Record<string, { latest_link: string }>,
  chapterNum: number,
  link: string,
  latest: string,
): string {
  const target = chapterNum + 1;
  if (old_chapters && Object.keys(old_chapters).length > 0) {
    const availableChapters = Object.keys(old_chapters)
      .map(Number)
      .filter((n) => !isNaN(n))
      .sort((a, b) => a - b)
      .map(String);
    if (availableChapters.length > 0) {
      const closest =
        availableChapters.find((ch) => +ch >= target) ||
        availableChapters[availableChapters.length - 1];
      return old_chapters[String(closest)].latest_link;
    }
  }
  return link.replace(latest, String(target));
}
