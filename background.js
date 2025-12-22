// background.js (Manifest V3 service worker)

const STORAGE_KEY_SETTINGS = "settings";
const STORAGE_KEY_LAST_ACTIVE = "lastActiveById";

const ALARM_SUSPEND = "TAB_SUSPENDER_CHECK";
const ALARM_REFRESH = "TAB_REFRESH_CHECK";

// Defaults
const DEFAULT_SETTINGS = {
  inactivityMinutes: 15,
  checkIntervalMinutes: 5,
  ignorePinned: true,
  ignoreAudible: true,

  // NEW: whitelist patterns (never suspend)
  // examples:
  // - chatgpt.com
  // - .openai.com
  // - https://intranet.local/*
  whitelistPatterns: ["chatgpt.com"],

  // NEW: auto-refresh rules
  // one per line in options, parsed to objects:
  // { pattern: "https://example.com/dashboard*", intervalMinutes: 5, safeMode: true }
  refreshRules: []
};

/**
 * Storage helpers
 */
async function getSettings() {
  const result = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...(result[STORAGE_KEY_SETTINGS] || {}) };
}

async function setSettings(settings) {
  await chrome.storage.local.set({
    [STORAGE_KEY_SETTINGS]: { ...DEFAULT_SETTINGS, ...settings }
  });
}

async function getLastActiveMap() {
  const result = await chrome.storage.local.get(STORAGE_KEY_LAST_ACTIVE);
  return result[STORAGE_KEY_LAST_ACTIVE] || {};
}

async function setLastActiveMap(map) {
  await chrome.storage.local.set({ [STORAGE_KEY_LAST_ACTIVE]: map });
}

async function updateLastActive(tabId) {
  const map = await getLastActiveMap();
  map[String(tabId)] = Date.now();
  await setLastActiveMap(map);
}

async function cleanupLastActiveMap(openTabs) {
  const map = await getLastActiveMap();
  const openIds = new Set(openTabs.map((t) => String(t.id)));
  let changed = false;

  for (const key of Object.keys(map)) {
    if (!openIds.has(key)) {
      delete map[key];
      changed = true;
    }
  }

  if (changed) await setLastActiveMap(map);
}

/**
 * URL helpers
 */
function isHttpUrl(url) {
  if (!url) return false;
  return url.startsWith("http://") || url.startsWith("https://");
}

/**
 * Pattern matching:
 * - "chatgpt.com" matches chatgpt.com + subdomains
 * - ".openai.com" suffix match
 * - "https://example.com/path*" wildcard match on full URL
 */
function matchesPattern(url, patternRaw) {
  if (!url || !patternRaw) return false;

  let pattern = String(patternRaw).trim();
  if (!pattern) return false;

  // Normalize
  pattern = pattern.replace(/^https?:\/\//, (m) => m.toLowerCase());

  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    const full = url.toLowerCase();

    // Suffix match .example.com
    if (pattern.startsWith(".")) {
      const suffix = pattern.toLowerCase();
      return host.endsWith(suffix);
    }

    // If pattern looks like a URL (contains "://" or "/")
    if (pattern.includes("://") || pattern.includes("/")) {
      // Wildcard match on full URL
      const rx = wildcardToRegExp(pattern.toLowerCase());
      return rx.test(full);
    }

    // Otherwise treat as domain match: example.com matches subdomains too
    const domain = pattern.toLowerCase();
    return host === domain || host.endsWith("." + domain);
  } catch {
    return false;
  }
}

function wildcardToRegExp(wildcard) {
  // Escape regex special chars except '*'
  const escaped = wildcard.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const regexStr = "^" + escaped.replace(/\*/g, ".*") + "$";
  return new RegExp(regexStr);
}

function isWhitelisted(url, whitelistPatterns) {
  if (!isHttpUrl(url)) return false;
  if (!Array.isArray(whitelistPatterns)) return false;

  for (const p of whitelistPatterns) {
    if (matchesPattern(url, p)) return true;
  }
  return false;
}

/**
 * SUSPEND loop
 */
async function checkAndSuspendTabs() {
  const settings = await getSettings();
  const { inactivityMinutes, ignorePinned, ignoreAudible, whitelistPatterns } = settings;

  const inactivityMs = Math.max(1, inactivityMinutes) * 60 * 1000;
  const now = Date.now();

  const tabs = await chrome.tabs.query({});
  await cleanupLastActiveMap(tabs);

  const lastActiveMap = await getLastActiveMap();

  for (const tab of tabs) {
    if (tab.id == null) continue;
    const tabId = tab.id;

    // Skip non-web pages
    if (!isHttpUrl(tab.url)) continue;

    // Never suspend whitelisted URLs
    if (isWhitelisted(tab.url, whitelistPatterns)) {
      // keep it "fresh" so it doesn't instantly suspend if removed from whitelist later
      lastActiveMap[String(tabId)] = now;
      continue;
    }

    // Never suspend active tab
    if (tab.active) {
      lastActiveMap[String(tabId)] = now;
      continue;
    }

    // Skip already discarded
    if (tab.discarded) continue;

    // Skip pinned if enabled
    if (ignorePinned && tab.pinned) continue;

    // Skip audible if enabled
    if (ignoreAudible && tab.audible) continue;

    // Init timestamp if missing
    if (!lastActiveMap[String(tabId)]) {
      lastActiveMap[String(tabId)] = now;
      continue;
    }

    const inactiveFor = now - lastActiveMap[String(tabId)];
    if (inactiveFor >= inactivityMs) {
      try {
        await chrome.tabs.discard(tabId);
        lastActiveMap[String(tabId)] = now;
      } catch (e) {
        console.warn("Failed to discard tab", tabId, e);
      }
    }
  }

  await setLastActiveMap(lastActiveMap);
}

/**
 * Refresh rules
 *
 * refreshRules[] items:
 * {
 *   pattern: string,
 *   intervalMinutes: number,
 *   safeMode: boolean
 * }
 *
 * We track next refresh scheduling in memory (service worker may sleep),
 * so we persist "lastRefreshByTabId" inside STORAGE_KEY_LAST_ACTIVE as a nested map
 * to keep it simple and avoid additional storage keys.
 */

function getRefreshStateFromMap(map) {
  if (!map.__refreshState) map.__refreshState = {};
  return map.__refreshState;
}

async function checkAndRefreshTabs() {
  const settings = await getSettings();
  const { refreshRules } = settings;

  if (!Array.isArray(refreshRules) || refreshRules.length === 0) return;

  const now = Date.now();
  const tabs = await chrome.tabs.query({});

  const lastActiveMap = await getLastActiveMap();
  const refreshState = getRefreshStateFromMap(lastActiveMap);

  for (const tab of tabs) {
    if (tab.id == null) continue;
    if (!isHttpUrl(tab.url)) continue;

    const rule = findMatchingRefreshRule(tab.url, refreshRules);
    if (!rule) continue;

    const intervalMinutes = Math.max(1, Number(rule.intervalMinutes) || 1);
    const intervalMs = intervalMinutes * 60 * 1000;

    const key = String(tab.id);
    const lastRefresh = Number(refreshState[key] || 0);

    if (now - lastRefresh < intervalMs) continue;

    // SAFE MODE:
    // We cannot fully detect POST history reliably from SW.
    // But we can avoid forcing reload of suspicious pages by using tab.url navigation,
    // and by skipping pages likely to be in a "form submit" flow (heuristic).
    const safeMode = rule.safeMode !== false;

    try {
      if (safeMode) {
        // Heuristic skip for URLs that commonly represent form submission / stateful actions
        if (looksLikeFormFlow(tab.url)) {
          continue;
        }

        // Navigate to same URL (GET). This reduces chance of "resubmit form" prompt.
        await chrome.tabs.update(tab.id, { url: tab.url });
      } else {
        // Hard refresh (may trigger resubmit prompt if the page was POST)
        await chrome.tabs.reload(tab.id);
      }

      refreshState[key] = now;
    } catch (e) {
      console.warn("Failed to refresh tab", tab.id, tab.url, e);
    }
  }

  await setLastActiveMap(lastActiveMap);
}

function findMatchingRefreshRule(url, refreshRules) {
  for (const r of refreshRules) {
    if (!r || !r.pattern) continue;
    if (matchesPattern(url, r.pattern)) return r;
  }
  return null;
}

function looksLikeFormFlow(url) {
  // Only a heuristic. You can customize.
  const lower = url.toLowerCase();

  // Typical patterns where refresh may cause actions to repeat
  const risky = [
    "/checkout",
    "/payment",
    "/pay",
    "/order",
    "/submit",
    "/confirm",
    "/confirmation",
    "/login",
    "/signin",
    "/auth",
    "callback",
    "return_url=",
    "redirect_uri=",
    "state=",
    "code="
  ];

  return risky.some((p) => lower.includes(p));
}

/**
 * Alarm setup
 */
async function ensureAlarms() {
  const settings = await getSettings();

  const checkIntervalMinutes = Math.max(1, settings.checkIntervalMinutes || 1);

  // Suspend alarm
  await chrome.alarms.clear(ALARM_SUSPEND);
  await chrome.alarms.create(ALARM_SUSPEND, {
    periodInMinutes: checkIntervalMinutes
  });

  // Refresh alarm: we can reuse same interval to keep it simple.
  // If you want, you can split a dedicated refreshIntervalMinutes later.
  await chrome.alarms.clear(ALARM_REFRESH);
  await chrome.alarms.create(ALARM_REFRESH, {
    periodInMinutes: 1
  });
}

/**
 * Lifecycle
 */
chrome.runtime.onInstalled.addListener(async () => {
  const result = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
  if (!result[STORAGE_KEY_SETTINGS]) {
    await setSettings(DEFAULT_SETTINGS);
  }
  await ensureAlarms();
});

chrome.runtime.onStartup?.addListener(async () => {
  await ensureAlarms();
});

/**
 * Activity tracking
 */
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  await updateLastActive(tabId);
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (changeInfo.status === "complete" || changeInfo.audible === true) {
    await updateLastActive(tabId);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const map = await getLastActiveMap();
  if (map[String(tabId)]) {
    delete map[String(tabId)];
  }
  if (map.__refreshState && map.__refreshState[String(tabId)]) {
    delete map.__refreshState[String(tabId)];
  }
  await setLastActiveMap(map);
});

/**
 * Alarm tick
 */
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_SUSPEND) {
    await checkAndSuspendTabs();
  }
  if (alarm.name === ALARM_REFRESH) {
    await checkAndRefreshTabs();
  }
});

/**
 * Options messaging
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "UPDATE_SETTINGS") {
    (async () => {
      await setSettings(message.payload || {});
      await ensureAlarms();
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message?.type === "GET_SETTINGS") {
    (async () => {
      const settings = await getSettings();
      sendResponse({ ok: true, settings });
    })();
    return true;
  }
});
