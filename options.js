const inactivityInput = document.getElementById("inactivityMinutes");
const checkIntervalInput = document.getElementById("checkIntervalMinutes");
const ignorePinnedInput = document.getElementById("ignorePinned");
const ignoreAudibleInput = document.getElementById("ignoreAudible");

const whitelistTextarea = document.getElementById("whitelistPatterns");
const refreshRulesTextarea = document.getElementById("refreshRules");

const saveBtn = document.getElementById("saveBtn");
const statusSpan = document.getElementById("status");

function setStatus(message, timeout = 1500) {
  statusSpan.textContent = message;
  if (timeout > 0) {
    setTimeout(() => {
      statusSpan.textContent = "";
    }, timeout);
  }
}

function linesFromTextarea(text) {
  return (text || "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
}

function parseRefreshRules(text) {
  // format: pattern | minutes | safeMode
  // safeMode optional, defaults true
  const rules = [];
  const lines = linesFromTextarea(text);

  for (const line of lines) {
    const parts = line.split("|").map((p) => p.trim());
    const pattern = parts[0] || "";
    const minutesRaw = parts[1] || "";
    const safeRaw = parts[2];

    const intervalMinutes = Math.max(1, Number(minutesRaw) || 1);
    const safeMode = safeRaw == null ? true : safeRaw.toLowerCase() !== "false";

    if (!pattern) continue;

    rules.push({ pattern, intervalMinutes, safeMode });
  }

  return rules;
}

function refreshRulesToText(rules) {
  if (!Array.isArray(rules) || rules.length === 0) return "";
  return rules
    .map((r) => `${r.pattern} | ${r.intervalMinutes} | ${r.safeMode !== false}`)
    .join("\n");
}

async function loadSettings() {
  chrome.runtime.sendMessage({ type: "GET_SETTINGS" }, (response) => {
    if (!response || !response.ok) {
      setStatus("Failed to load settings");
      return;
    }
    const s = response.settings;

    inactivityInput.value = s.inactivityMinutes;
    checkIntervalInput.value = s.checkIntervalMinutes;
    ignorePinnedInput.checked = !!s.ignorePinned;
    ignoreAudibleInput.checked = !!s.ignoreAudible;

    whitelistTextarea.value = (s.whitelistPatterns || []).join("\n");
    refreshRulesTextarea.value = refreshRulesToText(s.refreshRules || []);
  });
}

async function saveSettings() {
  const inactivityMinutes = Number(inactivityInput.value) || 1;
  const checkIntervalMinutes = Number(checkIntervalInput.value) || 1;

  const ignorePinned = !!ignorePinnedInput.checked;
  const ignoreAudible = !!ignoreAudibleInput.checked;

  const whitelistPatterns = linesFromTextarea(whitelistTextarea.value);

  const refreshRules = parseRefreshRules(refreshRulesTextarea.value);

  chrome.runtime.sendMessage(
    {
      type: "UPDATE_SETTINGS",
      payload: {
        inactivityMinutes: Math.max(1, inactivityMinutes),
        checkIntervalMinutes: Math.max(1, checkIntervalMinutes),
        ignorePinned,
        ignoreAudible,
        whitelistPatterns,
        refreshRules
      }
    },
    (response) => {
      if (!response || !response.ok) {
        setStatus("Failed to save settings");
        return;
      }
      setStatus("Settings saved");
    }
  );
}

document.addEventListener("DOMContentLoaded", loadSettings);
saveBtn.addEventListener("click", saveSettings);
