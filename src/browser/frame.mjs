// @ts-check

import { providers } from "../shared/cloud.mjs";
import { finishSignIn, prepareProof, reviewPrompt, signIn } from "./cloud.mjs";
import { retrieveChunks } from "../shared/retrieval.mjs";
import { formatExtractiveAnswerSet, formatGeneratedAnswer } from "../shared/grounding.mjs";
import { fitPrompt, promptMessages, MAX_QUESTION_CHARACTERS, questionUsesPreviousContext } from "../shared/prompt.mjs";
import { adapterCompatibilityIssue, buildDeviceReport, prefersDocumentationAnswers, recommendModel } from "./model-selection.mjs";
import { renderMarkdown } from "./render.mjs";

/** @typedef {import('../shared/types.mjs').Corpus} Corpus */
/** @typedef {import('../shared/types.mjs').CorpusChunk} CorpusChunk */
/** @typedef {import('../shared/types.mjs').AssistantModel} AssistantModel */
/** @typedef {import('../shared/types.mjs').PublicAssistantConfig} PublicAssistantConfig */
/** @typedef {import('@mlc-ai/web-llm').MLCEngineInterface} MLCEngineInterface */
/** @typedef {Window & {__smgenEvaluationDeleteModel?: (modelId: string) => Promise<{deletedRecords: number, remainingRecords: number}>, __smgenEvaluationDevice?: Record<string, unknown>}} EvaluationWindow */

/**
 * @typedef {object} SourceLink
 * @property {string} title
 * @property {string} heading
 * @property {string} url
 */

/**
 * @typedef {object} TranscriptMessage
 * @property {"user" | "assistant"} role
 * @property {string} content
 * @property {SourceLink[]} [sources]
 * @property {string} [excerpt]
 */

const assetBase = new URL("./", import.meta.url);
const evaluationMode = new URL(location.href).searchParams.get("evaluation") === "1";
const deviceMemoryGB = /** @type {Navigator & {deviceMemory?: number}} */ (navigator).deviceMemory ?? null;
const skipGpu = prefersDocumentationAnswers(navigator);
const documentationNote = "Answers come directly from this site's documentation. No AI model download.";
let transcriptKey = `smgen-assistant:transcript:v3:${assetBase.pathname}`;
let modelKey = `smgen-assistant:model:${assetBase.pathname}`;
const titleElement = /** @type {HTMLHeadingElement} */ (document.querySelector("#assistant-title"));
const statusElement = /** @type {HTMLParagraphElement} */ (document.querySelector("#status"));
const liveStatusElement = /** @type {HTMLParagraphElement} */ (document.querySelector("#live-status"));
const modelNoteElement = /** @type {HTMLSpanElement} */ (document.querySelector("#model-note"));
const characterCountElement = /** @type {HTMLSpanElement} */ (document.querySelector("#character-count"));
const messagesElement = /** @type {HTMLElement} */ (document.querySelector("#messages"));
const form = /** @type {HTMLFormElement} */ (document.querySelector("#question-form"));
const modelChoiceElement = /** @type {HTMLDivElement} */ (document.querySelector("#model-choice"));
const modelSelectElement = /** @type {HTMLSelectElement} */ (document.querySelector("#model-select"));
const questionElement = /** @type {HTMLTextAreaElement} */ (document.querySelector("#question"));
const submitButton = /** @type {HTMLButtonElement} */ (document.querySelector("#submit"));
const cancelButton = /** @type {HTMLButtonElement} */ (document.querySelector("#cancel"));
const newChatButton = /** @type {HTMLButtonElement} */ (document.querySelector("#new-chat"));
const maximizeButton = /** @type {HTMLButtonElement} */ (document.querySelector("#maximize"));
const closeButton = /** @type {HTMLButtonElement} */ (document.querySelector("#close"));

/** @type {Corpus | null} */
let corpus = null;
/** @type {PublicAssistantConfig | null} */
let config = null;
/** @type {AssistantModel[]} */
let models = [];
/** @type {AssistantModel | null} */
let selectedModel = null;
/** @type {AssistantModel | null} */
let recommendedModel = null;
const cloudPanel = /** @type {HTMLElement} */ (document.querySelector("#cloud-panel"));
const cloudNotice = /** @type {HTMLElement} */ (document.querySelector("#cloud-notice"));
const accountButton = /** @type {HTMLButtonElement} */ (document.querySelector("#cloud-account"));
/** @type {typeof providers[number] | undefined} */
let provider;
let endpoint = "";
const reviewButton = /** @type {HTMLButtonElement} */ (document.querySelector("#cloud-review"));
/** @type {import("./cloud.mjs").CloudSession | null} */
let session = null;
/** @type {Awaited<ReturnType<typeof prepareProof>> | null} */
let proof = null;
/** @type {AbortController | null} */
let login = null;
/** @type {MLCEngineInterface | null} */
let engine = null;
/** @type {AbortController | null} */
let generation = null;
/** @type {{url: string, title: string}} */
let pageContext = { url: "", title: "" };
/** @type {TranscriptMessage[]} */
let transcript = [];
let maximized = false;
let hostChannelId = "";

if (evaluationMode) {
  /** @type {EvaluationWindow} */ (window).__smgenEvaluationDeleteModel = deleteEvaluationModel;
}

/**
 * Send a message through the authenticated host channel.
 *
 * @param {Record<string, unknown>} message
 */
function postToHost(message) {
  window.parent.postMessage({ ...message, channelId: hostChannelId }, location.origin);
}

/**
 * Send structured diagnostics only from an explicitly opened evaluation frame.
 *
 * @param {Record<string, unknown>} result
 */
function reportEvaluation(result) {
  if (!evaluationMode) return;
  postToHost({ type: "smgen-assistant:evaluation-result", version: 1, ...result });
}

/**
 * Delete a tested model from disk after its isolated evaluation worker closes.
 *
 * @param {string} modelId
 * @returns {Promise<{deletedRecords: number, remainingRecords: number}>}
 */
async function deleteEvaluationModel(modelId) {
  if (!evaluationMode) throw new Error("Model deletion is available only in evaluation mode.");
  if (engine || generation) throw new Error("Close the model worker before deleting its cached files.");
  const module = await import("./engine-client.mjs");
  return module.deleteAssistantModelFromDisk(modelId);
}

/**
 * Fetch one generated JSON asset from the assistant directory.
 *
 * @template T
 * @param {string} name
 * @returns {Promise<T>}
 */
async function fetchJson(name) {
  const response = await fetch(new URL(name, assetBase), { cache: "no-cache", credentials: "same-origin" });
  if (!response.ok) throw new Error(`${name} returned HTTP ${response.status}`);
  return /** @type {Promise<T>} */ (response.json());
}

/**
 * Isolate saved conversation and model choices to the generated documentation site.
 *
 * @param {PublicAssistantConfig} loadedConfig
 */
function configureStorageKeys(loadedConfig) {
  const requestedSiteId = new URL(location.href).searchParams.get("site");
  const namespace = requestedSiteId || loadedConfig.siteId || assetBase.pathname;
  transcriptKey = `smgen-assistant:transcript:v3:${namespace}`;
  modelKey = `smgen-assistant:model:${namespace}`;
}

/** Save completed conversation turns for this browser tab. */
function storeTranscript() {
  try {
    sessionStorage.setItem(transcriptKey, JSON.stringify(transcript.slice(-20)));
  } catch {}
}

/** Restore valid completed conversation turns from this browser tab. */
function restoreTranscript() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(transcriptKey) ?? "[]");
    if (Array.isArray(saved)) transcript = saved.filter((item) =>
      item && (item.role === "user" || item.role === "assistant") && typeof item.content === "string"
    ).slice(-20);
  } catch {}
}

/** Scroll the conversation to its newest content. */
function scrollToBottom() {
  messagesElement.scrollTop = messagesElement.scrollHeight;
}

/**
 * Build a folded list of documentation sources.
 *
 * @param {SourceLink[]} sources
 */
function sourceList(sources) {
  const unique = sources.filter((source, index) => sources.findIndex((candidate) => candidate.url === source.url) === index);
  if (!unique.length) return null;
  const details = document.createElement("details");
  details.className = "sources";
  const summary = document.createElement("summary");
  summary.textContent = `${unique.length} documentation ${unique.length === 1 ? "source" : "sources"}`;
  const list = document.createElement("ul");
  for (const source of unique) {
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.href = source.url;
    link.target = "_top";
    link.rel = "noopener noreferrer";
    link.textContent = source.heading && source.heading !== source.title ? `${source.title}: ${source.heading}` : source.title;
    item.append(link);
    list.append(item);
  }
  details.append(summary, list);
  return details;
}

/**
 * Build a folded, scrollable copy of the closest exact documentation passage.
 *
 * @param {string | undefined} excerpt
 */
function excerptDetails(excerpt) {
  if (!excerpt) return null;
  const details = document.createElement("details");
  details.className = "documentation-excerpt";
  const summary = document.createElement("summary");
  summary.textContent = "Show relevant documentation";
  const content = document.createElement("div");
  renderMarkdown(content, excerpt);
  details.append(summary, content);
  return details;
}

/**
 * Render assistant Markdown with any exact excerpt and folded source links.
 *
 * @param {HTMLElement} article
 * @param {TranscriptMessage} message
 */
function renderAssistantMessage(article, message) {
  renderMarkdown(article, message.content, message.sources ?? []);
  const excerpt = excerptDetails(message.excerpt);
  if (excerpt) article.append(excerpt);
  const sources = sourceList(message.sources ?? []);
  if (sources) article.append(sources);
}

/**
 * Render one conversation turn.
 *
 * @param {TranscriptMessage} message
 * @param {boolean} [scroll]
 */
function appendMessage(message, scroll = true) {
  const article = document.createElement("article");
  article.className = `message ${message.role}`;
  if (message.role === "assistant") renderAssistantMessage(article, message);
  else article.textContent = message.content;
  messagesElement.append(article);
  if (scroll) scrollToBottom();
  return article;
}

/** Render the restored conversation or its one-line greeting. */
function renderTranscript() {
  messagesElement.replaceChildren();
  if (!transcript.length && config) appendMessage({ role: "assistant", content: config.greeting }, false);
  else for (const message of transcript) appendMessage(message, false);
  scrollToBottom();
}

/**
 * Render a temporary assistant activity message.
 *
 * @param {string} text
 */
function activityMessage(text) {
  const article = document.createElement("article");
  article.className = "message assistant activity";
  const label = document.createElement("p");
  label.textContent = text;
  const progress = document.createElement("progress");
  progress.max = 1;
  progress.removeAttribute("value");
  article.append(label, progress);
  messagesElement.append(article);
  scrollToBottom();
  return { article, label, progress };
}

/**
 * Replace temporary content with a compact retry message.
 *
 * @param {HTMLElement} article
 * @param {string} question
 * @param {string} message
 */
function showRetry(article, question, message) {
  article.className = "message assistant error";
  const paragraph = document.createElement("p");
  paragraph.textContent = message;
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "retry";
  retry.textContent = "Try again";
  const mode = modelSelectElement.value;
  retry.addEventListener("click", () => {
    if (generation || mode !== modelSelectElement.value || (endpoint && !session)) {
      liveStatusElement.textContent = "Return to the original model and sign in if needed before retrying.";
      return;
    }
    article.remove();
    void askQuestion(question);
  });
  article.replaceChildren(paragraph, retry);
  scrollToBottom();
}

/**
 * Update the composer controls and status while work is active.
 *
 * @param {boolean} working
 */
function setWorking(working) {
  questionElement.disabled = working || !config;
  submitButton.disabled = questionElement.disabled || Boolean(endpoint && !session);
  accountButton.disabled = working || (endpoint === "openrouter" && !session && !login && !proof);
  reviewButton.disabled = working;
  modelSelectElement.disabled = working || !config;
  submitButton.hidden = Boolean(generation);
  cancelButton.hidden = !generation;
}

/**
 * Tell the host launcher whether the assistant is processing a question.
 *
 * @param {boolean} active
 */
function reportActivity(active) {
  postToHost({ type: "smgen-assistant:activity", active });
}

/**
 * Describe the selected model without claiming estimates the site did not set.
 *
 * @param {AssistantModel} model
 * @param {boolean} [ready]
 */
function modelNote(model, ready = false) {
  if (ready) return `${model.label} runs privately in this browser.`;
  const estimates = [];
  if (model.downloadMB) estimates.push(`${model.downloadMB.toLocaleString()} MB download`);
  if (model.memoryMB) estimates.push(`${model.memoryMB.toLocaleString()} MB GPU memory`);
  const detail = estimates.length
    ? `${model.label}, about ${estimates.join(" and ")}.`
    : `${model.label} downloads on first use.`;
  return model.id === recommendedModel?.id ? `Recommended for this device. ${detail}` : detail;
}

/**
 * Populate the model picker and restore a compatible earlier selection.
 *
 * @param {GPUAdapter | null} adapter
 */
function configureModelPicker(adapter) {
  if (!config) return;
  models = Array.isArray(config.models) && config.models.length ? config.models : [config.model];
  recommendedModel = adapter ? recommendModel(adapter, models, deviceMemoryGB) : null;
  let stored = "";
  try {
    stored = localStorage.getItem(modelKey) ?? "";
  } catch {}
  const storedModel = models.find(({ id }) => id === stored);
  selectedModel = storedModel && adapter && adapterCompatibilityIssue(adapter, storedModel, deviceMemoryGB) === null
    ? storedModel : recommendedModel;
  const local = document.createElement("optgroup");
  local.label = "On this device";
  const cloud = document.createElement("optgroup");
  cloud.label = "Cloud";
  for (const model of models) {
    const issue = adapter ? adapterCompatibilityIssue(adapter, model, deviceMemoryGB) : "Local AI unavailable on this device.";
    const option = document.createElement("option");
    option.value = model.id;
    option.disabled = issue !== null;
    const estimate = model.downloadMB ? ` (${model.downloadMB.toLocaleString()} MB)` : "";
    const state = issue ? " · Unavailable" : (model.id === recommendedModel?.id ? " · Recommended" : "");
    option.textContent = `${model.label}${estimate}${state}`;
    if (issue) option.title = issue;
    local.append(option);
  }
  local.append(new Option("Documentation · No download", "smgen:docs"));
  modelSelectElement.replaceChildren(local);
  for (const choice of providers) {
    const service = config.cloud?.[choice.id];
    const label = service === "openrouter" ? choice.label + " · OpenRouter" :
      choice.name + (service === "handoff" ? " ↗" : "");
    if (service) cloud.append(new Option(label, "smgen:" + choice.id));
  }
  if (cloud.children.length) modelSelectElement.append(cloud);
  modelSelectElement.value = selectedModel?.id ?? "smgen:docs";
  modelChoiceElement.hidden = !adapter && !cloud.children.length;
  modelNoteElement.textContent = selectedModel ? modelNote(selectedModel) : documentationNote;
}

/** State exactly what pressing Ask will share. Selecting a provider never starts sign-in. */
function updateCloudPanel() {
  if (endpoint !== "openrouter") proof = null;
  cloudPanel.hidden = !provider;
  submitButton.textContent = provider && !endpoint ? "Review" : "Ask";
  if (!provider) return;
  const routed = endpoint === "openrouter";
  accountButton.hidden = !endpoint;
  reviewButton.hidden = !routed || Boolean(login || session);
  accountButton.classList.toggle("secondary", Boolean(session || login));
  if (login) {
    accountButton.textContent = "Cancel";
    accountButton.disabled = false;
    cloudNotice.textContent = "Complete sign-in in the new window. Allow pop-ups if it didn’t open.";
  } else if (routed) {
    accountButton.textContent = session ? "Disconnect" : "Sign in with OpenRouter";
    if (!session && !proof) {
      accountButton.disabled = true;
      prepareProof().then(value => {
        if (endpoint !== "openrouter" || session || login) return;
        proof = value;
        accountButton.disabled = false;
      }).catch(error => {
        if (endpoint === "openrouter" && !login && !session) cloudNotice.textContent = error.message;
      });
    }
    cloudNotice.textContent = "Ask sends your question and excerpts to OpenRouter and the model provider. " +
      (session ? "Using your credits. " : "Your OpenRouter credits apply.");
  } else if (endpoint) {
    accountButton.textContent = session ? "Sign out" : "Sign in with " + (provider.id === "gemini" ? "Google" : provider.name);
    cloudNotice.textContent = "Ask shares your question and matching excerpts with " + provider.name + " via " + new URL(endpoint).host + "." +
      (!session ? "" : session.billing === "plan" ? " Using your ChatGPT plan. " : " Site pays for API usage.");
  } else {
    cloudNotice.textContent = "Review a prompt to paste into " + provider.name + ". Nothing is sent automatically.";
  }
  if (session?.manage) {
    const manage = document.createElement("a");
    manage.textContent = routed ? "Manage key" : "Manage usage";
    manage.href = session.manage;
    manage.target = "_blank";
    manage.rel = "noopener noreferrer";
    cloudNotice.append(manage);
  }
  statusElement.textContent = routed ? provider.label + " · Cloud" : provider.name + " · " + (session?.model || "Cloud");
}

/** Forget this frame's session before switching providers, even when the service is offline. */
function disconnect() {
  login?.abort();
  login = null;
  session?.close();
  session = null;
}

accountButton.addEventListener("click", async () => {
  if (generation || !endpoint) return;
  if (session || login) {
    disconnect();
    updateCloudPanel();
    setWorking(false);
    return;
  }
  const attempt = new AbortController();
  login = attempt;
  updateCloudPanel();
  try {
    const oneUse = proof;
    proof = null;
    const handle = await signIn(endpoint, attempt.signal, oneUse);
    if (attempt.signal.aborted) {
      handle.close();
      return;
    }
    session = handle;
    login = null;
    updateCloudPanel();
    setWorking(false);
    questionElement.focus();
  } catch (error) {
    if (attempt.signal.aborted) return;
    login = null;
    updateCloudPanel();
    cloudNotice.textContent = error instanceof Error ? error.message : "Sign-in failed. Try again.";
  }
});

/**
 * Start WebLLM on the first question and report progress in the conversation.
 *
 * @param {{article: HTMLElement, label: HTMLParagraphElement, progress: HTMLProgressElement}} activity
 */
async function ensureEngine(activity) {
  if (engine) return engine;
  if (!config || !selectedModel) throw new Error("Assistant configuration has not loaded.");
  statusElement.textContent = "Downloading model";
  liveStatusElement.textContent = "Downloading the assistant model.";
  modelNoteElement.textContent = `${modelNote(selectedModel)} Cached after the first run.`;
  const module = await import("./engine-client.mjs");
  const startedAt = performance.now();
  let lastUpdateAt = startedAt;
  let lastText = "Downloading model…";
  let lastProgress = 0;
  const progressTimer = window.setInterval(() => {
    if (performance.now() - lastUpdateAt < 8_000) return;
    const elapsed = Math.max(1, Math.round((performance.now() - startedAt) / 1_000));
    if (lastProgress >= 0.99) {
      activity.progress.removeAttribute("value");
      activity.label.textContent = `Download complete. Starting the model… ${elapsed} seconds elapsed.`;
      statusElement.textContent = "Starting model";
      return;
    }
    activity.label.textContent = `${lastText} Still working; ${elapsed} seconds elapsed.`;
  }, 2_000);
  try {
    engine = await module.createAssistantEngine({
      model: selectedModel,
      assetBase,
      deviceMemoryGB,
      onProgress: (report) => {
        lastUpdateAt = performance.now();
        lastProgress = Math.max(0, Math.min(1, report.progress));
        lastText = report.text || "Downloading model…";
        activity.progress.value = lastProgress;
        activity.label.textContent = lastText;
      }
    });
  } finally {
    window.clearInterval(progressTimer);
  }
  modelNoteElement.textContent = modelNote(selectedModel, true);
  return engine;
}

/** Release the active engine and defer loading the newly selected model. */
async function changeModel() {
  if (!config || generation) return;
  const nextModel = models.find(({ id }) => id === modelSelectElement.value);
  if (modelSelectElement.selectedOptions[0]?.disabled) return;
  const nextProvider = providers.find((choice) => modelSelectElement.value === "smgen:" + choice.id);
  const service = nextProvider && config.cloud?.[nextProvider.id];
  const nextEndpoint = service === "openrouter" ? service :
    nextProvider && service && service !== "handoff" ? service + "/" + nextProvider.id : "";
  // One explicit authorization covers the three OpenRouter models, never a site service.
  if (login || endpoint !== "openrouter" || nextEndpoint !== "openrouter") disconnect();
  setWorking(true);
  const previousEngine = engine;
  engine = null;
  try {
    if (previousEngine) {
      const module = await import("./engine-client.mjs");
      await module.releaseAssistantEngine(previousEngine);
    }
  } catch (error) {
    console.warn("smgen-assistant: previous model did not release cleanly", error);
  } finally {
    selectedModel = nextModel ?? null;
    provider = nextProvider;
    endpoint = nextEndpoint;
    if (nextModel) {
      try { localStorage.setItem(modelKey, nextModel.id); } catch {}
    }
    updateCloudPanel();
    modelNoteElement.textContent = nextModel ? modelNote(nextModel) : documentationNote;
    if (!provider) statusElement.textContent = nextModel ? "Starts with your first question" : "Documentation";
    liveStatusElement.textContent = (nextModel?.label ?? provider?.name ?? "Documentation") + " selected.";
    setWorking(false);
    questionElement.focus();
  }
}

/** Request the browser's high-performance WebGPU adapter without loading WebLLM. */
async function requestGpuAdapter() {
  if (!("gpu" in navigator)) return null;
  try {
    return await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  } catch (error) {
    console.warn("smgen-assistant: WebGPU adapter detection failed", error);
    return null;
  }
}

/**
 * Find the newest user question when the current wording refers back to it.
 *
 * @param {string} question
 */
function previousUserQuestion(question) {
  if (!questionUsesPreviousContext(question)) return "";
  return [...transcript].reverse().find((message) => message.role === "user")?.content ?? "";
}

/**
 * Turn retrieved chunks into the source metadata shown to visitors.
 *
 * @param {CorpusChunk[]} chunks
 */
function sourceLinks(chunks) {
  return chunks.map(({ title, heading, url }) => ({ title, heading, url }));
}

/**
 * Build a cited answer from documentation without allocating a model or GPU.
 * @param {CorpusChunk[]} sources
 * @param {string} question
 * @returns {TranscriptMessage}
 */
function documentationAnswer(sources, question) {
  const extracted = formatExtractiveAnswerSet(sources, question);
  const best = extracted.sources[0];
  return {
    role: "assistant",
    content: extracted.answer || (best
      ? `See **${best.heading || best.title}** for the closest matching documentation. [Source 1]`
      : "Try a more specific term from the documentation."),
    sources: sourceLinks(extracted.sources),
    ...(best ? { excerpt: extracted.sources.map((source) => source.content).join("\n\n") } : {})
  };
}

/**
 * Finish an evaluation question immediately when generation cannot complete.
 *
 * @param {string} question
 * @param {number} startedAt
 * @param {CorpusChunk[]} retrieved
 * @param {CorpusChunk[]} fitted
 * @param {unknown} error
 */
function reportEvaluationFailure(question, startedAt, retrieved, fitted, error) {
  const failure = error instanceof Error
    ? { name: error.name, message: error.message }
    : { name: "Error", message: String(error) };
  reportEvaluation({
    modelId: selectedModel?.id ?? provider?.id ?? "",
    question,
    retrievedSources: sourceLinks(retrieved),
    fittedSources: sourceLinks(fitted),
    promptTokens: null,
    rawAnswer: "",
    finishReason: null,
    validation: { ok: false, reason: "generation-error" },
    fallback: true,
    displayedAnswer: "",
    displayedSources: [],
    usage: null,
    error: failure,
    timing: {
      engineMs: null,
      generationMs: null,
      totalMs: Math.round(performance.now() - startedAt),
      reusedEngine: Boolean(engine)
    }
  });
}

/**
 * Retrieve passages locally before answering in the explicitly selected mode.
 *
 * @param {string} [suppliedQuestion]
 * @param {boolean} [review]
 */
async function askQuestion(suppliedQuestion, review = false) {
  if (!config || !corpus || generation || (!review && endpoint && !session)) return;
  const question = (suppliedQuestion ?? questionElement.value).trim();
  const startedAt = performance.now();
  if (!question) return;
  if (question.length > MAX_QUESTION_CHARACTERS) {
    questionElement.setCustomValidity(`Keep the question under ${MAX_QUESTION_CHARACTERS} characters.`);
    questionElement.reportValidity();
    return;
  }
  questionElement.setCustomValidity("");
  // A cloud question never inherits an earlier question, even when switching mid-conversation.
  const previousQuestion = provider ? "" : previousUserQuestion(question);
  const retrieved = retrieveChunks(corpus.chunks, question, {
    ...config.retrieval, currentUrl: pageContext.url, previousQuery: previousQuestion
  });
  if (provider && (!endpoint || review)) {
    const prompt = retrieved.length ? promptMessages(question, retrieved).map((message) => message.content).join("\n\n") : question;
    reviewPrompt(provider, prompt);
    return;
  }
  questionElement.value = "";
  characterCountElement.textContent = `0 / ${MAX_QUESTION_CHARACTERS}`;
  appendMessage({ role: "user", content: question });

  if (/^(?:hi|hello|hey)[!. ]*$/iu.test(question)) {
    const answer = /** @type {TranscriptMessage} */ ({ role: "assistant", content: config.greeting });
    appendMessage(answer);
    transcript.push({ role: "user", content: question }, answer);
    transcript = transcript.slice(-20);
    storeTranscript();
    return;
  }

  if (!retrieved.length) {
    const answer = /** @type {TranscriptMessage} */ ({
      role: "assistant",
      content: "I could not find that in this site's documentation. Try a more specific term or identifier."
    });
    appendMessage(answer);
    transcript.push({ role: "user", content: question }, answer);
    transcript = transcript.slice(-20);
    storeTranscript();
    return;
  }

  const activity = activityMessage(engine ? "Preparing sources…" : "Starting the assistant…");
  const reusedEngine = Boolean(engine);
  generation = new AbortController();
  setWorking(true);
  reportActivity(true);
  try {
    if (!selectedModel && !provider) {
      generation.signal.throwIfAborted();
      const answer = documentationAnswer(retrieved, question);
      activity.article.className = "message assistant";
      renderAssistantMessage(activity.article, answer);
      transcript.push({ role: "user", content: question }, answer);
      transcript = transcript.slice(-20);
      storeTranscript();
      reportEvaluation({ modelId: "", question, retrieval: { mode: "lexical" },
        retrievedSources: sourceLinks(retrieved), fittedSources: [],
        displayedSources: answer.sources ?? [], displayedAnswer: answer.content,
        rawAnswer: "", outcome: "extractive", fallback: true, validation: { ok: true, extractive: true },
        timing: { engineMs: 0, generationMs: 0, totalMs: Math.round(performance.now() - startedAt), reusedEngine: false } });
      return;
    }
    const engineStartedAt = performance.now();
    const activeEngine = provider ? null : await ensureEngine(activity);
    const engineReadyAt = performance.now();
    generation.signal.throwIfAborted();
    statusElement.textContent = "Preparing answer";
    activity.label.textContent = "Checking the question and sources…";
    activity.progress.removeAttribute("value");
    const module = activeEngine ? await import("./engine-client.mjs") : null;
    const fitted = module && activeEngine ? await fitPrompt(
      question, retrieved, previousQuestion, (messages) => module.countPromptTokens(activeEngine, messages)
    ) : { messages: promptMessages(question, retrieved), sources: retrieved, promptTokens: null };
    if (!fitted) {
      activity.article.className = "message assistant error";
      activity.article.textContent = "That question is too long for this model. Shorten it and try again.";
      reportEvaluationFailure(question, startedAt, retrieved, [], new Error("The prompt did not fit the model context."));
      return;
    }
    if (!fitted.sources.length) {
      activity.article.className = "message assistant";
      activity.article.textContent = "The question fits, but there is not enough room for a documentation passage. Shorten the question and try again.";
      reportEvaluationFailure(question, startedAt, retrieved, [], new Error("No documentation passage fit the model context."));
      return;
    }

    const assistantMessage = /** @type {TranscriptMessage} */ ({
      role: "assistant",
      content: "",
      sources: sourceLinks(fitted.sources)
    });
    const article = activity.article;
    activity.label.textContent = "Writing a grounded answer…";
    statusElement.textContent = "Answering";
    liveStatusElement.textContent = "The assistant is answering.";
    /** @type {{completion_tokens: number, prompt_tokens: number, total_tokens: number, extra: Record<string, unknown>} | null} */
    let usage = null;
    const generationStartedAt = performance.now();
    let finishReason;
    if (module && activeEngine) {
      finishReason = await module.streamAnswer(activeEngine, fitted.messages, (text) => {
        assistantMessage.content += text;
      }, generation.signal, (value) => { usage = value; });
    } else {
      if (!provider || !session) throw new Error("Sign in again to continue.");
      assistantMessage.content = await session.answer(provider, fitted.messages, generation.signal);
      finishReason = "stop";
    }
    const generationFinishedAt = performance.now();
    if (generation.signal.aborted) throw new DOMException("The answer was stopped.", "AbortError");
    const rawAnswer = assistantMessage.content;
    const grounding = formatGeneratedAnswer(assistantMessage.content, fitted.sources, finishReason, question);
    if (!grounding.ok) {
      console.warn("smgen-assistant: rejected ungrounded answer", grounding);
      Object.assign(assistantMessage, documentationAnswer(fitted.sources, question));
    } else {
      assistantMessage.content = grounding.answer;
      assistantMessage.sources = sourceLinks(grounding.sources);
      if (grounding.filtered && fitted.sources[0]) assistantMessage.excerpt = fitted.sources[0].content;
    }
    article.className = "message assistant";
    renderAssistantMessage(article, assistantMessage);
    transcript.push({ role: "user", content: question }, assistantMessage);
    transcript = transcript.slice(-20);
    storeTranscript();
    reportEvaluation({
      modelId: selectedModel?.id ?? provider?.id ?? "",
      question,
      retrievedSources: sourceLinks(retrieved),
      fittedSources: sourceLinks(fitted.sources),
      promptTokens: fitted.promptTokens,
      rawAnswer,
      finishReason,
      validation: grounding.ok ? { ok: true, filtered: grounding.filtered } : grounding,
      fallback: !grounding.ok,
      displayedAnswer: assistantMessage.content,
      displayedSources: assistantMessage.sources ?? [],
      usage,
      timing: {
        engineMs: Math.round(engineReadyAt - engineStartedAt),
        generationMs: Math.round(generationFinishedAt - generationStartedAt),
        totalMs: Math.round(performance.now() - startedAt),
        reusedEngine
      }
    });
  } catch (error) {
    reportEvaluationFailure(question, startedAt, retrieved, [], error);
    if (error instanceof DOMException && error.name === "AbortError") {
      activity.article.className = "message assistant";
      activity.article.textContent = "Answer stopped.";
    } else if (provider) {
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        disconnect();
        updateCloudPanel();
      }
      showRetry(activity.article, question, error instanceof Error ? error.message : "Cloud request failed.");
    } else if (!selectedModel) {
      showRetry(activity.article, question, "Local search could not finish. Check the connection and try again.");
    } else {
      console.error("smgen-assistant: question failed", error);
      const module = await import("./engine-client.mjs");
      if (module.isContextWindowError(error)) {
        activity.article.className = "message assistant error";
        activity.article.textContent = "That question and its sources are too long for this model. Shorten the question and try again.";
      } else {
        const failedEngine = engine;
        engine = null;
        if (failedEngine) await module.releaseAssistantEngine(failedEngine);
        modelNoteElement.textContent = selectedModel
          ? `${selectedModel.label} will restart when you try again.`
          : "The model will restart when you try again.";
        showRetry(activity.article, question, "The model stopped before it could answer.");
      }
    }
  } finally {
    generation = null;
    setWorking(false);
    reportActivity(false);
    if (provider) updateCloudPanel();
    else statusElement.textContent = engine || !selectedModel ? "Ready" : "Starts with your first question";
    liveStatusElement.textContent = engine || !selectedModel ? "The assistant is ready." : "";
    questionElement.focus();
    scrollToBottom();
  }
}

/** Clear the visible and stored conversation while keeping a loaded model. */
async function newChat() {
  generation?.abort();
  transcript = [];
  storeTranscript();
  if (engine) await engine.resetChat();
  renderTranscript();
  liveStatusElement.textContent = "Started a new chat.";
  questionElement.focus();
}

reviewButton.addEventListener("click", () => {
  if (questionElement.reportValidity()) void askQuestion(undefined, true);
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  void askQuestion();
});
questionElement.addEventListener("input", () => {
  questionElement.setCustomValidity("");
  characterCountElement.textContent = `${questionElement.value.length} / ${MAX_QUESTION_CHARACTERS}`;
});
questionElement.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    form.requestSubmit();
  }
});
cancelButton.addEventListener("click", () => generation?.abort());
newChatButton.addEventListener("click", () => void newChat());
modelSelectElement.addEventListener("change", () => void changeModel());
maximizeButton.addEventListener("click", () => postToHost({ type: "smgen-assistant:toggle-maximize" }));
closeButton.addEventListener("click", () => postToHost({ type: "smgen-assistant:close" }));
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !document.querySelector("dialog[open]")) postToHost({ type: "smgen-assistant:close" });
});
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || event.source !== window.parent || typeof event.data !== "object" || event.data === null) return;
  if (typeof event.data.channelId === "string") hostChannelId = event.data.channelId;
  if (event.data.type === "smgen-assistant:context" && typeof event.data.url === "string" && typeof event.data.title === "string") {
    pageContext = { url: event.data.url, title: event.data.title };
  }
  if (event.data.type === "smgen-assistant:layout" && typeof event.data.maximized === "boolean") {
    maximized = event.data.maximized;
    maximizeButton.textContent = maximized ? "↙" : "↗";
    maximizeButton.setAttribute("aria-label", maximized ? "Restore assistant size" : "Expand assistant");
    maximizeButton.title = maximized ? "Restore assistant size" : "Expand assistant";
  }
  if (event.data.type === "smgen-assistant:theme" && (event.data.theme === "light" || event.data.theme === "dark")) {
    document.documentElement.dataset.theme = event.data.theme;
    postToHost({ type: "smgen-assistant:theme-applied" });
  }
});

/** Load generated data and initialize the first-question interface. */
async function start() {
  try {
    const [loadedConfig, loadedCorpus, detectedAdapter] = await Promise.all([
      fetchJson("config.json"),
      fetchJson("corpus.json"),
      skipGpu ? null : requestGpuAdapter()
    ]);
    config = loadedConfig;
    corpus = loadedCorpus;
    configureStorageKeys(loadedConfig);
    titleElement.textContent = loadedConfig.title;
    configureModelPicker(detectedAdapter);
    if (!selectedModel) config = { ...loadedConfig, greeting: "Ask about this site. I’ll show matching documentation and source links without downloading a model." };
    if (evaluationMode) {
      /** @type {EvaluationWindow} */ (window).__smgenEvaluationDevice = {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        deviceMemoryGB,
        answerMode: !selectedModel ? "extractive" : "generated",
        ...(detectedAdapter ? buildDeviceReport(detectedAdapter, models, deviceMemoryGB) : { adapter: null, recommendedModelId: null, models: [] })
      };
    }
    restoreTranscript();
    renderTranscript();
    statusElement.textContent = selectedModel ? "Starts with your first question" : "Documentation";
    setWorking(false);
  } catch (error) {
    console.error("smgen-assistant: data failed to load", error);
    statusElement.textContent = "Assistant unavailable";
    modelNoteElement.textContent = "The assistant data could not load.";
    appendMessage({ role: "assistant", content: "The assistant data could not load. Reload the page to try again." });
  } finally {
    postToHost({ type: "smgen-assistant:ready" });
    questionElement.disabled ? closeButton.focus() : questionElement.focus();
  }
}

if (!finishSignIn()) void start();
