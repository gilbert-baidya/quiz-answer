// popup.js — Extension popup logic

document.addEventListener("DOMContentLoaded", init);

async function init() {
  // Load saved settings
  const settings = await chrome.storage.local.get([
    "apiKey",
    "language",
    "autoScan",
    "saveFormat",
  ]);

  if (settings.apiKey) document.getElementById("apiKey").value = settings.apiKey;
  if (settings.language) document.getElementById("language").value = settings.language;
  if (settings.autoScan) document.getElementById("autoScan").checked = settings.autoScan;
  if (settings.saveFormat) {
    const radio = document.querySelector(`input[name="saveFormat"][value="${settings.saveFormat}"]`);
    if (radio) radio.checked = true;
  }

  // Auto-save API key as user types
  document.getElementById("apiKey").addEventListener("input", (e) => {
    const key = e.target.value.trim();
    if (key) {
      chrome.storage.local.set({ apiKey: key });
      showStatus("🔑 API key saved!", "success");
    }
  });

  // Button handlers
  document.getElementById("saveSettingsBtn").addEventListener("click", saveSettings);
  document.getElementById("analyzeBtn").addEventListener("click", analyzePage);
  document.getElementById("saveLessonBtn").addEventListener("click", saveLesson);
  document.getElementById("autoAnswerBtn").addEventListener("click", () => sendAutoAnswer("autoAnswer"));
  document.getElementById("autoAnswerAllBtn").addEventListener("click", () => sendAutoAnswer("autoAnswerAll"));
  document.getElementById("autoNextBtn").addEventListener("click", () => sendAutoAnswer("autoAnswerNext"));
  document.getElementById("stopAutoBtn").addEventListener("click", async () => {
    await chrome.storage.local.set({ autoAnswerAllRunning: false, autoAnswerNextRunning: false });
    showStatus("⏹ Auto-answer stopped.", "success");
  });
}

async function sendAutoAnswer(action) {
  const inputKey = document.getElementById("apiKey").value.trim();
  if (inputKey) await chrome.storage.local.set({ apiKey: inputKey });

  const { apiKey } = await chrome.storage.local.get("apiKey");
  if (!apiKey) {
    showStatus("⚠️ Please set your API key first.", "error");
    return;
  }

  showStatus(action === "autoAnswerAll" ? "🚀 Auto-answering all questions..." : "🤖 Auto-answering current question...", "loading");

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    }).catch(() => {});
    await chrome.scripting.insertCSS({
      target: { tabId: tab.id },
      files: ["overlay.css"],
    }).catch(() => {});

    setTimeout(() => {
      chrome.tabs.sendMessage(tab.id, { action }, (response) => {
        if (chrome.runtime.lastError) {
          showStatus("❌ Could not connect to page. Try refreshing.", "error");
          return;
        }
        if (response && response.status === "started") {
          showStatus("🤖 Working... watch the page!", "success");
        } else {
          showStatus("❌ Failed to start auto-answer.", "error");
        }
      });
    }, 300);
  } catch (err) {
    showStatus(`❌ Error: ${err.message}`, "error");
  }
}

function showStatus(message, type) {
  const el = document.getElementById("status");
  el.textContent = message;
  el.className = `status ${type}`;
  if (type !== "loading") {
    setTimeout(() => { el.className = "status"; }, 4000);
  }
}

async function saveSettings() {
  const apiKey = document.getElementById("apiKey").value.trim();
  const language = document.getElementById("language").value;
  const autoScan = document.getElementById("autoScan").checked;
  const saveFormat = document.querySelector('input[name="saveFormat"]:checked').value;

  if (!apiKey) {
    showStatus("⚠️ Please enter an API key.", "error");
    return;
  }

  await chrome.storage.local.set({ apiKey, language, autoScan, saveFormat });
  showStatus("✅ Settings saved!", "success");
}

async function analyzePage() {
  // Auto-save key from input if present
  const inputKey = document.getElementById("apiKey").value.trim();
  if (inputKey) await chrome.storage.local.set({ apiKey: inputKey });

  const { apiKey } = await chrome.storage.local.get("apiKey");
  if (!apiKey) {
    showStatus("⚠️ Please set your API key first.", "error");
    return;
  }

  showStatus("🔍 Analyzing page...", "loading");

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // Inject content script if not already loaded
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    }).catch(() => {});
    await chrome.scripting.insertCSS({
      target: { tabId: tab.id },
      files: ["overlay.css"],
    }).catch(() => {});

    // Small delay to let script initialize
    setTimeout(() => {
      chrome.tabs.sendMessage(tab.id, { action: "analyzePage" }, (response) => {
        if (chrome.runtime.lastError) {
          showStatus("❌ Could not connect to page. Try refreshing.", "error");
          return;
        }
        if (response && response.status === "started") {
          showStatus("🧠 AI is analyzing... check the page overlay.", "success");
        } else {
          showStatus("❌ Analysis failed.", "error");
        }
      });
    }, 300);
  } catch (err) {
    showStatus(`❌ Error: ${err.message}`, "error");
  }
}

async function saveLesson() {
  // Auto-save key from input if present
  const inputKey = document.getElementById("apiKey").value.trim();
  if (inputKey) await chrome.storage.local.set({ apiKey: inputKey });

  const { apiKey, language, saveFormat } = await chrome.storage.local.get([
    "apiKey", "language", "saveFormat",
  ]);

  if (!apiKey) {
    showStatus("⚠️ Please set your API key first.", "error");
    return;
  }

  showStatus("📚 Extracting lesson content...", "loading");

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // Inject content script if not already loaded
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    }).catch(() => {});
    await chrome.scripting.insertCSS({
      target: { tabId: tab.id },
      files: ["overlay.css"],
    }).catch(() => {});

    setTimeout(() => {
      chrome.tabs.sendMessage(tab.id, {
        action: "saveLesson",
        language: language || "English",
        format: saveFormat || "txt",
      }, (response) => {
        if (chrome.runtime.lastError) {
          showStatus("❌ Could not connect to page. Try refreshing.", "error");
          return;
        }
        if (response && response.status === "started") {
          showStatus("📚 Extracting and translating... please wait.", "success");
        } else {
          showStatus("❌ Lesson extraction failed.", "error");
        }
      });
    }, 300);
  } catch (err) {
    showStatus(`❌ Error: ${err.message}`, "error");
  }
}
