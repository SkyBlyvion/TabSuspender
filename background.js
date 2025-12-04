// background.js (Manifest V3 service worker)

// Clés de stockage
const STORAGE_KEY_SETTINGS = "settings";
const STORAGE_KEY_LAST_ACTIVE = "lastActiveById";

// Valeurs par défaut
const DEFAULT_SETTINGS = {
  inactivityMinutes: 1,       // suspend après 15 minutes d'inactivité
  checkIntervalMinutes: 1,     // check toutes les 5 minutes
  ignorePinned: true,
  ignoreAudible: true
};

// Récupère les settings stockés (ou valeurs par défaut)
async function getSettings() {
  const result = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...(result[STORAGE_KEY_SETTINGS] || {}) };
}

// Sauve les settings
async function setSettings(settings) {
  await chrome.storage.local.set({
    [STORAGE_KEY_SETTINGS]: { ...DEFAULT_SETTINGS, ...settings }
  });
}

// Récupère la map des derniers timestamps d'activité
async function getLastActiveMap() {
  const result = await chrome.storage.local.get(STORAGE_KEY_LAST_ACTIVE);
  return result[STORAGE_KEY_LAST_ACTIVE] || {};
}

// Sauvegarde la map des derniers timestamps d'activité
async function setLastActiveMap(map) {
  await chrome.storage.local.set({ [STORAGE_KEY_LAST_ACTIVE]: map });
}

// Met à jour le timestamp d'un onglet
async function updateLastActive(tabId) {
  const map = await getLastActiveMap();
  const now = Date.now();
  map[String(tabId)] = now;
  await setLastActiveMap(map);
}

// Nettoie la map pour retirer les onglets fermés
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

  if (changed) {
    await setLastActiveMap(map);
  }
}

// Fonction principale de check + suspend
async function checkAndSuspendTabs() {
  const settings = await getSettings();
  const {
    inactivityMinutes,
    ignorePinned,
    ignoreAudible
  } = settings;

  const inactivityMs = inactivityMinutes * 60 * 1000;
  const now = Date.now();

  // Récupère tous les onglets
  const tabs = await chrome.tabs.query({});

  // Nettoie la map des onglets qui n'existent plus
  await cleanupLastActiveMap(tabs);

  const lastActiveMap = await getLastActiveMap();

  for (const tab of tabs) {
    if (tab.id == null) continue;

    const tabId = tab.id;

    // Ne jamais suspendre un onglet actif dans sa fenêtre
    if (tab.active) {
      lastActiveMap[String(tabId)] = now;
      continue;
    }

    // Ignore les onglets déjà discardés
    if (tab.discarded) {
      continue;
    }

    // Ignore les onglets épinglés si option activée
    if (ignorePinned && tab.pinned) {
      continue;
    }

    // Ignore les onglets audibles si option activée
    if (ignoreAudible && tab.audible) {
      continue;
    }

    // Initialise le timestamp pour les onglets qui n'en ont pas encore
    if (!lastActiveMap[String(tabId)]) {
      lastActiveMap[String(tabId)] = now;
      continue;
    }

    const lastActive = lastActiveMap[String(tabId)];
    const inactiveFor = now - lastActive;

    if (inactiveFor >= inactivityMs) {
      try {
        // chrome.tabs.discard renvoie une Promise (MV3)
        await chrome.tabs.discard(tabId);
        // On met à jour le timestamp pour éviter de spammer
        lastActiveMap[String(tabId)] = now;
      } catch (e) {
        // En cas d'erreur (onglet non discardable, etc.), on ignore
        console.warn("Failed to discard tab", tabId, e);
      }
    }
  }

  await setLastActiveMap(lastActiveMap);
}

// Création / mise à jour de l'alarme périodique
async function ensureAlarm() {
  const settings = await getSettings();
  const { checkIntervalMinutes } = settings;

  await chrome.alarms.clear("TAB_SUSPENDER_CHECK");

  await chrome.alarms.create("TAB_SUSPENDER_CHECK", {
    periodInMinutes: Math.max(1, checkIntervalMinutes)
  });
}

// Événement : l’extension vient d’être installée ou mise à jour
chrome.runtime.onInstalled.addListener(async () => {
  const result = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
  if (!result[STORAGE_KEY_SETTINGS]) {
    await setSettings(DEFAULT_SETTINGS);
  }
  await ensureAlarm();
});

// Événement : le service worker se réveille
chrome.runtime.onStartup?.addListener(async () => {
  await ensureAlarm();
});

// Événement : activation d’un onglet -> on met à jour son timestamp
chrome.tabs.onActivated.addListener(async (activeInfo) => {
  const { tabId } = activeInfo;
  await updateLastActive(tabId);
});

// Événement : mise à jour d’un onglet
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // Si l’onglet vient de finir de charger ou devient audible, on peut le considérer comme "actif récemment"
  if (changeInfo.status === "complete" || changeInfo.audible === true) {
    await updateLastActive(tabId);
  }
});

// Événement : fermeture d’un onglet -> nettoyage de la map
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const map = await getLastActiveMap();
  if (map[String(tabId)]) {
    delete map[String(tabId)];
    await setLastActiveMap(map);
  }
});

// Événement : l’alarme périodique se déclenche
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === "TAB_SUSPENDER_CHECK") {
    await checkAndSuspendTabs();
  }
});

// Message depuis la page d’options pour mettre à jour les settings
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "UPDATE_SETTINGS") {
    (async () => {
      await setSettings(message.payload || {});
      await ensureAlarm();
      sendResponse({ ok: true });
    })();
    // Indique qu'on va répondre de façon async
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
