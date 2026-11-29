/**
 * Functional tests for public/background.js.
 * The background script registers listeners at require-time, so tests drive
 * behaviour through the mocked chrome listeners (poll alarm, onMessage, etc).
 */

const POLL_ALARM = "manga-list-poll";
const FIND_URL =
  "https://kzw5xa1pt0.execute-api.us-east-1.amazonaws.com/dev/db/manga-list/find";
const ALL_URL =
  "https://kzw5xa1pt0.execute-api.us-east-1.amazonaws.com/dev/db/manga-list/all";
const UPDATE_URL =
  "https://kzw5xa1pt0.execute-api.us-east-1.amazonaws.com/dev/db/manga-list/update";
const MANGA_LIST_ETAG_KEY = "manga-list-etag";
const ALL_MANGA_CACHE_KEY = "all-manga-cache";
const PENDING_SERVER_SYNC_KEY = "pending-server-sync";
const SYNC_BACKSTOP_ALARM = "manga-list-sync-backstop";
const UPDATE_DEBOUNCE_MS = 1000;

let chromeMock;

function flushAll() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function flushMicrotasks() {
  for (let i = 0; i < 12; i++) {
    await Promise.resolve();
  }
}

function loadBackground() {
  jest.resetModules();
  return require("../../public/background");
}

const getListener = (list) => list[list.length - 1];

describe("background.js", () => {
  beforeEach(async () => {
    global.chrome.__reset();
    global.chrome.__seed({ id: "testuser" });
    global.fetch = jest.fn();
    loadBackground();
    // alarm creation and storage reads resolve asynchronously in the mock
    await flushAll();
    await flushAll();
  });

  describe("startup", () => {
    it("creates the poll alarm with a 30 minute period", () => {
      expect(global.chrome.__alarms.has(POLL_ALARM)).toBe(true);
      expect(global.chrome.__alarms.get(POLL_ALARM).periodInMinutes).toBe(30);
    });

    it("does not duplicate the poll alarm if one already exists", () => {
      const before = global.chrome.__alarms.get(POLL_ALARM);
      // re-running the script simulates the service worker waking up again
      loadBackground();
      expect(global.chrome.__alarms.get(POLL_ALARM)).toBe(before);
    });
  });

  describe("polling", () => {
    it("fetches the manga list and stores it when the poll alarm fires", async () => {
      const mangaList = [
        { title: "series-a", read: false },
        { title: "series-b", read: true },
      ];
      global.fetch.mockResolvedValue({
        ok: true,
        json: async () => ({ "manga-list": mangaList }),
      });

      const alarmHandler = getListener(global.chrome.__listeners.alarmsOnAlarm);
      alarmHandler({ name: POLL_ALARM });
      await flushAll();
      await flushAll();
      await flushAll();

      expect(global.fetch).toHaveBeenCalledWith(`${FIND_URL}/testuser`);
      expect(global.chrome.__store.get("manga-list")).toEqual(mangaList);
    });

    it("does not overwrite storage when the fetch fails", async () => {
      global.chrome.__seed({
        "manga-list": [{ title: "existing", read: false }],
      });
      global.fetch.mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({}),
      });

      const alarmHandler = getListener(global.chrome.__listeners.alarmsOnAlarm);
      alarmHandler({ name: POLL_ALARM });
      await flushAll();
      await flushAll();
      await flushAll();

      expect(global.chrome.__store.get("manga-list")).toEqual([
        { title: "existing", read: false },
      ]);
    });

    it("sends If-None-Match and skips storage writes on 304", async () => {
      global.chrome.__seed({
        id: "testuser",
        [MANGA_LIST_ETAG_KEY]: '"abc"',
        "manga-list": [{ title: "existing", read: false }],
      });
      global.fetch.mockResolvedValue({
        ok: false,
        status: 304,
        headers: { get: () => '"abc"' },
      });

      const alarmHandler = getListener(global.chrome.__listeners.alarmsOnAlarm);
      alarmHandler({ name: POLL_ALARM });
      await flushAll();
      await flushAll();
      await flushAll();

      expect(global.fetch).toHaveBeenCalledWith(`${FIND_URL}/testuser`, {
        headers: { "If-None-Match": '"abc"' },
      });
      expect(global.chrome.__store.get("manga-list")).toEqual([
        { title: "existing", read: false },
      ]);
    });

    it("stores the ETag from a successful poll for the next request", async () => {
      const mangaList = [{ title: "series-a", read: false }];
      global.fetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => '"etag-1"' },
        json: async () => ({ "manga-list": mangaList }),
      });

      const alarmHandler = getListener(global.chrome.__listeners.alarmsOnAlarm);
      alarmHandler({ name: POLL_ALARM });
      await flushAll();
      await flushAll();
      await flushAll();

      expect(global.chrome.__store.get(MANGA_LIST_ETAG_KEY)).toBe('"etag-1"');
    });
  });

  describe("badge", () => {
    it("shows the number of unread series after a poll", async () => {
      const now = Math.floor(Date.now() / 1000);
      const mangaList = [
        {
          title: "unread-1",
          current_source: "any",
          sources: { any: { chapter: "1", latest: "2" } },
        },
        {
          title: "unread-2",
          current_source: "any",
          sources: { any: { chapter: "3", latest: "5" } },
        },
        {
          title: "read-1",
          current_source: "any",
          sources: { any: { chapter: "5", latest: "5" } },
        },
      ];
      global.fetch.mockResolvedValue({
        ok: true,
        json: async () => ({ "manga-list": mangaList }),
      });

      const alarmHandler = getListener(global.chrome.__listeners.alarmsOnAlarm);
      alarmHandler({ name: POLL_ALARM });
      await flushAll();
      await flushAll();
      await flushAll();

      expect(global.chrome.action.setBadgeText).toHaveBeenCalledWith(
        expect.objectContaining({ text: "2" }),
        expect.any(Function),
      );
    });
  });

  describe("onMessage", () => {
    let messageHandler;

    beforeEach(() => {
      messageHandler = getListener(global.chrome.__listeners.runtimeOnMessage);
    });

    it("responds to getAllManga with fetched data and caches it", async () => {
      const all = [{ title: "any-manga" }];
      global.fetch.mockResolvedValue({
        ok: true,
        json: async () => all,
      });
      const sendResponse = jest.fn();

      messageHandler({ type: "getAllManga" }, {}, sendResponse);
      await flushAll();

      expect(sendResponse).toHaveBeenCalledWith({ getAllManga: all });

      // second call should hit the cache, not the network
      messageHandler({ type: "getAllManga" }, {}, sendResponse);
      await flushAll();
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it("persists the all-manga cache across service-worker restarts", async () => {
      global.chrome.__seed({
        [ALL_MANGA_CACHE_KEY]: {
          data: [{ title: "cached-manga" }],
          etag: '"e1"',
          fetchedAt: Date.now(),
        },
      });
      const sendResponse = jest.fn();

      messageHandler({ type: "getAllManga" }, {}, sendResponse);
      await flushAll();

      expect(sendResponse).toHaveBeenCalledWith({
        getAllManga: [{ title: "cached-manga" }],
      });
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it("revalidates a stale persisted all-manga cache via ETag", async () => {
      global.chrome.__seed({
        [ALL_MANGA_CACHE_KEY]: {
          data: [{ title: "old" }],
          etag: '"e1"',
          fetchedAt: Date.now() - 721 * 60 * 60 * 1000,
        },
      });
      global.fetch.mockResolvedValue({
        ok: false,
        status: 304,
        headers: { get: () => '"e1"' },
      });
      const sendResponse = jest.fn();

      messageHandler({ type: "getAllManga" }, {}, sendResponse);
      await flushAll();

      expect(global.fetch).toHaveBeenCalledWith(ALL_URL, {
        headers: { "If-None-Match": '"e1"' },
      });
      expect(sendResponse).toHaveBeenCalledWith({
        getAllManga: [{ title: "old" }],
      });
    });

    it("forwards allowlisted write types to the database endpoint via POST", async () => {
      global.chrome.__seed({ "manga-list": [] });
      global.fetch.mockResolvedValue({
        ok: true,
        json: async () => ({ success: true }),
      });
      const sendResponse = jest.fn();

      messageHandler(
        { type: "setSource", data: { title: "new-series" } },
        {},
        sendResponse,
      );
      await flushAll();
      await flushAll();

      expect(global.fetch).toHaveBeenCalledWith(
        "https://kzw5xa1pt0.execute-api.us-east-1.amazonaws.com/dev/db/manga-list/setSource/testuser",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ title: "new-series" }),
        }),
      );
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ setSource: { success: true } }),
      );
    });

    it("posts chapter updates to the single-chapter endpoint", async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        json: async () => ({ success: true }),
      });
      const sendResponse = jest.fn();
      const data = {
        title: "series-a",
        chapter: "42",
        current_source: "any",
        scansite: "asurascans",
        link: "https://example.test/42",
        latest: "42",
        latest_link: "https://example.test/42",
        time_updated: 1234,
      };

      messageHandler({ type: "updateChapter", data }, {}, sendResponse);
      await flushAll();
      await flushAll();

      expect(global.fetch).toHaveBeenCalledWith(
        "https://kzw5xa1pt0.execute-api.us-east-1.amazonaws.com/dev/db/manga-list/update_chapter/testuser",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
      );
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ updateChapter: { success: true } }),
      );
    });

    it("posts batched chapter updates to the single-chapter endpoint", async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        json: async () => ({ success: true, updated: 2 }),
      });
      const sendResponse = jest.fn();
      const updates = [
        { title: "series-a", chapter: "42" },
        { title: "series-b", chapter: "7" },
      ];

      messageHandler(
        { type: "updateChapter", data: { updates } },
        {},
        sendResponse,
      );
      await flushAll();
      await flushAll();

      expect(global.fetch).toHaveBeenCalledWith(
        "https://kzw5xa1pt0.execute-api.us-east-1.amazonaws.com/dev/db/manga-list/update_chapter/testuser",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ updates }),
        },
      );
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({
          updateChapter: { success: true, updated: 2 },
        }),
      );
    });

    it("wraps raw chapter update arrays in an updates object", async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        json: async () => ({ success: true, updated: 2 }),
      });
      const sendResponse = jest.fn();
      const updates = [
        { title: "series-a", chapter: "42" },
        { title: "series-b", chapter: "7" },
      ];

      messageHandler({ type: "updateChapter", data: updates }, {}, sendResponse);
      await flushAll();
      await flushAll();

      expect(global.fetch).toHaveBeenCalledWith(
        "https://kzw5xa1pt0.execute-api.us-east-1.amazonaws.com/dev/db/manga-list/update_chapter/testuser",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ updates }),
        },
      );
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({
          updateChapter: { success: true, updated: 2 },
        }),
      );
    });

    it("ignores message types outside the write allowlist", async () => {
      const sendResponse = jest.fn();

      messageHandler({ type: "evil", data: [] }, {}, sendResponse);
      await flushAll();

      expect(global.fetch).not.toHaveBeenCalled();
      expect(sendResponse).not.toHaveBeenCalled();
    });

    it("debounces rapid full-list updates into a single POST", async () => {
      jest.useFakeTimers();
      try {
        global.fetch.mockResolvedValue({
          ok: true,
          json: async () => ({ success: true }),
        });
        const first = jest.fn();
        const second = jest.fn();

        messageHandler({ type: "update", data: [{ title: "a" }] }, {}, first);
        messageHandler({ type: "update", data: [{ title: "b" }] }, {}, second);
        await flushMicrotasks();
        expect(global.fetch).not.toHaveBeenCalled();

        jest.advanceTimersByTime(1000);
        await flushMicrotasks();

        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(global.fetch).toHaveBeenCalledWith(`${UPDATE_URL}/testuser`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify([{ title: "b" }]),
        });
        expect(first).toHaveBeenCalledTimes(1);
        expect(second).toHaveBeenCalledTimes(1);
      } finally {
        jest.useRealTimers();
      }
    });

    it("stores a popup-opened timestamp", async () => {
      const before = Math.floor(Date.now() / 1000);
      const sendResponse = jest.fn();

      messageHandler({ type: "popupOpened" }, {}, sendResponse);
      await flushAll();

      expect(sendResponse).toHaveBeenCalledWith({ ok: true });
      const ts = global.chrome.__store.get("last-popup-opened-at");
      expect(ts).toBeGreaterThanOrEqual(before);
    });

    it("stores showOverlay=false for linkClicked messages", async () => {
      messageHandler({ type: "linkClicked" }, {}, jest.fn());
      await flushAll();

      expect(global.chrome.__store.get("showOverlay")).toBe(false);
    });
  });

  describe("batched server sync", () => {
    let messageHandler;

    beforeEach(() => {
      messageHandler = getListener(global.chrome.__listeners.runtimeOnMessage);
    });

    it("marks the list dirty and arms the backstop alarm on markDirty", async () => {
      const sendResponse = jest.fn();

      messageHandler({ type: "markDirty" }, {}, sendResponse);
      await flushAll();
      await flushAll();

      expect(global.chrome.__store.get(PENDING_SERVER_SYNC_KEY)).toEqual(
        expect.any(Number),
      );
      expect(global.chrome.__alarms.get(SYNC_BACKSTOP_ALARM)).toEqual(
        expect.objectContaining({ delayInMinutes: 5 }),
      );
      expect(sendResponse).toHaveBeenCalledWith({ ok: true });
    });

    it("does not flush while a debounced full-list update is queued", async () => {
      jest.useFakeTimers();
      try {
        const list = [{ title: "series-a", chapter: "2" }];
        global.fetch.mockResolvedValue({
          ok: true,
          json: async () => ({ success: true }),
        });
        const sendResponse = jest.fn();

        messageHandler({ type: "update", data: list }, {}, jest.fn());
        await flushMicrotasks();
        messageHandler({ type: "flushUpdates" }, {}, sendResponse);
        await flushMicrotasks();
        await flushMicrotasks();

        expect(sendResponse).toHaveBeenCalledWith({ flushed: false });
        expect(global.fetch).not.toHaveBeenCalled();

        jest.advanceTimersByTime(UPDATE_DEBOUNCE_MS);
        await flushMicrotasks();
        await flushMicrotasks();

        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(global.fetch.mock.calls[0][0]).toBe(`${UPDATE_URL}/testuser`);
      } finally {
        jest.useRealTimers();
      }
    });

    it("flushUpdates posts the local list and clears the pending flag", async () => {
      const list = [{ title: "series-a", chapter: "191" }];
      global.chrome.__seed({
        "manga-list": list,
        [PENDING_SERVER_SYNC_KEY]: Date.now(),
      });
      global.fetch.mockResolvedValue({
        ok: true,
        json: async () => ({ "manga-list": list }),
      });
      const sendResponse = jest.fn();

      messageHandler({ type: "flushUpdates" }, {}, sendResponse);
      await flushAll();
      await flushAll();
      await flushAll();

      expect(global.fetch).toHaveBeenCalledWith(`${UPDATE_URL}/testuser`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(list),
      });
      expect(
        global.chrome.__store.get(PENDING_SERVER_SYNC_KEY),
      ).toBeUndefined();
      expect(sendResponse).toHaveBeenCalledWith({ flushed: true });
    });

    it("flushUpdates is a no-op when there are no local changes", async () => {
      global.chrome.__seed({ "manga-list": [] });
      const sendResponse = jest.fn();

      messageHandler({ type: "flushUpdates" }, {}, sendResponse);
      await flushAll();
      await flushAll();

      expect(global.fetch).not.toHaveBeenCalled();
      expect(sendResponse).toHaveBeenCalledWith({ flushed: false });
    });

    it("pushes before pulling when the poll fires with unsynced changes", async () => {
      const list = [{ title: "series-a", chapter: "191" }];
      global.chrome.__seed({
        "manga-list": list,
        [PENDING_SERVER_SYNC_KEY]: Date.now(),
      });
      global.fetch.mockResolvedValue({
        ok: true,
        json: async () => ({ "manga-list": list }),
      });

      const alarmHandler = getListener(global.chrome.__listeners.alarmsOnAlarm);
      alarmHandler({ name: POLL_ALARM });
      await flushAll();
      await flushAll();
      await flushAll();

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(global.fetch.mock.calls[0][0]).toBe(`${UPDATE_URL}/testuser`);
      expect(
        global.chrome.__store.get(PENDING_SERVER_SYNC_KEY),
      ).toBeUndefined();
      expect(global.chrome.__store.get("manga-list")).toEqual(list);
    });

    it("keeps local changes and skips the pull when the push fails", async () => {
      const list = [{ title: "series-a", chapter: "191" }];
      global.chrome.__seed({
        "manga-list": list,
        [PENDING_SERVER_SYNC_KEY]: Date.now(),
      });
      global.fetch.mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({}),
      });

      const alarmHandler = getListener(global.chrome.__listeners.alarmsOnAlarm);
      alarmHandler({ name: POLL_ALARM });
      await flushAll();
      await flushAll();
      await flushAll();

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(global.fetch.mock.calls[0][0]).toBe(`${UPDATE_URL}/testuser`);
      expect(global.chrome.__store.get(PENDING_SERVER_SYNC_KEY)).toEqual(
        expect.any(Number),
      );
      expect(global.chrome.__store.get("manga-list")).toEqual(list);
    });

    it("keeps the pending flag when the list changes mid-flight", async () => {
      const list = [{ title: "series-a", chapter: "191" }];
      global.chrome.__seed({
        "manga-list": list,
        [PENDING_SERVER_SYNC_KEY]: Date.now(),
      });
      let resolveFetch;
      global.fetch.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveFetch = resolve;
          }),
      );

      messageHandler({ type: "flushUpdates" }, {}, jest.fn());
      await flushAll();
      await flushAll();
      expect(resolveFetch).toBeDefined();

      // simulate a chapter advance landing while the POST is in flight
      global.chrome.__seed({
        "manga-list": [...list, { title: "series-b", chapter: "2" }],
      });
      resolveFetch({ ok: true, json: async () => ({ success: true }) });
      await flushAll();
      await flushAll();
      await flushAll();

      expect(global.chrome.__store.get(PENDING_SERVER_SYNC_KEY)).toEqual(
        expect.any(Number),
      );
    });

    it("flushes pending changes when the backstop alarm fires", async () => {
      const list = [{ title: "series-a", chapter: "191" }];
      global.chrome.__seed({
        "manga-list": list,
        [PENDING_SERVER_SYNC_KEY]: Date.now(),
      });
      global.fetch.mockResolvedValue({
        ok: true,
        json: async () => ({ "manga-list": list }),
      });

      const alarmHandler = getListener(global.chrome.__listeners.alarmsOnAlarm);
      alarmHandler({ name: SYNC_BACKSTOP_ALARM });
      await flushAll();
      await flushAll();
      await flushAll();

      expect(global.fetch).toHaveBeenCalledWith(`${UPDATE_URL}/testuser`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(list),
      });
      expect(
        global.chrome.__store.get(PENDING_SERVER_SYNC_KEY),
      ).toBeUndefined();
    });
  });
});
