/* eslint-disable no-undef */
// const WS_URL = "wss://0igubzuowh.execute-api.eu-west-2.amazonaws.com/dev";
// let ws = null;
// let wsReconnectTimer = null;
// let wsUser = null;
// let wsManualClose = false;
// let wsConnecting = false;
const OFFSCREEN_DOCUMENT = "offscreen.html";
const OFFSCREEN_BG_LOG_PREFIX = "[offscreen:bg]";
const FIREFOX_KEEPALIVE_ALARM = "firefox-keepalive";
const POLL_ALARM = "manga-list-poll";
const POLL_PERIOD_MINUTES = 30;
const ALL_MANGA_CACHE_TTL_MS = 720 * 60 * 60 * 1000; // 720 hours
const API_BASE =
  "https://4sgwz3gplb.execute-api.us-east-1.amazonaws.com/dev/db/manga-list";
const WRITE_METHODS = new Set(["insert", "update", "delete", "setSource"]);
const UPDATE_DEBOUNCE_MS = 4000;
const INSERT_DEBOUNCE_MS = 2000;
const MANGA_LIST_ETAG_KEY = "manga-list-etag";
const ALL_MANGA_CACHE_KEY = "all-manga-cache";
const PENDING_SERVER_SYNC_KEY = "pending-server-sync";
const SYNC_BACKSTOP_ALARM = "manga-list-sync-backstop";
const SYNC_BACKSTOP_MINUTES = 5;
let offscreenCreating = null;
const actionApi = chrome.action || chrome.browserAction;
let allMangaCache = null;
let allMangaCacheFetchedAt = 0;
const pendingInserts = new Map();
const insertedTitlesThisSession = new Set();
let lastSuccessfulUpdate = null;
const LAST_POPUP_OPENED_AT_KEY = "last-popup-opened-at";

chrome.runtime.onInstalled.addListener((details) => {
  console.log("Extension installed:", details);
  if (details.temporary) {
    console.log("This is a test install, skipping user initialization");
    // chrome.storage.local.set({ id: "1654712225690" });
    chrome.storage.local.set({ id: "test" });
  }
  if (details.reason === "install") {
    console.log("This is a first install!", chrome.runtime.id);
    initialiseNewUser();
  }
  console.log(
    "initializing extension; ensuring keepalive strategy and starting polling",
  );
  ensureKeepaliveStrategy();
  ensurePollAlarm(details.reason === "update");
  updateStorage();
});
chrome.runtime.onStartup.addListener(() => {
  console.log("Extension started");
  ensureKeepaliveStrategy();
  ensurePollAlarm();
  updateStorage();
});
chrome.storage.onChanged.addListener(() => {
  console.log("storage changed");
  updateBadgeText();
});
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message?.type) {
    return;
  }

  if (message.type === "keepalive") {
    sendResponse({ ok: true });
    return;
  }

  if (message.type === "update") {
    const mangaList = message.data;
    console.log("Received updated manga list:", mangaList);
  }

  if (message.type === "popupOpened") {
    chrome.storage.local.set(
      { [LAST_POPUP_OPENED_AT_KEY]: Math.floor(Date.now() / 1000) },
      () => {
        if (chrome.runtime.lastError) {
          console.error(
            "Failed to store popup open timestamp:",
            chrome.runtime.lastError.message,
          );
        }
        updateBadgeText();
      },
    );
    sendResponse({ ok: true });
    return;
  }

  if (message.type === "markDirty") {
    void markServerSyncPending().catch((error) => {
      console.error("Failed to mark server sync pending:", error);
    });
    sendResponse({ ok: true });
    return;
  }

  if (message.type === "flushUpdates") {
    (async () => {
      const flushed = await flushPendingServerSync().catch((error) => {
        console.error("Failed to flush manga list:", error);
        return false;
      });
      if (await isServerSyncPending()) {
        scheduleSyncBackstop();
      }
      sendResponse({ flushed });
    })();
    return true;
  }

  if (message.type === "devSwitchUser") {
    (async () => {
      const userId = String(message.userId || "").trim();
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(userId)) {
        sendResponse({ ok: false, error: "Invalid user id" });
        return;
      }
      try {
        await storageSetSingle("id", userId);
        await storageRemoveSingle("manga-list");
        await storageRemoveSingle(MANGA_LIST_ETAG_KEY);
        await storageRemoveSingle(PENDING_SERVER_SYNC_KEY);
        resetUserSessionState();
        await updateStorage();
        updateBadgeText();
        sendResponse({ ok: true, userId });
      } catch (error) {
        console.error("Failed to switch dev user:", error);
        sendResponse({ ok: false, error: String(error) });
      }
    })();
    return true;
  }
  if (message.type === "getAllManga") {
    (async () => {
      try {
        const data = await fetchAllMangaCached();
        sendResponse({ getAllManga: data });
      } catch (error) {
        console.error("Failed to get all manga:", error);
        sendResponse({ getAllManga: [] });
      }
    })();
    return true;
  }
  if (message.type === "updateChapter") {
    (async () => {
      try {
        const response = await postChapterUpdate(message.data);
        sendResponse({ updateChapter: response, data: message.data });
      } catch (error) {
        console.error("Failed to update chapter:", error);
        sendResponse({ updateChapter: null, data: message.data });
      }
    })();
    return true;
  }
  if (message.type === "linkClicked") {
    chrome.storage.local.set({ showOverlay: false });
    return true;
  }
  if (!WRITE_METHODS.has(message.type)) {
    console.warn("Ignoring unknown message type:", message.type);
    return;
  }
  if (message.type === "update") {
    queueFullListUpdate(message.data, sendResponse);
    return true;
  }
  if (message.type === "insert") {
    queueInsert(message.data, sendResponse);
    return true;
  }
  console.log(message.type);
  (async () => {
    const response = await postData(message.type, message.data);
    sendResponse({ [message.type]: response, data: message.data });
  })();
  return true;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "keepalive") {
    return;
  }
  port.onMessage.addListener(() => {});
});
if (chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === FIREFOX_KEEPALIVE_ALARM) {
      console.log(`${OFFSCREEN_BG_LOG_PREFIX} Firefox keepalive alarm fired.`);
      return;
    }
    if (alarm.name === SYNC_BACKSTOP_ALARM) {
      console.log("Sync backstop alarm fired.");
      void (async () => {
        await flushPendingServerSync();
        if (await isServerSyncPending()) {
          scheduleSyncBackstop();
        }
      })();
      return;
    }
    if (alarm.name === POLL_ALARM) {
      console.log("Poll alarm fired; updating storage.");
      updateStorage();
    }
  });
}

console.log(
  `${OFFSCREEN_BG_LOG_PREFIX} Background activated; ensuring keepalive strategy.`,
);
ensureKeepaliveStrategy();
ensurePollAlarm();
updateBadgeText();

function ensureKeepaliveStrategy() {
  if (chrome.offscreen?.createDocument) {
    void ensureOffscreenDocument();
    return;
  }

//   console.log(
//     `${OFFSCREEN_BG_LOG_PREFIX} Offscreen API unavailable in this browser; enabling Firefox alarm fallback.`,
//   );
//   ensureFirefoxKeepaliveAlarm();
}

// function ensureFirefoxKeepaliveAlarm() {
//   if (!chrome.alarms?.create || !chrome.alarms?.get) {
//     console.warn(
//       `${OFFSCREEN_BG_LOG_PREFIX} Alarms API unavailable; Firefox fallback keepalive cannot be enabled.`,
//     );
//     return;
//   }

//   chrome.alarms.get(FIREFOX_KEEPALIVE_ALARM, (existingAlarm) => {
//     const runtimeError = chrome.runtime.lastError;
//     if (runtimeError) {
//       console.warn(
//         `${OFFSCREEN_BG_LOG_PREFIX} Failed to query keepalive alarm:`,
//         runtimeError.message,
//       );
//       return;
//     }

//     if (existingAlarm) {
//       console.log(
//         `${OFFSCREEN_BG_LOG_PREFIX} Firefox keepalive alarm already exists.`,
//         { name: FIREFOX_KEEPALIVE_ALARM },
//       );
//       return;
//     }

//     chrome.alarms.create(FIREFOX_KEEPALIVE_ALARM, {
//       periodInMinutes: FIREFOX_KEEPALIVE_PERIOD_MINUTES,
//     });
//     console.log(`${OFFSCREEN_BG_LOG_PREFIX} Firefox keepalive alarm created.`, {
//       name: FIREFOX_KEEPALIVE_ALARM,
//       periodInMinutes: FIREFOX_KEEPALIVE_PERIOD_MINUTES,
//     });
//   });
// }

function ensurePollAlarm(recreate = false) {
  if (!chrome.alarms?.create || !chrome.alarms?.get) {
    console.warn(
      `${OFFSCREEN_BG_LOG_PREFIX} Alarms API unavailable; polling cannot be enabled.`,
    );
    return;
  }

  chrome.alarms.get(POLL_ALARM, (existingAlarm) => {
    const runtimeError = chrome.runtime.lastError;
    if (runtimeError) {
      console.warn(
        `${OFFSCREEN_BG_LOG_PREFIX} Failed to query poll alarm:`,
        runtimeError.message,
      );
      return;
    }

    if (existingAlarm && !recreate) {
      return;
    }
    void getUser().then((user) => {
      const delayInMinutes = pollJitterMinutes(user || "anonymous");
      chrome.alarms.create(POLL_ALARM, {
        delayInMinutes,
        periodInMinutes: POLL_PERIOD_MINUTES,
      });
      console.log(`${OFFSCREEN_BG_LOG_PREFIX} Poll alarm created.`, {
        name: POLL_ALARM,
        delayInMinutes,
        periodInMinutes: POLL_PERIOD_MINUTES,
      });
    });
  });
}

function pollJitterMinutes(userId, window = POLL_PERIOD_MINUTES) {
  let hash = 2166136261;
  for (let i = 0; i < userId.length; i++) {
    hash ^= userId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % window;
}

function toChapterNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

// Keep in sync with isMangaUnread in src/utils/mangaUtils.ts so the badge and
// the popup's unread list always agree. Read status follows the currently
// selected source, then the aggregated "any" source, then the top-level
// chapter values. The stored `read` flag is deprecated and ignored.
function isMangaUnread(manga) {
  const sources = (manga && manga.sources) || {};
  const sourceKeys = [manga && manga.current_source, "any"];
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
  const chapter = toChapterNumber(manga && manga.chapter);
  const latest = toChapterNumber(manga && manga.latest);
  if (chapter !== null && latest !== null) {
    return chapter < latest;
  }
  return false;
}

function updateBadgeText() {
  chrome.storage.local.get(
    ["manga-list", LAST_POPUP_OPENED_AT_KEY],
    (result) => {
      let badgeText = "0";
      let badgeColor = "#000000ff";
      try {
        const mangaList = result["manga-list"] || [];
        const lastPopupOpenedAt = Number(result[LAST_POPUP_OPENED_AT_KEY] || 0);
        const unread = mangaList.filter(isMangaUnread);
        const currentTime = Date.now() / 1000;
        const recentUnread = unread.filter((mangaItem) => {
          const updatedAt = Number(
            mangaItem.sources?.[mangaItem.current_source]?.time_updated || 0,
          );

          if (updatedAt <= 0) {
            return false;
          }

          const isRecent = currentTime - updatedAt < 43200; // chapter in last 12 hours
          //   const isAfterPopupOpen = updatedAt > lastPopupOpenedAt;

          return isRecent;
        });
        badgeText = String(unread.length);
        if (recentUnread.length > 0) {
          badgeColor = "#c21e1eff"; // Red for new chapters
        }
        console.log("Badge count:", badgeText);
      } catch (error) {
        console.log("Error calculating badge text:", error);
        badgeText = "0";
      }
      if (!actionApi) {
        return;
      }
      actionApi.setBadgeText({ text: badgeText }, () => {
        if (chrome.runtime.lastError) {
          console.error(
            "setBadgeText failed:",
            chrome.runtime.lastError.message,
          );
        }
      });
      if (!actionApi.setBadgeTextColor || !actionApi.setBadgeBackgroundColor) {
        console.error(
          "Badge color APIs unavailable; badge may be unreadable on some browsers. Should never see this message on Chromium-based browsers.",
        );
        return;
      }
      actionApi.setBadgeTextColor({ color: "#FFFFFF" });
      actionApi.setBadgeBackgroundColor({ color: badgeColor });
    },
  );
}

// function buildWebSocketUrl(user) {
//   try {
//     const url = new URL(WS_URL);
//     url.searchParams.set("user", user);
//     return url.toString();
//   } catch {
//     const separator = WS_URL.includes("?") ? "&" : "?";
//     return `${WS_URL}${separator}user=${encodeURIComponent(user)}`;
//   }
// }
// 
// async function startWebSocket() {
//   if (wsConnecting) {
//     return;
//   }
//   wsConnecting = true;
//   try {
//     const user = await getUser();
//     if (!user) {
//       scheduleReconnect();
//       return;
//     }
// 
//     if (ws && wsUser === user) {
//       return;
//     }
// 
//     if (ws && wsUser !== user) {
//       wsManualClose = true;
//       ws.close();
//       ws = null;
//       wsUser = null;
//     }
// 
//     try {
//       ws = new WebSocket(buildWebSocketUrl(user));
//       wsUser = user;
//     } catch (err) {
//       console.error("WebSocket failed to start:", err);
//       scheduleReconnect();
//       return;
//     }
// 
//     ws.onopen = () => {
//       console.log("WebSocket connected");
//       if (wsReconnectTimer) {
//         clearTimeout(wsReconnectTimer);
//         wsReconnectTimer = null;
//       }
//     };
// 
//     ws.onmessage = async (ev) => {
//       console.log("websocket detected change", ev);
//       const updated = await updateStorage();
//       if (!updated) {
//         return;
//       }
// 
//       try {
//         const payload = JSON.parse(ev.data);
//         if (
//           payload &&
//           payload.type === "manga-updated" &&
//           ws &&
//           ws.readyState === WebSocket.OPEN
//         ) {
//           ws.send(JSON.stringify({ type: "manga-updated-ack" }));
//         }
//       } catch (error) {
//         console.warn("WebSocket message parse failed:", error);
//       }
//     };
// 
//     ws.onclose = () => {
//       console.warn("WebSocket closed");
//       ws = null;
//       wsUser = null;
//       if (wsManualClose) {
//         wsManualClose = false;
//         return;
//       }
//       scheduleReconnect();
//     };
// 
//     ws.onerror = (err) => {
//       console.error("WebSocket error:", err);
//     };
//   } finally {
//     wsConnecting = false;
//   }
// }
// 
// function scheduleReconnect() {
//   if (wsReconnectTimer) return;
//   wsReconnectTimer = setTimeout(() => {
//     wsReconnectTimer = null;
//     startWebSocket();
//   }, 5000);
// }
// 
// 

async function ensureOffscreenDocument() {
  const hasOffscreenApi = Boolean(chrome.offscreen?.createDocument);
  const hasGetContexts = Boolean(chrome.runtime.getContexts);
  console.log(`${OFFSCREEN_BG_LOG_PREFIX} ensureOffscreenDocument invoked`, {
    hasOffscreenApi,
    hasGetContexts,
    isCreatingInProgress: Boolean(offscreenCreating),
  });

  if (!hasOffscreenApi) {
    console.log(
      `${OFFSCREEN_BG_LOG_PREFIX} Offscreen API unavailable; skipping setup.`,
    );
    return;
  }

  if (offscreenCreating) {
    console.log(
      `${OFFSCREEN_BG_LOG_PREFIX} Creation already in progress; awaiting existing promise.`,
    );
    await offscreenCreating;
    console.log(
      `${OFFSCREEN_BG_LOG_PREFIX} Existing creation promise resolved.`,
    );
    return;
  }

  if (hasGetContexts) {
    const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT);
    console.log(
      `${OFFSCREEN_BG_LOG_PREFIX} Checking for existing offscreen document context.`,
      { offscreenUrl },
    );
    const existing = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [offscreenUrl],
    });
    if (existing.length) {
      console.log(
        `${OFFSCREEN_BG_LOG_PREFIX} Existing offscreen document found; skipping creation.`,
        { count: existing.length },
      );
      return;
    }
  } else {
    console.log(
      `${OFFSCREEN_BG_LOG_PREFIX} chrome.runtime.getContexts unavailable; continuing without pre-check.`,
    );
  }

  console.log(`${OFFSCREEN_BG_LOG_PREFIX} Creating offscreen document.`, {
    url: OFFSCREEN_DOCUMENT,
  });
  offscreenCreating = chrome.offscreen.createDocument({
    url: OFFSCREEN_DOCUMENT,
    reasons: ["LOCAL_STORAGE"],
    justification:
      "Keep a hidden page for periodic keepalive and store the last ping timestamp.",
  });

  try {
    await offscreenCreating;
    console.log(`${OFFSCREEN_BG_LOG_PREFIX} Offscreen document created.`);
  } catch (error) {
    console.error(
      `${OFFSCREEN_BG_LOG_PREFIX} Failed to create offscreen document:`,
      error,
    );
  } finally {
    offscreenCreating = null;
    console.log(`${OFFSCREEN_BG_LOG_PREFIX} Creation state reset.`);
  }
}
// https://0npgter010.execute-api.eu-west-2.amazonaws.com/dev/db/manga-list/find/test

function storageGetSingle(key) {
  return new Promise((resolve) => {
    chrome.storage.local.get([key], (result) => {
      resolve(result[key] ?? null);
    });
  });
}

function storageSetSingle(key, value) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ [key]: value }, resolve);
  });
}

function storageRemoveSingle(key) {
  return new Promise((resolve) => {
    chrome.storage.local.remove([key], resolve);
  });
}

async function markServerSyncPending() {
  await storageSetSingle(PENDING_SERVER_SYNC_KEY, Date.now());
  scheduleSyncBackstop();
}

async function isServerSyncPending() {
  return (await storageGetSingle(PENDING_SERVER_SYNC_KEY)) != null;
}

function scheduleSyncBackstop() {
  if (!chrome.alarms?.create) {
    return;
  }
  // Re-created on every local write, so the flush trails the reading session
  // (rarely fires mid-session) instead of posting once per chapter.
  chrome.alarms.create(SYNC_BACKSTOP_ALARM, {
    delayInMinutes: SYNC_BACKSTOP_MINUTES,
  });
}

async function clearServerSyncIfListUnchanged(postedData) {
  if (!(await isServerSyncPending())) {
    return;
  }
  const current = (await storageGetSingle("manga-list")) || [];
  if (JSON.stringify(current) === JSON.stringify(postedData)) {
    await storageRemoveSingle(PENDING_SERVER_SYNC_KEY);
  } else {
    console.log(
      "Local list changed while the update POST was in flight; keeping pending flag.",
    );
  }
}

// Posts the local list only if there are unsynced changes. Returns true when
// the server write succeeded (the pending flag itself may legitimately remain
// if a newer change landed mid-flight).
async function flushPendingServerSync() {
  if (pendingFullListUpdate) {
    // A debounced popup update is already queued and carries the same list.
    return false;
  }
  if (!(await isServerSyncPending())) {
    return false;
  }
  const list = (await storageGetSingle("manga-list")) || [];
  try {
    await postData("update", list);
    return true;
  } catch (error) {
    console.error("Failed to flush pending manga list update:", error);
    return false;
  }
}

let pendingFullListUpdate = null;

function resetUserSessionState() {
  if (pendingFullListUpdate?.timer) {
    clearTimeout(pendingFullListUpdate.timer);
  }
  pendingFullListUpdate = null;
  pendingInserts.forEach((pending) => {
    if (pending.timer) clearTimeout(pending.timer);
  });
  pendingInserts.clear();
  insertedTitlesThisSession.clear();
  lastSuccessfulUpdate = null;
}

function queueFullListUpdate(data, sendResponse) {
  const serialized = JSON.stringify(data || []);
  if (serialized === lastSuccessfulUpdate) {
    sendResponse({ update: { success: true, unchanged: true }, data });
    return;
  }
  if (!pendingFullListUpdate) {
    pendingFullListUpdate = { data, waiters: [] };
  } else {
    pendingFullListUpdate.data = data;
  }
  pendingFullListUpdate.waiters.push(sendResponse);
  if (pendingFullListUpdate.timer) {
    return;
  }
  pendingFullListUpdate.timer = setTimeout(() => {
    const { data: latestData, waiters } = pendingFullListUpdate;
    pendingFullListUpdate = null;
    const latestSerialized = JSON.stringify(latestData || []);
    if (latestSerialized === lastSuccessfulUpdate) {
      waiters.forEach((waiter) =>
        waiter({ update: { success: true, unchanged: true }, data: latestData }),
      );
      return;
    }
    void postData("update", latestData)
      .then((response) => {
        if (response !== null) lastSuccessfulUpdate = latestSerialized;
        const payload = { update: response, data: latestData };
        waiters.forEach((waiter) => {
          try {
            waiter(payload);
          } catch (error) {
            console.error("Failed to deliver update response:", error);
          }
        });
      })
      .catch((error) => {
        console.error("Failed to post manga list update:", error);
        waiters.forEach((waiter) => {
          try {
            waiter({ update: null, data: latestData });
          } catch (waiterError) {
            console.error("Failed to deliver update response:", waiterError);
          }
        });
      });
  }, UPDATE_DEBOUNCE_MS);
}

function queueInsert(data, sendResponse) {
  const title = String(data?.title || "").trim().toLowerCase();
  if (!title) {
    sendResponse({ insert: null, data });
    return;
  }
  if (insertedTitlesThisSession.has(title)) {
    sendResponse({ insert: { success: true, duplicate: true }, data });
    return;
  }
  let pending = pendingInserts.get(title);
  if (!pending) {
    pending = { data, waiters: [], timer: null };
    pendingInserts.set(title, pending);
  } else {
    pending.data = data;
  }
  pending.waiters.push(sendResponse);
  if (pending.sending) return;
  if (pending.timer) clearTimeout(pending.timer);
  pending.timer = setTimeout(() => {
    pending.sending = true;
    void postData("insert", pending.data)
      .then((response) => {
        if (response !== null) insertedTitlesThisSession.add(title);
        pendingInserts.delete(title);
        pending.waiters.forEach((waiter) =>
          waiter({ insert: response, data: pending.data }),
        );
      })
      .catch((error) => {
        console.error("Failed to post manga insert:", error);
        pendingInserts.delete(title);
        pending.waiters.forEach((waiter) =>
          waiter({ insert: null, data: pending.data }),
        );
      });
  }, INSERT_DEBOUNCE_MS);
}

async function updateStorage() {
  const user = await getUser();
  if (!user) {
    return false;
  }
  if (await isServerSyncPending()) {
    // Push the local list before pulling, otherwise the server's stale copy
    // would overwrite chapter progress that has not been synced yet.
    const flushed = await flushPendingServerSync();
    if (flushed) {
      console.log("Flushed unsynced local changes; skipping pull this cycle.");
    } else {
      console.warn(
        "Skipping manga list pull: local changes are not synced yet.",
      );
    }
    return false;
  }
  try {
    const etag = await storageGetSingle(MANGA_LIST_ETAG_KEY);
    const res = etag
      ? await fetchWithTimeout(`${API_BASE}/find/${user}`, {
          headers: { "If-None-Match": etag },
        })
      : await fetchWithTimeout(`${API_BASE}/find/${user}`);
    if (res.status === 304) {
      console.log("Manga list unchanged (304)");
      return false;
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const nextEtag = res.headers?.get?.("ETag") || null;
    const json = await res.json();
    const mangaList = json?.["manga-list"] || [];
    const changed = await setMangaListIfChanged(mangaList);
    await storageSetSingle(MANGA_LIST_ETAG_KEY, nextEtag);
    updateBadgeText();
    return changed;
  } catch (error) {
    console.error("Failed to fetch manga list:", error);
    return false;
  }
}

async function postChapterUpdate(data) {
  const user = await getUser();
  if (!user) return null;

  const body = Array.isArray(data) ? { updates: data } : data;
  const response = await fetchWithTimeout(`${API_BASE}/update_chapter/${user}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
}

async function postData(method, data) {
  const user = await getUser();
  if (!user) return null;

  const url = `${API_BASE}/${method}/${user}`;
  const response = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const json = await response.json();
  if (method === "update") {
    // Local storage is the source of truth for this write; applying the
    // server's echo could clobber a chapter advance that landed mid-flight.
    await clearServerSyncIfListUnchanged(data);
  } else if (json["manga-list"]) {
    await setMangaListIfChanged(json["manga-list"]);
  } else if (method === "insert") {
    const source_string = {
      url: data["link"],
      latest: data["chapter"],
      latest_link: data["link"],
      time_updated: Math.floor(Date.now() / 1000),
    };
    const sources = { any: source_string, [data["scansite"]]: source_string };

    const manga = {
      title: data["title"],
      chapter: String(data["chapter"]),
      link: data["link"],
      domain: "",
      latest: data["chapter"],
      scansite: data["scansite"],
      current_source: "any",
      sources: sources,
      read: true,
    };
    console.log("Manga to add:", manga, method);
    chrome.storage.local.get("manga-list", (result) => {
      const list = result["manga-list"] || [];
      if (!list.some((entry) => entry.title === manga.title)) {
        list.push(manga);
        chrome.storage.local.set({ "manga-list": list });
      }
    });
  }
  return json;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }
    if (response.status !== 429 || attempt >= 3) {
      return response;
    }
    const retryAfter = Number(response.headers?.get?.("Retry-After"));
    const exponentialDelay = Math.min(8000, 500 * 2 ** attempt);
    const delay = Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.min(30000, retryAfter * 1000)
      : exponentialDelay + Math.random() * exponentialDelay;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}

async function setMangaListIfChanged(nextList) {
  const currentList = await new Promise((resolve) => {
    chrome.storage.local.get("manga-list", (result) => {
      resolve(result["manga-list"] || []);
    });
  });

  const currentSerialized = JSON.stringify(currentList);
  const nextSerialized = JSON.stringify(nextList || []);
  if (currentSerialized === nextSerialized) {
    return false;
  }

  chrome.storage.local.set({ "manga-list": nextList || [] });
  return true;
}

async function getUser() {
  const storedId = await new Promise((resolve) => {
    chrome.storage.local.get("id", (result) => {
      resolve(result.id);
    });
  });
  if (storedId) {
    return storedId;
  }
  try {
    return await initialiseNewUser();
  } catch (error) {
    console.error("Failed to initialise user:", error);
    return null;
  }
}

let userInitPromise = null;

function initialiseNewUser() {
  if (userInitPromise) {
    return userInitPromise;
  }
  userInitPromise = (async () => {
    const id =
      typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Array.from(crypto.getRandomValues(new Uint32Array(2))).join("")}`;
    await new Promise((resolve) => {
      chrome.storage.local.set(
        {
          id,
          "manga-list": [],
          blacklist: [],
          showOverlay: true,
        },
        resolve,
      );
    });
    try {
      const res = await fetchWithTimeout(`${API_BASE}/create/${id}`);
      console.log("Created user on server:", res);
    } catch (err) {
      console.error(err);
    }
    return id;
  })();
  return userInitPromise;
}

async function fetchAllMangaCached() {
  const now = Date.now();
  if (allMangaCache && now - allMangaCacheFetchedAt < ALL_MANGA_CACHE_TTL_MS) {
    return allMangaCache;
  }

  // Persisted copy survives service-worker restarts, so a popup open only
  // hits the network when the cache is stale (then just revalidates via ETag).
  const persisted = await storageGetSingle(ALL_MANGA_CACHE_KEY);
  if (
    persisted &&
    Array.isArray(persisted.data) &&
    now - persisted.fetchedAt < ALL_MANGA_CACHE_TTL_MS
  ) {
    allMangaCache = persisted.data;
    allMangaCacheFetchedAt = persisted.fetchedAt;
    return allMangaCache;
  }

  const res = persisted?.etag
    ? await fetchWithTimeout(`${API_BASE}/all`, {
        headers: { "If-None-Match": persisted.etag },
      })
    : await fetchWithTimeout(`${API_BASE}/all`);
  if (res.status === 304 && persisted) {
    allMangaCache = persisted.data;
    allMangaCacheFetchedAt = now;
    await storageSetSingle(ALL_MANGA_CACHE_KEY, {
      ...persisted,
      fetchedAt: now,
    });
    return allMangaCache;
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const etag = res.headers?.get?.("ETag") || null;
  const data = await res.json();
  allMangaCache = Array.isArray(data) ? data : [];
  allMangaCacheFetchedAt = now;
  await storageSetSingle(ALL_MANGA_CACHE_KEY, {
    data: allMangaCache,
    etag,
    fetchedAt: now,
  });
  return allMangaCache;
}
// web-ext run in build dir
