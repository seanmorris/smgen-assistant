// @ts-check

/** @typedef {"chatgpt" | "claude" | "gemini"} Provider */
/** @typedef {Partial<Record<Provider, string>>} CloudOptions */

// Keep both the model IDs and chat destinations independent of documentation content.
export const providers = /** @type {const} */ ([
  { id: "chatgpt", name: "ChatGPT", url: "https://chatgpt.com/",
    model: "openai/gpt-5.4-mini", label: "GPT-5.4 mini" },
  { id: "claude", name: "Claude", url: "https://claude.ai/new",
    model: "anthropic/claude-haiku-4.5", label: "Claude Haiku 4.5" },
  { id: "gemini", name: "Gemini", url: "https://gemini.google.com/app",
    model: "google/gemini-3.1-flash-lite", label: "Gemini 3.1 Flash Lite" }
]);

export const defaultCloud = { chatgpt: "openrouter", claude: "openrouter", gemini: "openrouter" };
