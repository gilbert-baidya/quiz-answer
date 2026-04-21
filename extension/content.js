// content.js — DOM reader, question detector, and message handler

(function () {
  "use strict";

  // Allow re-injection with updated code
  if (window.__508AssistantLoaded) {
    // Already loaded — just re-register message listener
  }
  window.__508AssistantLoaded = true;

  // ─── Message listener ───
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "analyzePage") {
      analyzePage();
      sendResponse({ status: "started" });
    } else if (request.action === "saveLesson") {
      saveLesson(request.language, request.format);
      sendResponse({ status: "started" });
    } else if (request.action === "autoAnswer") {
      autoAnswer(false);
      sendResponse({ status: "started" });
    } else if (request.action === "autoAnswerAll") {
      autoAnswer(true);
      sendResponse({ status: "started" });
    } else if (request.action === "autoAnswerNext") {
      autoAnswerNext();
      sendResponse({ status: "started" });
    }
    return true;
  });

  // Auto-scan check
  chrome.storage.local.get(["autoScan", "autoAnswerAllRunning", "autoAnswerNextRunning"], ({ autoScan, autoAnswerAllRunning, autoAnswerNextRunning }) => {
    if (autoAnswerAllRunning) {
      setTimeout(() => autoAnswer(true), 2000);
    } else if (autoAnswerNextRunning) {
      setTimeout(() => autoAnswerNext(), 2000);
    } else if (autoScan) {
      setTimeout(analyzePage, 2000);
    }
  });

  // ─── Analyze Page ───
  async function analyzePage() {
    // FIRST: Try to extract answers directly from the page (review pages)
    const directResults = extractAnswersFromPage();
    console.log('[508 Assistant] Direct extraction found:', directResults.questions.length, 'questions');
    if (directResults.questions.length > 0) {
      console.log('[508 Assistant] Using direct extraction (no AI needed)');
      showOverlay(directResults);
      return;
    }

    console.log('[508 Assistant] No direct answers found, falling back to AI...');
    // FALLBACK: No answers found on page — use AI for unanswered quizzes
    const pageText = extractAllVisibleText();

    if (!pageText || pageText.length < 50) {
      showOverlay({
        questions: [],
        error: "Not enough text found on this page to analyze.",
      });
      return;
    }

    showOverlay({ questions: [], loading: true });

    try {
      const response = await chrome.runtime.sendMessage({
        action: "callClaude",
        pageText: pageText.substring(0, 30000),
      });

      if (response.success) {
        showOverlay(response.data);
      } else {
        showOverlay({ questions: [], error: response.error });
      }
    } catch (err) {
      showOverlay({ questions: [], error: err.message });
    }
  }

  // ─── Direct Page Answer Extractor (no AI needed) ───
  function extractAnswersFromPage() {
    const questions = [];

    // Strategy: Find all elements containing "The correct answer is" by walking the DOM
    const allElements = document.querySelectorAll("*");
    const answerElements = [];

    for (const el of allElements) {
      // Only check leaf-ish elements (avoid matching parent containers)
      const text = el.innerText || el.textContent || "";
      if (text.length > 5000) continue; // skip large containers

      const match = text.match(/^The correct answer is[:\.\s]+(.+)/i);
      if (match && match[1].trim().length > 5) {
        answerElements.push({
          element: el,
          answerText: match[1].trim().replace(/\.+$/, "").trim(),
        });
      }
    }

    console.log(`[508] Found ${answerElements.length} answer elements on page`);

    if (answerElements.length === 0) return { questions: [] };

    // For each answer element, walk UP to find the parent question container,
    // then extract question text and choices
    for (let i = 0; i < answerElements.length; i++) {
      const { element: ansEl, answerText } = answerElements[i];

      // Walk up to find a container that has question + choices + answer
      let container = ansEl.parentElement;
      for (let depth = 0; depth < 10; depth++) {
        if (!container || container === document.body) break;
        const containerText = container.innerText || "";
        // Good container should have choices (a. b. c. d.) and a question mark
        if (containerText.includes("a.") && containerText.includes("b.") && containerText.includes("?")) {
          break;
        }
        container = container.parentElement;
      }

      if (!container || container === document.body) {
        // Fallback: just use a large area around the answer
        container = ansEl.parentElement?.parentElement?.parentElement || ansEl.parentElement;
      }

      const blockText = container ? container.innerText : "";
      const lines = blockText.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);

      // Find question text (line with "?")
      let questionText = `Question ${i + 1}`;
      for (const line of lines) {
        if (
          line.includes("?") &&
          line.length > 15 &&
          !/^(Question\s+\d|Status|Started|Completed|Duration|Grade|Feedback)/i.test(line) &&
          !/^The correct answer/i.test(line)
        ) {
          questionText = line;
          break;
        }
      }

      // Find choices - look for lines starting with a. b. c. d.
      const choices = [];
      for (const line of lines) {
        const cm = line.match(/^([a-d])\.\s+(.+)/i);
        if (cm && !line.match(/^The correct answer/i)) {
          choices.push({
            letter: cm[1].toLowerCase(),
            text: cm[2].trim(),
            full: `${cm[1].toLowerCase()}. ${cm[2].trim()}`,
          });
        }
      }

      // Match answer text to choice letter
      let correctLetter = "?";
      const ansLower = answerText.toLowerCase();

      for (const choice of choices) {
        const choLower = choice.text.toLowerCase();
        // Use multiple matching strategies
        const ans20 = ansLower.substring(0, 20);
        const cho20 = choLower.substring(0, 20);

        if (
          choLower === ansLower ||
          choLower.startsWith(ans20) ||
          ansLower.startsWith(cho20) ||
          choLower.includes(ans20) ||
          ansLower.includes(cho20)
        ) {
          correctLetter = choice.letter;
          break;
        }
      }

      console.log(`[508] Q${i+1}: letter=${correctLetter}, answer="${answerText.substring(0,60)}..."`);

      questions.push({
        question: questionText,
        choices: choices.map((c) => c.full),
        correct_answer: correctLetter,
        correct_answer_text: answerText,
        explanation: `Page answer: ${answerText}`,
      });
    }

    return { questions };
  }

  // ─── Save Lesson ───
  async function saveLesson(language, format) {
    const lessonText = extractLessonContent();

    if (!lessonText || lessonText.length < 50) {
      alert("Not enough lesson content found on this page.");
      return;
    }

    let finalText = lessonText;

    // Translate if not English
    if (language && language !== "English") {
      try {
        const response = await chrome.runtime.sendMessage({
          action: "translateContent",
          lessonText,
          targetLanguage: language,
        });
        if (response.success) {
          finalText = response.data;
        }
      } catch (err) {
        console.error("Translation failed:", err);
      }
    }

    // Save to storage
    const key = `lesson_${Date.now()}`;
    await chrome.storage.local.set({ [key]: finalText });

    // Download file
    downloadText(finalText, `lesson_${Date.now()}`, format || "txt");
  }

  // ─── DOM Text Extraction ───
  function extractAllVisibleText() {
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_ELEMENT,
      {
        acceptNode(node) {
          const style = window.getComputedStyle(node);
          if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      }
    );

    const parts = [];
    let node;
    while ((node = walker.nextNode())) {
      // Skip script/style/noscript
      const tag = node.tagName.toLowerCase();
      if (["script", "style", "noscript", "svg", "iframe"].includes(tag)) continue;

      // Get direct text content
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          const text = child.textContent.trim();
          if (text) parts.push(text);
        }
      }

      // Capture input values, labels, placeholders, checked states
      if (tag === "input" || tag === "textarea") {
        if (node.value) parts.push(`[Input: ${node.value}]`);
        if (node.placeholder) parts.push(`[Placeholder: ${node.placeholder}]`);
        if (node.type === "radio" || node.type === "checkbox") {
          if (node.checked) parts.push(`[SELECTED/CHECKED]`);
        }
      }
      if (tag === "select") {
        const selected = node.options[node.selectedIndex];
        if (selected) parts.push(`[Selected: ${selected.text}]`);
      }

      // Detect visually marked correct/incorrect answers
      const classes = node.className?.toString().toLowerCase() || "";
      const bgColor = window.getComputedStyle(node).backgroundColor;
      if (classes.includes("correct") || classes.includes("right") || classes.includes("success")) {
        parts.push("[MARKED CORRECT]");
      }
      if (classes.includes("incorrect") || classes.includes("wrong") || classes.includes("error")) {
        parts.push("[MARKED INCORRECT]");
      }
    }

    return [...new Set(parts)].join("\n");
  }

  function extractLessonContent() {
    const selectors = "p, h1, h2, h3, h4, h5, h6, li, dd, dt, blockquote, figcaption, td, th, summary, details";
    const elements = document.querySelectorAll(selectors);
    const parts = [];

    elements.forEach((el) => {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return;

      const text = el.innerText.trim();
      if (!text) return;

      // Skip if it looks like a question option (radio/checkbox nearby)
      if (el.closest("form") && el.querySelector('input[type="radio"], input[type="checkbox"]')) return;

      const tag = el.tagName.toLowerCase();
      if (tag.startsWith("h")) {
        parts.push(`\n${"#".repeat(parseInt(tag[1]))} ${text}\n`);
      } else if (tag === "li") {
        parts.push(`• ${text}`);
      } else {
        parts.push(text);
      }
    });

    return parts.join("\n");
  }

  // ─── File Download Helper ───
  function downloadText(text, filename, format) {
    const ext = format === "md" ? "md" : "txt";
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${filename}.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ════════════════════════════════════════════════════════════════
  // ─── AUTO-ANSWER SYSTEM ───
  // ════════════════════════════════════════════════════════════════

  const DELAY = 500; // ms between actions
  const MAX_RETRIES = 3; // max retries per question slot

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ─── Auto Answer + Next Page (no Check button mode) ───
  async function autoAnswerNext() {
    await chrome.storage.local.set({ autoAnswerNextRunning: true });

    async function processPage() {
      const { autoAnswerNextRunning } = await chrome.storage.local.get("autoAnswerNextRunning");
      if (!autoAnswerNextRunning) {
        showToast("⏹ Stopped", "#ffaa00");
        return;
      }

      const questionData = extractCurrentQuestion();
      if (!questionData) {
        // No unanswered question — skip to next
        const nextBtn = findButtonByText("Next page");
        if (nextBtn) {
          showToast("⏭ Skipping...", "#ffaa00");
          nextBtn.click();
          return;
        }
        await chrome.storage.local.set({ autoAnswerNextRunning: false });
        showToast("✅ Done!", "#4cff4c");
        return;
      }

      // Check for Exam Web Page link
      let examPageContent = "";
      const examLink = findExamWebPageLink();
      if (examLink) {
        showToast("🔗 Reading Exam Web Page...", "#00d4ff");
        examPageContent = await readExamWebPage(examLink.href);
      }

      showToast("🧠 AI is thinking...", "#00d4ff");

      let aiAnswer;
      try {
        const response = await chrome.runtime.sendMessage({
          action: "callClaude",
          pageText: `SINGLE QUESTION TO ANSWER:\n\nQuestion: ${questionData.question}\n\nChoices:\n${questionData.choices.map((c) => c.full).join("\n")}\n${examPageContent ? `\n--- EXAM WEB PAGE CONTENT ---\n${examPageContent.substring(0, 15000)}\n--- END ---` : ""}\n\nReturn ONLY the correct answer letter (a, b, c, d, or e).`,
        });

        if (response.success && response.data.questions && response.data.questions.length > 0) {
          aiAnswer = response.data.questions[0].correct_answer?.toLowerCase().charAt(0);
        }
        if (!aiAnswer || !"abcde".includes(aiAnswer)) {
          const raw = JSON.stringify(response.data).toLowerCase();
          const m = raw.match(/correct_answer[":\s]+["']?([abcde])/);
          if (m) aiAnswer = m[1];
        }
      } catch (err) {
        showToast("❌ Error: " + err.message, "#ff4c4c");
        return;
      }

      if (!aiAnswer) {
        showToast("❌ Could not determine answer", "#ff4c4c");
        return;
      }

      showToast(`🤖 Selecting: ${aiAnswer.toUpperCase()}`, "#00d4ff");
      await wait(300);
      clickRadio(aiAnswer, questionData.radios);

      // Click Next page directly (no Check button)
      await wait(DELAY);
      const nextBtn = findButtonByText("Next page");
      if (nextBtn) {
        nextBtn.click();
        console.log("[508 Auto] Clicked Next page");
        return; // storage flag will trigger on next page
      }

      await chrome.storage.local.set({ autoAnswerNextRunning: false });
      showToast("✅ Done!", "#4cff4c");
    }

    await processPage();
  }

  // ─── Find "Exam Web Page" link on the page ───
  function findExamWebPageLink() {
    const links = document.querySelectorAll("a");
    for (const link of links) {
      const text = link.innerText.trim().toLowerCase();
      if (text.includes("exam web page") || text.includes("exam page") || text.includes("test page")) {
        console.log("[508 Auto] Found exam link:", link.href);
        return { href: link.href, element: link };
      }
    }
    // Also check buttons that might be styled links
    const buttons = document.querySelectorAll("button, [role='button']");
    for (const btn of buttons) {
      const text = (btn.innerText || btn.getAttribute("aria-label") || "").trim().toLowerCase();
      if (text.includes("exam web page") || text.includes("exam page")) {
        // Extract URL from onclick attribute
        const onclick = btn.getAttribute("onclick") || "";
        const urlMatch = onclick.match(/window\.open\(['"]([^'"]+)['"]/)
          || onclick.match(/location\.href\s*=\s*['"]([^'"]+)['"]/);
        if (urlMatch) {
          console.log("[508 Auto] Found exam button with URL:", urlMatch[1]);
          return { href: urlMatch[1], element: btn };
        }
        // No URL found in onclick, return button anyway
        console.log("[508 Auto] Found exam button (no URL in onclick)");
        return { href: null, element: btn };
      }
    }
    return null;
  }

  // ─── Open Exam Web Page, read content, return ───
  async function readExamWebPage(url) {
    try {
      // Resolve relative URLs
      const fullUrl = new URL(url, window.location.href).href;
      console.log("[508 Auto] Fetching exam page:", fullUrl);

      // Use fetch to read the page content directly (no new tab needed)
      const resp = await fetch(fullUrl);
      const html = await resp.text();
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, "text/html");
      const content = doc.body.innerText || "";
      console.log("[508 Auto] Exam page content:", content.substring(0, 300));
      return content;
    } catch (err) {
      console.error("[508 Auto] Error reading exam page:", err);

      // Fallback: click the link, read via new window
      try {
        const link = findExamWebPageLink();
        if (!link) return "";
        
        // Store current URL to come back
        const currentUrl = window.location.href;
        
        // Navigate to exam page in same window
        link.click();
        await wait(3000);
        
        // Read the content
        const content = document.body.innerText || "";
        
        // Navigate back
        window.history.back();
        await wait(2000);
        
        return content;
      } catch (e2) {
        console.error("[508 Auto] Fallback also failed:", e2);
        return "";
      }
    }
  }

  function showToast(msg, color = "#00d4ff") {
    let toast = document.getElementById("a508-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "a508-toast";
      toast.style.cssText = `
        position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%);
        padding: 12px 24px; border-radius: 8px; font-family: sans-serif;
        font-size: 14px; font-weight: 600; z-index: 9999999;
        box-shadow: 0 4px 20px rgba(0,0,0,0.5); transition: opacity 0.3s;
      `;
      document.body.appendChild(toast);
    }
    toast.style.background = "#1a1a2e";
    toast.style.color = color;
    toast.style.border = `2px solid ${color}`;
    toast.style.opacity = "1";
    toast.textContent = msg;
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => { toast.style.opacity = "0"; }, 5000);
  }

  async function autoAnswer(answerAll) {
    let retryCount = 0;

    // Set/clear the persistent flag so it survives page navigations
    if (answerAll) {
      await chrome.storage.local.set({ autoAnswerAllRunning: true });
    }

    async function processCurrentQuestion() {
      // Check if auto-answer was stopped
      const { autoAnswerAllRunning } = await chrome.storage.local.get("autoAnswerAllRunning");
      if (answerAll && !autoAnswerAllRunning) {
        showToast("⏹ Auto-answer stopped", "#ffaa00");
        return;
      }

      // 1. Extract the current question and choices from the page
      const questionData = extractCurrentQuestion();
      if (!questionData) {
        // Question not found — either already answered or no question on page
        if (answerAll) {
          // Try to skip to next page
          const nextBtn = findButtonByText("Next page");
          if (nextBtn) {
            console.log("[508 Auto] No unanswered question — clicking Next page to skip");
            showToast("⏭ Already answered — skipping...", "#ffaa00");
            nextBtn.click();
            return; // new page load will auto-continue
          }
          // No next page — we're done
          await chrome.storage.local.set({ autoAnswerAllRunning: false });
          const finishBtn = findButtonByText("Finish attempt");
          if (finishBtn) {
            showToast("🎉 All questions answered!", "#4cff4c");
          } else {
            showToast("✅ Done — no more questions", "#4cff4c");
          }
        } else {
          showToast("⚠️ No unanswered question found on this page", "#ff4c4c");
        }
        return;
      }

      console.log("[508 Auto] Question:", questionData.question);
      console.log("[508 Auto] Choices:", questionData.choices);

      showToast("🧠 AI is thinking...", "#00d4ff");

      // Check for "Exam Web Page" link — click it, read content, come back
      let examPageContent = "";
      const examLink = findExamWebPageLink();
      if (examLink) {
        showToast("🔗 Reading Exam Web Page...", "#00d4ff");
        examPageContent = await readExamWebPage(examLink.href);
        console.log("[508 Auto] Exam page content length:", examPageContent.length);
      }

      // 2. Send to AI to get the answer
      let aiAnswer;
      try {
        const response = await chrome.runtime.sendMessage({
          action: "callClaude",
          pageText: `SINGLE QUESTION TO ANSWER (this is an unanswered quiz question — use your expert knowledge):

Question: ${questionData.question}

Choices:
${questionData.choices.map((c) => c.full).join("\n")}
${examPageContent ? `\n--- EXAM WEB PAGE CONTENT (inspect this to determine the answer) ---\n${examPageContent.substring(0, 15000)}\n--- END EXAM WEB PAGE ---` : ""}

IMPORTANT: Return ONLY the letter of the correct answer (a, b, c, d, or e).`,
        });

        if (!response.success) {
          showToast("❌ AI error: " + response.error, "#ff4c4c");
          return;
        }

        // Parse the answer - AI should return JSON with questions array
        const data = response.data;
        if (data.questions && data.questions.length > 0) {
          aiAnswer = data.questions[0].correct_answer?.toLowerCase().charAt(0);
        }
        if (!aiAnswer || !"abcde".includes(aiAnswer)) {
          // Try to extract letter from raw response
          const raw = JSON.stringify(data).toLowerCase();
          const letterMatch = raw.match(/correct_answer[":\s]+["']?([abcde])/);
          if (letterMatch) aiAnswer = letterMatch[1];
        }
      } catch (err) {
        showToast("❌ Error: " + err.message, "#ff4c4c");
        return;
      }

      if (!aiAnswer || !"abcde".includes(aiAnswer)) {
        showToast("❌ Could not determine answer", "#ff4c4c");
        return;
      }

      console.log("[508 Auto] AI says:", aiAnswer);
      showToast(`🤖 Selecting answer: ${aiAnswer.toUpperCase()}`, "#00d4ff");

      // 3. Click the radio button
      await wait(800);
      const clicked = clickRadio(aiAnswer, questionData.radios);
      if (!clicked) {
        showToast("❌ Could not find radio button for " + aiAnswer, "#ff4c4c");
        return;
      }

      // 4. Click "Next page" directly after selecting radio
      await wait(DELAY);
      const nextBtn = findButtonByText("Next page");
      if (nextBtn) {
        nextBtn.click();
        console.log("[508 Auto] Clicked Next page");
        return; // new page load will pick up via storage flag
      }

      // No Next page — check for Finish attempt
      await chrome.storage.local.set({ autoAnswerAllRunning: false });
      const finishBtn = findButtonByText("Finish attempt");
      if (finishBtn) {
        showToast("🎉 All questions answered!", "#4cff4c");
      } else {
        showToast("✅ Done — no more pages", "#4cff4c");
      }
    }

    await processCurrentQuestion();
  }

  // ─── Extract current question from an unanswered quiz page ───
  function extractCurrentQuestion() {
    // Find all radio buttons on the page (include disabled ones too)
    const radios = Array.from(document.querySelectorAll('input[type="radio"]'));
    
    // Check if this is an already-answered question (radios exist but are disabled, or "Correct"/"Incorrect" status shown)
    const bodyText = document.body.innerText;
    const alreadyAnswered = /Question\s+\d+\s*\n\s*(Correct|Incorrect)/i.test(bodyText);
    
    if (alreadyAnswered) {
      console.log("[508 Auto] This question is already answered, skipping...");
      return null; // caller will handle skipping to next page
    }
    
    if (radios.length === 0) {
      console.log("[508 Auto] No radio buttons found on page");
      return null;
    }
    
    // Check if radios are disabled (already submitted)
    const enabledRadios = radios.filter(r => !r.disabled);
    if (enabledRadios.length === 0) {
      console.log("[508 Auto] All radio buttons are disabled (already answered)");
      return null;
    }

    // Get the question text — look for text with "?" in the question area
    const lines = bodyText.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);

    let question = "";
    for (const line of lines) {
      if (
        line.includes("?") &&
        line.length > 20 &&
        !/^(Question\s+\d|Status|Started|Completed|Duration|Grade|Feedback|Flag|Back|Previous|Next|Finish|Check)/i.test(line)
      ) {
        question = line;
        break;
      }
    }

    if (!question) {
      // Try without requiring "?" — some questions don't end with "?"
      for (const line of lines) {
        if (
          line.length > 30 &&
          !/^(Question\s+\d|Status|Started|Completed|Duration|Grade|Feedback|Flag|Back|Previous|Next|Finish|Check|Not complete|points|correct|incorrect|The correct|Try another)/i.test(line) &&
          !/^\d/.test(line) &&
          !/^[a-d]\.\s/i.test(line)
        ) {
          question = line;
          break;
        }
      }
    }

    if (!question) {
      console.log("[508 Auto] Could not find question text");
      return null;
    }

    // Get choices — find text adjacent to each radio button
    const choices = [];
    const letters = ["a", "b", "c", "d", "e", "f"];

    for (let i = 0; i < radios.length; i++) {
      const radio = radios[i];
      let choiceText = "";

      // Method 1: aria-label
      if (radio.getAttribute("aria-label")) {
        choiceText = radio.getAttribute("aria-label");
      }

      // Method 2: associated label
      if (!choiceText && radio.id) {
        const label = document.querySelector(`label[for="${radio.id}"]`);
        if (label) choiceText = label.innerText.trim();
      }

      // Method 3: parent label
      if (!choiceText) {
        const parentLabel = radio.closest("label");
        if (parentLabel) choiceText = parentLabel.innerText.trim();
      }

      // Method 4: next sibling / parent container text
      if (!choiceText) {
        const parent = radio.parentElement;
        if (parent) {
          const clone = parent.cloneNode(true);
          clone.querySelectorAll("input").forEach((el) => el.remove());
          choiceText = clone.innerText.trim();
        }
      }

      // Method 5: walk up to find the choice container
      if (!choiceText) {
        let container = radio.parentElement;
        for (let d = 0; d < 5; d++) {
          if (!container) break;
          const text = container.innerText.trim();
          if (text.length > 5 && text.length < 500) {
            choiceText = text;
            break;
          }
          container = container.parentElement;
        }
      }

      // Clean up: remove leading letter prefix if present
      choiceText = choiceText.replace(/^[a-d]\.\s*/i, "").trim();

      const letter = letters[i] || String.fromCharCode(97 + i);
      choices.push({
        letter,
        text: choiceText,
        full: `${letter}. ${choiceText}`,
        radio,
      });
    }

    return { question, choices, radios };
  }

  // ─── Click the radio button for a given letter ───
  function clickRadio(letter, radios) {
    const index = letter.charCodeAt(0) - 97; // a=0, b=1, c=2, d=3
    if (index < 0 || index >= radios.length) return false;

    const radio = radios[index];
    radio.click();
    radio.checked = true;
    // Dispatch events to ensure the page recognizes the click
    radio.dispatchEvent(new Event("change", { bubbles: true }));
    radio.dispatchEvent(new Event("input", { bubbles: true }));
    console.log(`[508 Auto] Clicked radio ${letter} (index ${index})`);
    return true;
  }

  // ─── Find a button by its text content (partial match) ───
  function findButtonByText(text) {
    const lower = text.toLowerCase();

    // Check <button> elements — prefer exact match first
    const buttons = document.querySelectorAll("button");
    for (const btn of buttons) {
      if (btn.innerText.trim().toLowerCase() === lower) return btn;
    }
    // Then partial match
    for (const btn of buttons) {
      if (btn.innerText.toLowerCase().includes(lower)) return btn;
    }

    // Check <input type="submit"> and <input type="button">
    const inputs = document.querySelectorAll('input[type="submit"], input[type="button"]');
    for (const inp of inputs) {
      if (inp.value.toLowerCase().includes(lower)) return inp;
    }

    // Check <a> links styled as buttons
    const links = document.querySelectorAll("a");
    for (const link of links) {
      if (link.innerText.trim().toLowerCase() === lower) return link;
    }
    for (const link of links) {
      if (link.innerText.toLowerCase().includes(lower)) return link;
    }

    return null;
  }

  // ─── Observe the result after clicking Check ───
  function observeResult() {
    // MOST RELIABLE: Look at the text right next to "Question N" 
    // The page shows "Correct" or "Incorrect" as a status label
    const allText = document.body.innerText;
    
    // Find the question info block — typically contains "Question N\nCorrect" or "Question N\nIncorrect"
    const qBlock = allText.match(/Question\s+\d+\s*\n\s*(Correct|Incorrect)/i);
    if (qBlock) {
      const status = qBlock[1].toLowerCase();
      console.log("[508 Auto] Question status from page:", status);
      return status === "correct" ? "correct" : "incorrect";
    }

    // Fallback: check if "Incorrect" appears as standalone word (not inside "The correct answer is")
    // Remove "The correct answer is..." lines before checking
    const cleaned = allText.replace(/The correct answer is[^\n]+/gi, "");
    if (/\bIncorrect\b/i.test(cleaned)) return "incorrect";
    if (/\bCorrect\b/i.test(cleaned)) return "correct";

    return "unknown";
  }

  // ════════════════════════════════════════════════════════════════

  // ─── Overlay (delegates to overlay.js logic inlined here) ───
  function showOverlay(data) {
    // Remove existing overlay
    const existing = document.getElementById("a508-overlay");
    if (existing) existing.remove();

    const overlay = document.createElement("div");
    overlay.id = "a508-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-label", "508 AI Answer Assistant results");
    overlay.setAttribute("tabindex", "-1");

    let html = `
      <div class="a508-header" id="a508-drag-handle">
        <span class="a508-title">🧠 508 AI Assistant</span>
        <div class="a508-header-btns">
          <button class="a508-btn-collapse" aria-label="Collapse panel" title="Collapse">−</button>
          <button class="a508-btn-close" aria-label="Close panel" title="Close">✕</button>
        </div>
      </div>
      <div class="a508-body">
    `;

    if (data.loading) {
      html += `<div class="a508-loading"><div class="a508-spinner"></div> Analyzing page with AI...</div>`;
    } else if (data.error) {
      html += `<div class="a508-error">⚠️ ${escapeHtml(data.error)}</div>`;
    } else if (!data.questions || data.questions.length === 0) {
      html += `<div class="a508-info">No quiz questions detected on this page.</div>`;
    } else {
      data.questions.forEach((q, i) => {
        html += `
          <div class="a508-question">
            <div class="a508-q-header">Q${i + 1}: ${escapeHtml(q.question)}</div>
            <div class="a508-choices">
        `;
        (q.choices || []).forEach((choice) => {
          const letter = choice.charAt(0).toUpperCase();
          const isCorrect = letter === q.correct_answer.charAt(0).toUpperCase();
          html += `<div class="a508-choice ${isCorrect ? "a508-correct" : ""}">${escapeHtml(choice)}</div>`;
        });
        html += `
            </div>
            <div class="a508-answer">✅ Answer: <strong>${escapeHtml(q.correct_answer)}</strong></div>
            <div class="a508-explanation">${escapeHtml(q.correct_answer_text || '')}</div>
            ${q.explanation && q.explanation !== q.correct_answer_text ? `<div class="a508-explanation" style="margin-top:4px;opacity:0.7;font-style:italic">${escapeHtml(q.explanation)}</div>` : ''}
          </div>
        `;
      });
    }

    html += `</div>`;
    overlay.innerHTML = html;
    document.body.appendChild(overlay);

    // Focus the panel
    overlay.focus();

    // ─── Event Listeners ───
    const closeBtn = overlay.querySelector(".a508-btn-close");
    const collapseBtn = overlay.querySelector(".a508-btn-collapse");
    const body = overlay.querySelector(".a508-body");

    closeBtn.addEventListener("click", () => overlay.remove());
    collapseBtn.addEventListener("click", () => {
      const isCollapsed = body.style.display === "none";
      body.style.display = isCollapsed ? "block" : "none";
      collapseBtn.textContent = isCollapsed ? "−" : "+";
      collapseBtn.setAttribute("aria-label", isCollapsed ? "Collapse panel" : "Expand panel");
    });

    // Keyboard: Escape to close
    overlay.addEventListener("keydown", (e) => {
      if (e.key === "Escape") overlay.remove();
    });

    // ─── Draggable ───
    makeDraggable(overlay, overlay.querySelector("#a508-drag-handle"));
  }

  function makeDraggable(element, handle) {
    let offsetX = 0, offsetY = 0, isDragging = false;

    handle.style.cursor = "grab";

    handle.addEventListener("mousedown", (e) => {
      isDragging = true;
      offsetX = e.clientX - element.getBoundingClientRect().left;
      offsetY = e.clientY - element.getBoundingClientRect().top;
      handle.style.cursor = "grabbing";
      e.preventDefault();
    });

    document.addEventListener("mousemove", (e) => {
      if (!isDragging) return;
      element.style.left = `${e.clientX - offsetX}px`;
      element.style.top = `${e.clientY - offsetY}px`;
      element.style.right = "auto";
      element.style.bottom = "auto";
    });

    document.addEventListener("mouseup", () => {
      isDragging = false;
      handle.style.cursor = "grab";
    });
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str || "";
    return div.innerHTML;
  }
})();
