import { getNextChapterUrl, getStoredChapterForSource, isMangaUnread } from './mangaUtils';
import type Manga from '../types/manga';

const makeManga = (overrides: Partial<Manga> = {}): Manga =>
  ({
    title: 'series',
    chapter: '1',
    latest: '5',
    read: false,
    current_source: 'any',
    link: '',
    domain: '',
    scansite: '',
    sources: {
      any: {
        url: '',
        chapter: '1',
        latest: '5',
        latest_link: '',
        time_updated: 0,
        old_chapters: {},
      },
    },
    ...overrides,
  }) as Manga;

describe('isMangaUnread', () => {
  it('compares the current source chapter against its latest', () => {
    const manga = makeManga({
      current_source: 'asura',
      sources: {
        any: {
          url: '',
          chapter: '1',
          latest: '5',
          latest_link: '',
          time_updated: 0,
          old_chapters: {},
        },
        asura: {
          url: '',
          chapter: '4',
          latest: '5',
          latest_link: '',
          time_updated: 0,
          old_chapters: {},
        },
      },
    });
    expect(isMangaUnread(manga)).toBe(true);
  });

  it('falls back to the any source when current source has no chapter', () => {
    const manga = makeManga({
      current_source: 'asura',
      read: false,
      sources: {
        any: {
          url: '',
          chapter: '1',
          latest: '5',
          latest_link: '',
          time_updated: 0,
          old_chapters: {},
        },
        asura: {
          url: '',
          latest: '5',
          latest_link: '',
          time_updated: 0,
          old_chapters: {},
        } as Manga['sources'][string],
      },
    });
    expect(isMangaUnread(manga)).toBe(true);
  });

  it('ignores the deprecated read flag and uses the top-level chapter', () => {
    const manga = makeManga({
      current_source: 'asura',
      read: true,
      sources: {
        asura: {
          url: '',
          latest: '5',
          latest_link: '',
          time_updated: 0,
          old_chapters: {},
        } as Manga['sources'][string],
      },
    });
    expect(isMangaUnread(manga)).toBe(true);
  });

  it('reports unread when the current source lags behind even if read is true', () => {
    const manga = makeManga({
      chapter: '129',
      latest: '129',
      read: true,
      current_source: 'asurascans',
      sources: {
        any: {
          url: '',
          chapter: '129',
          latest: '129',
          latest_link: '',
          time_updated: 0,
          old_chapters: {},
        },
        asurascans: {
          url: '',
          chapter: '128',
          latest: '129',
          latest_link: '',
          time_updated: 0,
          old_chapters: {},
        },
      },
    });
    expect(isMangaUnread(manga)).toBe(true);
  });

  it('reports read once the current source catches up', () => {
    const manga = makeManga({
      chapter: '129',
      latest: '129',
      read: false,
      current_source: 'asurascans',
      sources: {
        any: {
          url: '',
          chapter: '129',
          latest: '129',
          latest_link: '',
          time_updated: 0,
          old_chapters: {},
        },
        asurascans: {
          url: '',
          chapter: '129',
          latest: '129',
          latest_link: '',
          time_updated: 0,
          old_chapters: {},
        },
      },
    });
    expect(isMangaUnread(manga)).toBe(false);
  });

  it('treats a series caught up to latest as read', () => {
    const manga = makeManga({
      chapter: '5',
      latest: '5',
      read: false,
      sources: {
        any: {
          url: '',
          chapter: '5',
          latest: '5',
          latest_link: '',
          time_updated: 0,
          old_chapters: {},
        },
      },
    });
    expect(isMangaUnread(manga)).toBe(false);
  });
});

describe('getStoredChapterForSource', () => {
  it('uses the current site source even when current_source and top-level chapter are ahead', () => {
    const manga = makeManga({
      chapter: '129',
      current_source: 'asurascans',
      sources: {
        any: {
          url: '', chapter: '129', latest: '129', latest_link: '', time_updated: 0, old_chapters: {},
        },
        asurascans: {
          url: '', chapter: '128', latest: '129', latest_link: '', time_updated: 0, old_chapters: {},
        },
        vortex: {
          url: '', chapter: '129', latest: '129', latest_link: '', time_updated: 0, old_chapters: {},
        },
      },
    });

    expect(getStoredChapterForSource(manga, 'asurascans')).toBe(128);
    expect(getStoredChapterForSource(manga, 'vortex')).toBe(129);
  });

  it('uses chapter zero for an existing source with no saved progress', () => {
    const manga = makeManga({
      current_source: 'asura',
      sources: {
        asura: {
          url: '', latest: '5', latest_link: '', time_updated: 0, old_chapters: {},
        } as Manga['sources'][string],
      },
    });

    expect(getStoredChapterForSource(manga, 'asura')).toBe(0);
  });
});

describe('getNextChapterUrl', () => {
  it('should return the exact next chapter if available in old_chapters', () => {
    const old_chapters = {
      '1': { latest_link: 'link1' },
      '2': { latest_link: 'link2' },
      '3': { latest_link: 'link3' },
    };
    const result = getNextChapterUrl(old_chapters, 1, 'base-link', 'latest');
    expect(result).toBe('link2');
  });

  it('should return the closest higher chapter if exact next is not available', () => {
    const old_chapters = {
      '1': { latest_link: 'link1' },
      '3': { latest_link: 'link3' },
      '5': { latest_link: 'link5' },
    };
    const result = getNextChapterUrl(old_chapters, 1, 'base-link', 'latest');
    expect(result).toBe('link3'); // next is 2, closest >=2 is 3
  });

  it('should return the last chapter if no higher chapters are available', () => {
    const old_chapters = {
      '1': { latest_link: 'link1' },
      '2': { latest_link: 'link2' },
    };
    const result = getNextChapterUrl(old_chapters, 2, 'base-link', 'latest');
    expect(result).toBe('link2'); // next is 3, no >=3, so last is 2
  });

  it('should use the replaced link if no old_chapters', () => {
    const old_chapters = {};
    const result = getNextChapterUrl(old_chapters, 1, 'base-link-latest', 'latest');
    expect(result).toBe('base-link-2');
  });

  it('should handle empty old_chapters object', () => {
    const old_chapters = {};
    const result = getNextChapterUrl(old_chapters, 1, 'base-link-latest', 'latest');
    expect(result).toBe('base-link-2');
  });

  it('should handle old_chapters with non-numeric keys by falling back to replace', () => {
    const old_chapters = {
      'a': { latest_link: 'linka' },
    };
    const result = getNextChapterUrl(old_chapters, 1, 'base-link-latest', 'latest');
    expect(result).toBe('base-link-2');
  });
});
