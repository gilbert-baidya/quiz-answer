// background.js — Service worker: handles Claude API calls

const SYSTEM_PROMPT = `You are an elite accessibility compliance expert with deep mastery of:
- Section 508 of the Rehabilitation Act
- WCAG 2.1 and WCAG 2.2 (all levels: A, AA, AAA)
- All Success Criteria and their conformance levels
- Accessible design principles and best practices

RULES:
1. If the page shows "The correct answer is..." text, extract that answer exactly.
2. If the page has an UNANSWERED question, use your expert knowledge to determine the correct answer.
3. Be extremely precise about WCAG Success Criteria numbers and principles.
4. Always return your answer in the requested JSON format.
5. For single questions, pay extra attention — accuracy is critical.`;

// Listen for messages from content script
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "callClaude") {
    handleClaudeCall(request)
      .then((result) => sendResponse({ success: true, data: result }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true; // keep message channel open for async response
  }

  if (request.action === "translateContent") {
    handleTranslation(request)
      .then((result) => sendResponse({ success: true, data: result }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }
});

async function handleClaudeCall({ pageText }) {
  const { apiKey } = await chrome.storage.local.get("apiKey");
  if (!apiKey) throw new Error("No API key configured.");

  const userPrompt = `TASK: Extract all quiz questions and their correct answers from the following webpage content.

CRITICAL: This page SHOWS the correct answers. Look for lines that say:
"The correct answer is: ..." or "The correct answer is ..."

For EACH question:
1. Find the question text
2. Find all answer choices (a, b, c, d)
3. Find the "The correct answer is" text that follows the choices — this IS the correct answer. Copy it EXACTLY.
4. Match that answer text back to the corresponding choice letter (a, b, c, or d)

DO NOT answer from your own knowledge. ONLY extract what the page shows.

Page content:
${pageText}

Respond in JSON format ONLY (no markdown fences):
{
  "questions": [
    {
      "question": "...",
      "choices": ["a. ...", "b. ...", "c. ...", "d. ..."],
      "correct_answer": "b",
      "correct_answer_text": "The full correct answer text from the page",
      "explanation": "Extracted from page"
    }
  ]
}

If no questions are found, return: {"questions": []}`;

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "gpt-5.2",
      max_completion_tokens: 8000,
      temperature: 0,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userPrompt },
      ],
    }),
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new Error(`API error ${response.status}: ${errBody}`);
  }

  const data = await response.json();
  const text = data.choices[0].message.content;

  // Parse JSON from response (handle possible markdown fences)
  const cleaned = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
  return JSON.parse(cleaned);
}

async function handleTranslation({ lessonText, targetLanguage }) {
  const { apiKey } = await chrome.storage.local.get("apiKey");
  if (!apiKey) throw new Error("No API key configured.");

  const userPrompt = `Translate the following lesson content into ${targetLanguage}.
Preserve all structure, headings, and bullet points.
Do not skip any content.

Lesson content:
${lessonText}`;

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "gpt-4o",
      max_tokens: 4000,
      messages: [
        { role: "system", content: "You are a professional translator. Translate accurately while preserving all formatting and structure." },
        { role: "user", content: userPrompt },
      ],
    }),
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new Error(`API error ${response.status}: ${errBody}`);
  }

  const data = await response.json();
  return data.choices[0].message.content;
}
