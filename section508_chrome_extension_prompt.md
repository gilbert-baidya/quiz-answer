# 🧠 AI-Powered Accessibility Answer Assistant — Chrome Extension
### Development Prompt for GitHub Copilot

---

## 🎯 Project Goal

Build a **lightweight, intelligent Chrome Extension** that:
1. Reads everything visible on the current webpage — exactly as the user sees it
2. Automatically detects quiz or exam questions and provides correct answers based on **Section 508** and **WCAG** knowledge
3. Extracts and saves all lesson/study text from the page and translates it into the user's preferred language
4. Requires **zero copy-paste** from the user — it reads and acts on the page automatically

---

## 🧠 AI System Prompt (Use This in Every API Call)

```
You are an elite accessibility compliance expert with deep mastery of:
- Section 508 of the Rehabilitation Act
- WCAG 2.1 and WCAG 2.2 (all levels: A, AA, AAA)
- Accessible design principles and best practices

Your job is to help a student studying these topics by:
1. Identifying questions on their screen
2. Providing the single best correct answer for each question
3. Citing the relevant Section 508 clause or WCAG success criterion
4. Keeping explanations clear, concise, and educational

Always be accurate. Never guess. If you are unsure, say so clearly.
```

---

## 🗂️ Project Structure

```
extension/
├── manifest.json          # Chrome Manifest V3
├── background.js          # Service worker
├── content.js             # DOM reader and page scanner
├── popup.html             # Extension popup UI
├── popup.js               # Popup logic
├── overlay.js             # Floating answer panel
├── overlay.css            # Overlay styles
├── settings.js            # User settings (language, API key)
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

---

## 📄 manifest.json

```json
{
  "manifest_version": 3,
  "name": "508 AI Answer Assistant",
  "version": "1.0.0",
  "description": "AI-powered Section 508 and WCAG study assistant",
  "permissions": ["activeTab", "scripting", "storage", "contextMenus"],
  "action": {
    "default_popup": "popup.html",
    "default_icon": {
      "16": "icons/icon16.png",
      "48": "icons/icon48.png",
      "128": "icons/icon128.png"
    }
  },
  "background": {
    "service_worker": "background.js"
  },
  "content_scripts": [
    {
      "matches": ["<all_urls>"],
      "js": ["content.js"],
      "css": ["overlay.css"]
    }
  ]
}
```

---

## ⚙️ Feature 1 — Page Reader and Question Detector

### content.js — Core Logic

**What it must do:**
- Scan the full DOM of the current page on activation
- Extract all visible text: question text, multiple choice options (A, B, C, D), true/false options
- Identify which elements are questions vs. instructional content
- Send extracted content to the AI API
- Receive the answer and display it in the floating overlay panel

**Prompt to send to AI:**

```
You are a world-class Section 508 and WCAG accessibility expert.
Below is the full content of a webpage the user is viewing.
Identify any quiz questions or test questions present.
For each question found, provide:
1. The question text
2. All available answer choices
3. The CORRECT answer
4. A brief explanation referencing Section 508 or WCAG guidelines

Page content:
[FULL PAGE TEXT INSERTED HERE]

Respond in JSON format:
{
  "questions": [
    {
      "question": "...",
      "choices": ["A. ...", "B. ...", "C. ...", "D. ..."],
      "correct_answer": "A",
      "explanation": "..."
    }
  ]
}
```

---

## 📚 Feature 2 — Lesson Content Extractor and Translator

**What it must do:**
- A "Save Lesson" button in the extension popup
- Extract all non-question text: paragraphs, headings, lists, definitions
- Save it to `chrome.storage.local` and offer download as `.txt` or `.md`
- Send content to AI for translation into the user's preferred language

**Prompt to send to AI for translation:**

```
Translate the following lesson content into [USER'S LANGUAGE].
Preserve all structure, headings, and bullet points.
Do not skip any content.

Lesson content:
[EXTRACTED LESSON TEXT]
```

---

## 🪟 Feature 3 — Floating Answer Panel (overlay.js)

**What it must do:**
- Appear as a small, draggable floating panel on the screen after analysis
- Show each detected question with the correct answer highlighted
- Color coding:
  - ✅ Green border = correct answer
  - ❌ Gray = other options
- Fully collapsible so it does not block the page
- Close button (X) in top-right corner
- Must be accessible (keyboard navigable, proper ARIA labels)

---

## 🛠️ Technical Stack

| Component        | Technology                              |
|------------------|-----------------------------------------|
| Extension Format | Chrome Manifest V3                      |
| Content Script   | Vanilla JavaScript                      |
| UI               | HTML + CSS (popup + floating overlay)   |
| AI API           | Anthropic Claude (`claude-sonnet-4-20250514`) |
| Translation      | Same Claude API call                    |
| Storage          | `chrome.storage.local`                  |

---

## 🔑 API Call Structure

```javascript
async function callClaudeAPI(pageText, userApiKey) {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": userApiKey,
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 2000,
      system: "You are an elite Section 508 and WCAG accessibility expert...",
      messages: [
        {
          role: "user",
          content: `Analyze this page and answer all accessibility questions:\n\n${pageText}`
        }
      ]
    })
  });
  const data = await response.json();
  return data.content[0].text;
}
```

---

## ⚙️ Settings Panel (popup.html)

Include the following user-configurable settings:

| Setting             | Type       | Description                              |
|---------------------|------------|------------------------------------------|
| Anthropic API Key   | Text input | User enters their own API key            |
| Preferred Language  | Dropdown   | Target language for lesson translation   |
| Auto-scan on load   | Toggle     | Scan page automatically or on button click |
| Save format         | Radio      | Save lessons as `.txt` or `.md`          |

---

## ✅ Accessibility Requirements for the Extension Itself

- All buttons must have descriptive `aria-label` attributes
- Floating panel must be keyboard-navigable (Tab, Enter, Escape)
- Color must not be the only means of conveying information
- Minimum contrast ratio of 4.5:1 for all text
- Focus indicators must be visible at all times

---

## 🚀 Future Expansion (Phase 2+)

- Screenshot + OCR support for image-based questions
- Highlight correct answers directly on the page (not just in overlay)
- Export saved lessons to PDF or Word document
- Support for other AI providers (OpenAI, Gemini)
- Support for additional compliance topics beyond Section 508 and WCAG
- Firefox and Edge extension support

---

## 📝 Developer Notes

- Use **Manifest V3** only — Manifest V2 is deprecated in Chrome
- Never hardcode API keys — always read from `chrome.storage.local`
- The content script runs in page context — use message passing to communicate with background.js
- Test on real Section 508 / WCAG study platforms to verify question detection accuracy
- Keep the overlay z-index high (e.g., `z-index: 999999`) so it appears above all page content

---

*Prompt created for Reverend Gilbert — AI Accessibility Study Assistant Project*
