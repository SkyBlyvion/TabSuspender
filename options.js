// options.js

const inactivityInput = document.getElementById("inactivityMinutes");
const checkIntervalInput = document.getElementById("checkIntervalMinutes");
const ignorePinnedInput = document.getElementById("ignorePinned");
const ignoreAudibleInput = document.getElementById("ignoreAudible");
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

async function loadSettings() {
  chrome.runtime.sendMessage({ type: "GET_SETTINGS" }, (response) => {
    if (!response || !response.ok) {
      setStatus("Failed to load settings");
      return;
    }
    const s = response.settings;
    inactivityInput.value = s.inactivityMinutes;
    checkIntervalInput.value = s.checkIntervalMinutes;
    ignorePinnedInput.checked = s.ignorePinned;
    ignoreAudibleInput.checked = s.ignoreAudible;
  });
}

async function saveSettings() {
  const inactivityMinutes = Number(inactivityInput.value) || 1;
  const checkIntervalMinutes = Number(checkIntervalInput.value) || 1;
  const ignorePinned = !!ignorePinnedInput.checked;
  const ignoreAudible = !!ignoreAudibleInput.checked;

  chrome.runtime.sendMessage(
    {
      type: "UPDATE_SETTINGS",
      payload: {
        inactivityMinutes: Math.max(1, inactivityMinutes),
        checkIntervalMinutes: Math.max(1, checkIntervalMinutes),
        ignorePinned,
        ignoreAudible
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

document.addEventListener("DOMContentLoaded", () => {
  loadSettings();
});

saveBtn.addEventListener("click", () => {
  saveSettings();
});
