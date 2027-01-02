// @ts-check

import { questionIntents } from "./intent.mjs";

/** @typedef {import('./types.mjs').CorpusChunk} CorpusChunk */

const LOW_VALUE_WORDS = new Set([
  "about", "after", "also", "and", "are", "author", "authors", "before", "can", "each", "for", "from", "into", "its", "let", "lets", "may", "need", "only", "own", "running", "that", "the", "their", "them", "then", "thing", "this", "through", "using", "with", "your"
]);
const QUERY_LOW_VALUE_WORDS = new Set([
  ...LOW_VALUE_WORDS,
  "a", "an", "do", "does", "how", "i", "in", "is", "it", "me", "my", "of", "on", "one", "or", "please", "rss", "should", "site", "smgen", "tell", "to", "use", "what", "when", "where", "which", "who", "will", "would", "you"
]);
const LEADING_ACTION_WORDS = new Set([
  "add", "build", "change", "configure", "copy", "create", "define", "edit", "enable", "generate", "initialize", "install", "link", "open", "place", "publish", "remove", "replace", "run", "select", "serve", "set", "upload", "write"
]);
const QUESTION_ACTION_WORDS = new Set([
  ...LEADING_ACTION_WORDS,
  "capture", "deploy", "display", "load", "migrate", "pass"
]);
const GROUNDED_EQUIVALENTS = new Map([
  ["add", ["include", "listen", "load", "put", "register"]],
  ["additional", ["custom"]],
  ["assets", ["css", "javascript", "script", "stylesheet"]],
  ["browser", ["css", "javascript", "script", "stylesheet"]],
  ["create", ["initialize"]],
  ["creating", ["initialize"]],
  ["define", ["register"]],
  ["deploy", ["publish", "upload"]],
  ["display", ["output", "receive", "render"]],
  ["folder", ["directory"]],
  ["frontmatter", ["metadata", "yaml"]],
  ["get", ["capture", "receive", "return", "store"]],
  ["generate", ["generated", "build"]],
  ["initialize", ["init"]],
  ["navigate", ["cd"]],
  ["new", ["empty", "first"]],
  ["opt", ["join", "membership"]],
  ["publish", ["build", "copy", "output", "rebuild"]],
  ["running", ["run"]],
  ["setting", ["set"]],
  ["view", ["open", "serve"]],
  ["without", ["absent", "missing"]],
  ["wins", ["highest", "override", "priority"]],
  ["whole", ["complete"]],
  ["website", ["site"]]
]);

/**
 * Normalize technical text for exact source comparisons across line wrapping.
 *
 * @param {string} value
 */
function comparable(value) {
  return value.normalize("NFKC").replace(/\s+/gu, " ").trim();
}

/**
 * Extract Markdown prose blocks that each require their own citation.
 *
 * @param {string} answer
 */
function proseBlocks(answer) {
  const prose = answer.replace(/^\s*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\1\s*$/gmu, "");
  return prose.split(/\n\s*\n/gu).flatMap((paragraph) => {
    const lines = paragraph.split("\n").filter((line) => line.trim());
    const listItems = lines.filter((line) => /^\s*(?:[-*+]|\d+\.)\s+/u.test(line));
    return listItems.length ? listItems : [paragraph];
  }).map((block) => block.trim()).filter((block) => block && !/^#{1,6}\s/u.test(block));
}

/**
 * Remove private reasoning blocks and stray closing tags emitted by chat templates.
 *
 * @param {string} answer
 */
function visibleGeneratedText(answer) {
  let visible = answer.trim();
  while (/^<think>[\s\S]*?<\/think>\s*/iu.test(visible)) {
    visible = visible.replace(/^<think>[\s\S]*?<\/think>\s*/iu, "").trimStart();
  }
  return visible.replace(/\s*<\/think>\s*$/iu, "").trim();
}

/**
 * Remove an internal answer-form cue when a model repeats it in the response.
 *
 * @param {string} text
 */
function stripAnswerFormLabel(text) {
  return text.replace(/^(?:what|why|where|when|how|who):\s*/iu, "");
}

/**
 * Build a short answer from exact prose in the strongest retrieved passage.
 *
 * @param {CorpusChunk} source
 * @param {string} [question]
 */
export function formatExtractiveAnswer(source, question = "") {
  /** @type {Array<{language: string, lines: string[]}>} */
  const codeBlocks = [];
  const prose = source.content.replace(/^\s*(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)^\s*\1\s*$/gmu, (block, _fence, language, code) => {
    const index = codeBlocks.push({
      language: String(language).trim().toLocaleLowerCase("en-US"),
      lines: String(code).split("\n").map((line) => line.trim()).filter(Boolean)
    }) - 1;
    return `\n\nSMGEN_CODE_BLOCK_${index}\n\n`;
  });
  const paragraphs = prose.split(/\n\s*\n/gu);
  /** @type {Array<{text: string, order: number}>} */
  const candidates = [];
  const consumed = new Set();
  for (const [index, paragraph] of paragraphs.entries()) {
    if (consumed.has(index)) continue;
    if (/^SMGEN_CODE_BLOCK_\d+$/u.test(paragraph.trim())) continue;
    const lines = paragraph.split("\n").map((line) => line.trim()).filter(Boolean);
    const list = lines.filter((line) => /^(?:[-*+]|\d+\.)\s+/u.test(line));
    const nextLines = (paragraphs[index + 1] ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
    const nextList = nextLines.filter((line) => /^(?:[-*+]|\d+\.)\s+/u.test(line));
    let blocks = list.length === lines.length ? list : [lines.join(" ")];
    if (blocks.length === 1 && blocks[0]?.endsWith(":") && nextList.length === nextLines.length && nextList.length) {
      const items = nextList.map((line) => line.replace(/^(?:[-*+]|\d+\.)\s+/u, "").replace(/[.;]\s*$/u, ""));
      blocks = [`${blocks[0]} ${items.join("; ")}.`];
      consumed.add(index + 1);
    }
    for (const [blockOrder, block] of blocks.entries()) {
      const cleaned = block.replace(/^(?:[-*+]|\d+\.)\s+/u, "").trim();
      const marker = paragraphs[index + 1]?.trim().match(/^SMGEN_CODE_BLOCK_(\d+)$/u);
      const code = marker ? codeBlocks[Number(marker[1])] : undefined;
      let commands = code && /^(?:bash|console|sh|shell)$/u.test(code.language)
        ? code.lines.filter((line) => line.length <= 80).slice(0, 3)
        : [];
      if (code && /^(?:yaml|yml)$/u.test(code.language) && question.trim()) {
        commands = code.lines
          .filter((line) => line !== "---" && !line.endsWith(":") && line.length <= 100)
          .map((line, order) => ({ line, order, score: extractiveScore(line, question) }))
          .filter(({ score }) => score > 0)
          .sort((a, b) => b.score - a.score || a.order - b.order)
          .slice(0, 2)
          .sort((a, b) => a.order - b.order)
          .map(({ line }) => line);
      }
      const expanded = commands.length ? `${cleaned} ${commands.map((line) => `\`${line}\``).join(", ")}` : cleaned;
      const expandedBlocks = expanded.length <= 480
        ? [expanded]
        : (cleaned.match(/[^.!?]+[.!?](?:\s|$)/gu)?.map((sentence) => sentence.trim()) ?? []);
      for (const [sentenceOrder, text] of expandedBlocks.entries()) {
        if (text
          && text !== "…"
          && text.length <= 480
          && !/^#{1,6}\s/u.test(text)
          && !/^\*\*[^*\n]+\*\*$/u.test(text)
          && !/^!\[[^\]]*\]\([^)]*\)$/u.test(text)) {
          candidates.push({ text, order: (index * 100) + (blockOrder * 10) + sentenceOrder });
        }
      }
    }
  }
  candidates.sort((a, b) => extractiveScore(b.text, question) - extractiveScore(a.text, question) || a.order - b.order);
  /** @type {Array<{text: string, order: number}>} */
  const selected = [];
  let characters = 0;
  for (const candidate of candidates) {
    if (selected.length >= 4) break;
    if (characters + candidate.text.length > 720) continue;
    selected.push(candidate);
    characters += candidate.text.length;
  }
  if (questionIntents(question).includes("how")) selected.sort((a, b) => a.order - b.order);
  return selected.map(({ text }) => `- ${text} [Source 1]`).join("\n");
}

/**
 * A documented priority list already answers a precedence question. Keep
 * the direction and every item together, including the highest priority.
 * @param {CorpusChunk[]} sources
 * @param {string} question
 */
export function documentedOrder(sources, question) {
  if (!/\b(?:wins?|precedence|overrides?|priority|takes? priority|order)\b/iu.test(question)) return null;
  for (const source of sources) {
    const list = source.content.match(/(?:^|\n\n)([^\n]+(?:\n[^\n]+)*?\b(?:lowest to highest|highest to lowest)\b[^\n]*:)\s*\n((?:[ \t]*\d+\.\s+[^\n]+(?:\n|$)){2,})/iu);
    if (!list?.[1] || !list[2] || list[2].includes("…")) continue;
    return { answer: list[1].replace(/\s+/gu, " ") + " [Source 1]\n\n" + list[2].trim(), sources: [source] };
  }
  return null;
}

/**
 * Build a balanced extractive fallback across the supplied passages.
 *
 * @param {CorpusChunk[]} sources
 * @param {string} [question]
 * @returns {{answer: string, sources: CorpusChunk[]}}
 */
export function formatExtractiveAnswerSet(sources, question = "") {
  const order = documentedOrder(sources, question);
  if (order) return order;
  const candidates = sources.slice(0, 4);
  if (question.trim()) {
    const groups = candidates.map((source, sourceIndex) => ({
      source,
      sourceIndex,
      items: formatExtractiveAnswer(source, question)
        .split("\n")
        .filter(Boolean)
        .map((bullet, order) => {
          const text = bullet.replace(/^\s*-\s*/u, "").replace(/\s*\[Source 1\]\s*$/u, "").trim();
          return { text, source, sourceIndex, order, score: extractiveScore(text, question) };
        })
    })).filter(({ items }) => items.length);
    const bestScore = Math.max(0, ...groups.flatMap(({ items }) => items.map(({ score }) => score)));
    if (bestScore > 0) {
      const threshold = Math.max(1, bestScore * 0.45);
      const eligible = groups.filter(({ items }) => (items[0]?.score ?? 0) >= threshold);
      const perSource = Math.max(1, Math.floor(4 / Math.max(1, eligible.length)));
      /** @type {Array<{text: string, source: CorpusChunk, sourceIndex: number, order: number, score: number}>} */
      const chosen = [];
      let characters = 0;
      /**
       * Add one distinct excerpt when it fits the response budget.
       *
       * @param {{text: string, source: CorpusChunk, sourceIndex: number, order: number, score: number}} candidate
       */
      const add = (candidate) => {
        if (chosen.length >= 4) return;
        if (characters + candidate.text.length > 720) return;
        if (chosen.some((item) => comparable(item.text).toLocaleLowerCase("en-US") === comparable(candidate.text).toLocaleLowerCase("en-US"))) return;
        chosen.push(candidate);
        characters += candidate.text.length;
      };
      for (const { items } of eligible) {
        for (const candidate of items.slice(0, perSource)) add(candidate);
      }
      const remaining = eligible.flatMap(({ items }) => items.slice(perSource))
        .sort((a, b) => b.score - a.score || a.sourceIndex - b.sourceIndex || a.order - b.order);
      for (const candidate of remaining) {
        add(candidate);
      }
      if (chosen.length) {
        const selected = [...new Set(chosen.map(({ source }) => source))];
        return {
          answer: chosen.map(({ text, source }) => `- ${text} [Source ${selected.indexOf(source) + 1}]`).join("\n"),
          sources: selected
        };
      }
    }
  }
  const perSource = Math.max(1, Math.floor(4 / Math.max(1, candidates.length)));
  /** @type {string[]} */
  const bullets = [];
  /** @type {CorpusChunk[]} */
  const selected = [];
  for (const source of candidates) {
    const extracted = formatExtractiveAnswer(source, question).split("\n").filter(Boolean).slice(0, perSource);
    if (!extracted.length) continue;
    const sourceNumber = selected.push(source);
    bullets.push(...extracted.map((bullet) => bullet.replace(/\[Source 1\]/gu, `[Source ${sourceNumber}]`)));
  }
  return { answer: bullets.slice(0, 4).join("\n"), sources: selected };
}

/**
 * Extract source-sensitive technical literals from a generated answer.
 *
 * @param {string} answer
 */
function technicalLiterals(answer) {
  const literals = new Set();
  for (const match of answer.matchAll(/`([^`\n]+)`/gu)) literals.add(match[1]?.trim());
  for (const match of answer.matchAll(/\b(?=[A-Z\d_]*_)[A-Z][A-Z\d_]{2,}\b/gu)) literals.add(match[0]);
  for (const match of answer.matchAll(/(?:^|\s)(\.[\w.-]+\.(?:ya?ml|json|md|php|sh))\b/giu)) literals.add(match[1]);
  return [...literals].filter((value) => value && !/^Source \d+$/u.test(value));
}

/**
 * Check a generated technical literal against one documentation section.
 *
 * Shell commands joined with `&&` or `;` are accepted only when every command
 * appears independently in the section. This keeps a model from inventing a
 * command while allowing it to combine documented setup steps on one line.
 *
 * @param {string} literal
 * @param {string} documentation
 */
function literalHasSourceSupport(literal, documentation) {
  const normalized = comparable(literal);
  if (documentation.includes(normalized)) return true;
  const tag = normalized.match(/^<([a-z][a-z\d-]*)>$/iu)?.[1];
  if (tag && new RegExp(`<${tag}(?:\\s|>)`, "iu").test(documentation)) return true;
  const attribute = normalized.match(/^([a-z_:][a-z\d_.:-]*)\s*=\s*(["'])(.*?)\2$/iu);
  if (attribute) {
    const name = attribute[1] ?? "";
    const value = (attribute[3] ?? "").replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    if (new RegExp(`${name}\\s*=\\s*["']${value}["']`, "iu").test(documentation)) return true;
  }
  const call = normalized.match(/^([\p{L}_$][\p{L}\p{N}_.$-]*)\(\)$/u)?.[1];
  if (call) {
    const escaped = call.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    if (new RegExp(`${escaped}\\s*\\(`, "u").test(documentation)) return true;
  }
  const commands = normalized.split(/\s*(?:&&|;)\s*/u).filter(Boolean);
  return commands.length > 1 && commands.every((command) => documentation.includes(command));
}

/**
 * Report whether a literal appears only in documented warnings or prohibitions.
 *
 * @param {string} literal
 * @param {string} documentation
 */
function literalHasOnlyNegativeSupport(literal, documentation) {
  const normalized = comparable(literal);
  if (!normalized || !documentation.includes(normalized)) return false;
  const contexts = [];
  let offset = 0;
  while ((offset = documentation.indexOf(normalized, offset)) >= 0) {
    const start = Math.max(0, documentation.lastIndexOf(".", offset) + 1);
    const ending = documentation.indexOf(".", offset + normalized.length);
    contexts.push(documentation.slice(start, ending < 0 ? documentation.length : ending + 1));
    offset += normalized.length;
  }
  return contexts.length > 0 && contexts.every((context) => /\b(?:avoid|can fail|cannot|do not|does not|fails?|must not|never|no longer|should not)\b|\bleave\b[^.]{0,80}\boff\b/iu.test(context));
}

/**
 * Produce conservative variants for checking paraphrased source words.
 *
 * @param {string} word
 */
function groundedVariants(word) {
  const variants = new Set([word, ...(GROUNDED_EQUIVALENTS.get(word) ?? [])]);
  if (word.length > 4 && word.endsWith("ing")) variants.add(word.slice(0, -3).replace(/(.)\1$/u, "$1"));
  if (word.length > 4 && word.endsWith("ed")) variants.add(word.slice(0, -2).replace(/(.)\1$/u, "$1"));
  if (word.length > 4 && word.endsWith("s")) variants.add(word.slice(0, -1));
  if (word.length > 3 && !word.endsWith("s")) variants.add(`${word}s`);
  return [...variants];
}

/**
 * Tokenize prose for question coverage and extractive ranking.
 *
 * @param {string} text
 */
function topicTerms(text) {
  const terms = new Set();
  for (const match of text.normalize("NFKC").toLocaleLowerCase("en-US").match(/[\p{L}\p{N}_./:+#-]+/gu) ?? []) {
    terms.add(match);
    for (const part of match.split(/[_./:+#-]+/gu)) if (part) terms.add(part);
  }
  return terms;
}

/**
 * Rank an exact documentation excerpt by how directly it addresses a question.
 *
 * @param {string} text
 * @param {string} question
 */
function extractiveScore(text, question) {
  if (!question.trim()) return 0;
  const candidateTerms = topicTerms(text);
  const questionTerms = [...topicTerms(question)].filter((term) => term.length > 2 && !QUERY_LOW_VALUE_WORDS.has(term));
  const topicScore = questionTerms.reduce((score, term) => {
    const matched = groundedVariants(term).some((variant) => candidateTerms.has(variant));
    return score + (matched ? (/[_./:+#-]/u.test(term) ? 8 : 2) : 0);
  }, 0);
  return topicScore + (/\b(?:in this order|it renders|selector supports):/iu.test(text) ? 4 : 0);
}

/**
 * Check that a grounded answer still addresses the concrete topics in the question.
 *
 * @param {string} answer
 * @param {CorpusChunk[]} sources
 * @param {string} question
 * @returns {{ok: true} | {ok: false, reason: string, missing: string[]}}
 */
function validateQuestionCoverage(answer, sources, question) {
  if (!question.trim()) return { ok: true };
  const directQuestion = question.replace(/^\s*(?:from|in|on|using)\s+[^,?]{1,80},\s*/iu, "");
  const documentation = comparable(sources.map((source) => source.content).join("\n")).toLocaleLowerCase("en-US");
  const normalizedAnswer = comparable(answer).toLocaleLowerCase("en-US");
  const requiredLiterals = technicalLiterals(question).filter((literal) => documentation.includes(comparable(literal).toLocaleLowerCase("en-US")));
  const missingLiterals = requiredLiterals.filter((literal) => !normalizedAnswer.includes(comparable(literal).toLocaleLowerCase("en-US")));
  if (missingLiterals.length) return { ok: false, reason: "incomplete-answer", missing: missingLiterals };

  const sourceTerms = topicTerms(documentation);
  const answerTerms = topicTerms(normalizedAnswer);
  const relevant = [...topicTerms(directQuestion)].filter((term) => term.length > 2
    && !QUERY_LOW_VALUE_WORDS.has(term)
    && groundedVariants(term).some((variant) => sourceTerms.has(variant)));
  const unique = [...new Set(relevant)];
  if (!unique.length) return { ok: true };
  const requestedActions = questionIntents(question).includes("how")
    ? unique.filter((term) => QUESTION_ACTION_WORDS.has(term))
    : [];
  const requiredTerms = requestedActions.length ? requestedActions : unique;
  const covered = requiredTerms.filter((term) => groundedVariants(term).some((variant) => answerTerms.has(variant)));
  const minimum = requestedActions.length
    ? requestedActions.length
    : (requiredTerms.length < 3 ? requiredTerms.length : Math.max(2, Math.min(8, Math.ceil(requiredTerms.length * 0.5))));
  if (covered.length < minimum) {
    return { ok: false, reason: "incomplete-answer", missing: requiredTerms.filter((term) => !covered.includes(term)).slice(0, 4) };
  }
  if (/\b(?:order|precedence|which .*wins?|wins?)\b/iu.test(question)
    && /\b(?:lowest|highest|order|precedence|override|priority|wins?|before|after)\b/iu.test(documentation)
    && !/\b(?:lowest|highest|order|precedence|override|priority|wins?|before|after)\b/iu.test(answer)) {
    return { ok: false, reason: "incomplete-answer", missing: ["precedence"] };
  }
  return { ok: true };
}

/**
 * Require enough shared topic words to keep a paraphrase tied to its source.
 *
 * @param {string} text
 * @param {CorpusChunk} source
 */
function wordingHasSourceSupport(text, source) {
  const documentation = new Set(comparable(source.content).toLocaleLowerCase("en-US").match(/[\p{L}\p{N}]+/gu) ?? []);
  const words = [...new Set((text.toLocaleLowerCase("en-US").match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => word.length > 2 && !LOW_VALUE_WORDS.has(word)))];
  if (!words.length) return true;
  const supported = words.filter((word) => groundedVariants(word).some((variant) => documentation.has(variant))).length;
  const minimumSupported = words.length >= 5 ? 2 : 1;
  return supported >= minimumSupported && supported / words.length >= 0.4;
}

const OPPOSITES = [
  ["enabled", "disabled"], ["required", "optional"], ["private", "public"],
  ["include", "exclude"], ["supported", "unsupported"]
];

/**
 * Reject instructions that share vocabulary with a passage but reverse its
 * meaning. Only compare the action immediately following a negation. A
 * warning elsewhere in a paragraph may be about a different setting.
 * @param {string} text
 * @param {string} documentation
 * @param {string[]} literals
 */
function contradictsSource(text, documentation, literals) {
  const claim = text.toLowerCase();
  const passage = documentation.toLowerCase();
  const words = new Set(claim.match(/[\p{L}\p{N}_]+/gu) ?? []);
  const sourceWords = new Set(passage.match(/[\p{L}\p{N}_]+/gu) ?? []);
  for (const [left, right] of OPPOSITES) {
    if (!left || !right) continue;
    if (words.has(left) && !sourceWords.has(left) && sourceWords.has(right)) return true;
    if (words.has(right) && !sourceWords.has(right) && sourceWords.has(left)) return true;
  }

  const negative = /\b(?:never|not|cannot|avoid|don['’]t|doesn['’]t|isn['’]t)\s+(?:(?:be|to|longer)\s+)?([a-z]{3,})\b/gu;
  const sentences = passage.split(/[.!?]\s+/u);
  if (claim.match(negative) || passage.match(negative)) {
    // Compare the most relevant sentence. "Does not need cleanup" elsewhere
    // in a guide says nothing about whether you need to configure a site.
    const anchors = [...words].filter(word => word.length > 2 && !QUERY_LOW_VALUE_WORDS.has(word));
    const ranked = sentences.map(sentence => {
      const terms = new Set(sentence.match(/[\p{L}\p{N}_]+/gu) ?? []);
      return { sentence, terms, score: anchors.filter(word => terms.has(word)).length };
    }).sort((a, b) => b.score - a.score);
    const nearest = ranked[0];
    if (nearest) {
      const negatedClaim = new Set([...claim.matchAll(negative)].map(m => m[1]));
      const negatedSource = new Set([...nearest.sentence.matchAll(negative)].map(m => m[1]));
      for (const term of words) {
        if (nearest.terms.has(term) && negatedClaim.has(term) !== negatedSource.has(term)) return true;
      }
    }
  }

  // Direction matters even when both names appear verbatim in a single sentence.
  const relation = /`([^`]+)`\s+(takes precedence over|overrides|depends on|requires)\s+`([^`]+)`/gu;
  for (const [, subject, verb, object] of claim.matchAll(relation)) {
    if (![...passage.matchAll(relation)].some(m => m[1] === subject && m[2] === verb && m[3] === object)) return true;
  }

  // A setting and its condition must occur together. Do not join one
  // setting's value to a neighboring setting's condition.
  const condition = text.match(/\b(?:when|if|unless)\s+([^,.;]+)/iu)?.[1];
  if (condition) {
    const terms = [...topicTerms(condition)].filter(term => term.length > 3 && !QUERY_LOW_VALUE_WORDS.has(term));
    for (const literal of literals.filter(value => /[:=]\s*\S/u.test(value))) {
      if (terms.length >= 2 && !sentences.some(sentence => sentence.includes(literal.toLowerCase())
        && terms.filter(term => sentence.includes(term)).length >= Math.ceil(terms.length / 2))) return true;
    }
  }
  return false;
}

/**
 * Rank a generated block against one source after enforcing its literals.
 *
 * @param {string} text
 * @param {CorpusChunk} source
 */
function generatedSourceScore(text, source) {
  const words = [...new Set((text.toLocaleLowerCase("en-US").match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => word.length > 2 && !LOW_VALUE_WORDS.has(word)))];
  const literals = technicalLiterals(text);
  const documentation = comparable(source.content);
  if (literals.some((literal) => !literalHasSourceSupport(literal, documentation))) return -1;
  if (contradictsSource(text, documentation, literals)) return -1;
  // A warning about a missing key must be about that key in the source.
  // Sharing words with some other warning in the same passage isn't enough.
  for (const match of text.matchAll(/\b(?:without|missing|lacks?)\s+(?:an?\s+|the\s+)?`([^`]+)`/giu)) {
    const key = match[1];
    if (key && !documentation.split(/[.!?]\s+/u).some(sentence =>
      sentence.includes(key) && /\b(?:without|absent|missing|lacks?|omitted|unset|no|not)\b/iu.test(sentence))) return -1;
  }
  const sourceWords = new Set(documentation.toLocaleLowerCase("en-US").match(/[\p{L}\p{N}]+/gu) ?? []);
  const supported = words.filter((word) => groundedVariants(word).some((variant) => sourceWords.has(variant))).length;
  const ratio = words.length ? supported / words.length : 1;
  const firstWord = text.toLocaleLowerCase("en-US").match(/[\p{L}\p{N}]+/u)?.[0] ?? "";
  const unsupportedAction = LEADING_ACTION_WORDS.has(firstWord)
    && !groundedVariants(firstWord).some((variant) => sourceWords.has(variant));
  const reversesWarning = (firstWord === "use" || LEADING_ACTION_WORDS.has(firstWord))
    && literals.some((literal) => literalHasOnlyNegativeSupport(literal, documentation));
  if (unsupportedAction || reversesWarning || supported < Math.min(2, words.length) || ratio < 0.5) return -1;
  return supported * 10 + ratio;
}

/**
 * Find repeated answer blocks after removing numbering and citations.
 *
 * @param {string[]} blocks
 */
function repeatedBlocks(blocks) {
  const seen = new Set();
  for (const block of blocks) {
    const value = comparable(block)
      .replace(/^\s*(?:[-*+]|\d+\.)\s*/u, "")
      .replace(/\s*\[Source \d+\]\s*$/u, "")
      .toLocaleLowerCase("en-US");
    if (value.length < 12) continue;
    if (seen.has(value)) return true;
    seen.add(value);
  }
  return false;
}

/**
 * Verify that a generated answer remains traceable to its supplied sources.
 *
 * @param {string} answer
 * @param {CorpusChunk[]} sources
 * @param {string | null} finishReason
 * @returns {{ok: true} | {ok: false, reason: string, unsupported?: string[]}}
 */
export function validateGroundedAnswer(answer, sources, finishReason) {
  if (!answer.trim()) return { ok: false, reason: "empty" };
  if (finishReason === "length") return { ok: false, reason: "truncated" };
  if (!sources.length) return { ok: false, reason: "missing-sources" };

  const citations = [...answer.matchAll(/\[Source (\d+)\]/gu)].map((match) => Number(match[1]));
  if (!citations.length || citations.some((source) => source < 1 || source > sources.length)) {
    return { ok: false, reason: "invalid-citations" };
  }
  const blocks = proseBlocks(answer);
  if (blocks.length > 4 || answer.trim().split(/\s+/u).length > 120) {
    return { ok: false, reason: "too-long" };
  }
  if (blocks.some((block) => /(?:`{3,}|~{3,})/u.test(block))) {
    return { ok: false, reason: "unsupported-content" };
  }
  if (blocks.some((block) => block.length > 20 && !/\[Source \d+\]/u.test(block))) {
    return { ok: false, reason: "missing-block-citation" };
  }
  if (repeatedBlocks(blocks)) return { ok: false, reason: "repetition" };

  const unsupported = [...new Set(blocks.flatMap((block) => {
    const sourceNumbers = [...block.matchAll(/\[Source (\d+)\]/gu)].map((match) => Number(match[1]));
    const documentation = comparable(sourceNumbers.map((number) => sources[number - 1]?.content ?? "").join("\n"));
    return technicalLiterals(block).filter((literal) => !documentation.includes(comparable(literal)));
  }))];
  if (unsupported.length) return { ok: false, reason: "unsupported-literals", unsupported };
  const unsupportedWording = blocks.some((block) => {
    const sourceNumbers = [...block.matchAll(/\[Source (\d+)\]/gu)].map((match) => Number(match[1]));
    if (!sourceNumbers.length) return true;
    const cited = sourceNumbers.map((number) => sources[number - 1]).filter((source) => source !== undefined);
    const wording = block.replace(/^\s*(?:[-*+]|\d+\.)\s*/u, "").replace(/\s*\[Source \d+\]\s*/gu, "").trim();
    return !cited.some((source) => wordingHasSourceSupport(wording, source));
  });
  if (unsupportedWording) return { ok: false, reason: "unsupported-content" };
  return { ok: true };
}

/**
 * Validate cited Markdown and retain only the sources its citations use.
 *
 * @param {string} answer
 * @param {CorpusChunk[]} sources
 * @param {string | null} finishReason
 * @returns {{ok: true, answer: string, sources: CorpusChunk[], filtered: false} | {ok: false, reason: string, unsupported?: string[]}}
 */
export function formatGroundedMarkdown(answer, sources, finishReason) {
  const trimmed = answer.trim();
  const grounding = validateGroundedAnswer(trimmed, sources, finishReason);
  if (!grounding.ok) return grounding;
  const numbers = [...new Set([...trimmed.matchAll(/\[Source (\d+)\]/gu)].map((match) => Number(match[1])))];
  const selected = numbers.map((number) => sources[number - 1]).filter((source) => source !== undefined);
  const positions = new Map(numbers.map((number, index) => [number, index + 1]));
  const markdown = trimmed.replace(/\[Source (\d+)\]/gu, (_citation, number) => `[Source ${positions.get(Number(number))}]`);
  return { ok: true, answer: markdown, sources: selected, filtered: false };
}

/**
 * Split prose for source checks without losing the original paragraph or list.
 * A command containing punctuation stays intact even at a sentence boundary.
 * @param {string} answer
 */
function answerSentences(answer) {
  const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "sentence" }) : null;
  const blocks = proseBlocks(answer.replace(/\n(?=[ \t]*(?:[-*+]|\d+\.)\s+)/gu, "\n\n"));
  return blocks.flatMap((block, paragraph) => {
    const marker = block.match(/^(?:[-*+]|\d+\.)\s+/u)?.[0] ?? "";
    const text = block.slice(marker.length).replace(/\s*\n\s*/gu, " ").replace(/\[Source \d+\]/gu, "").trim();
    if (!segmenter) return [{ text, paragraph, marker }];
    const mask = text.replace(/`[^`]*`/gu, code => "X" + "x".repeat(code.length - 1));
    return Array.from(segmenter.segment(mask), ({ index, segment }) => ({
      text: text.slice(index, index + segment.length).trim(), paragraph, marker
    }));
  });
}

/**
 * Keep adjacent sentences together and cite once per consecutive passage.
 * @param {Array<{content:string, source:number, paragraph:number, marker:string}>} matched
 * @param {number[]} used
 */
function citedProse(matched, used) {
  return matched.map((item, index) => {
    const previous = matched[index - 1];
    const next = matched[index + 1];
    const separator = !previous ? "" : previous.paragraph === item.paragraph ? " "
      : previous.marker && item.marker ? "\n" : "\n\n";
    const marker = previous?.paragraph === item.paragraph ? "" : item.marker;
    const citation = next?.paragraph === item.paragraph && next.source === item.source
      ? "" : ` [Source ${used.indexOf(item.source) + 1}]`;
    return separator + marker + item.content + citation;
  }).join("");
}

/**
 * Match generated prose to documentation and append verified citations.
 *
 * @param {string} answer
 * @param {CorpusChunk[]} sources
 * @param {string | null} finishReason
 * @param {string} [question]
 * @param {"bullets" | "prose"} [style]
 * @returns {{ok: true, answer: string, sources: CorpusChunk[], filtered: boolean} | {ok: false, reason: string, unsupported?: string[], missing?: string[]}}
 */
export function formatGeneratedAnswer(answer, sources, finishReason, question = "", style = "bullets") {
  if (finishReason === "length") return { ok: false, reason: "truncated" };
  const visible = visibleGeneratedText(answer);
  if (!visible) return { ok: false, reason: "empty" };
  if (!sources.length) return { ok: false, reason: "missing-sources" };
  if (documentedOrder(sources, question)) return { ok: false, reason: "documented-order" };
  const prose = style === "prose";
  const rawBlocks = prose ? answerSentences(visible)
    : proseBlocks(visible).slice(0, 6).map((text, paragraph) => ({ text, paragraph, marker: "- " }));
  /** @type {Array<{content: string, source: number, paragraph: number, marker: string}>} */
  const matched = [];
  for (const [blockIndex, { text: raw, paragraph, marker }] of rawBlocks.entries()) {
    // A bare affirmation cannot be verified independently of the claim.
    if (prose && /^(?:yes|no|sure|ok|okay|not always|not quite|here are the steps|here[’']s how)[.!:]?$/iu.test(raw.trim())) continue;
    const sentence = prose ? raw.replace(/^(?:yes|no),\s+/iu, "").replace(/^\*\*([^*]+):\*\*\s*/u, "") : raw;
    if (!sentence && prose) continue;
    const normalized = stripAnswerFormLabel(sentence
      .replace(/^\s*(?:[-*+]|\d+\.)\s+/u, "")
      .replace(/\s*\[Source \d+\]\s*/gu, "")
      .trim());
    if (!normalized
      || normalized.length > (prose ? 560 : 280)
      || /^#{1,6}\s/u.test(normalized)
      || /(?:`{3,}|~{3,})/u.test(normalized)
      || /<\/?[a-z][a-z\d-]*(?:\s[^>]*)?>/iu.test(normalized.replace(/`[^`\n]*`/gu, ""))) {
      if (blockIndex === 0) return { ok: false, reason: "unsupported-content" };
      continue;
    }
    if (/:$/u.test(normalized)) {
      if (blockIndex === 0) return { ok: false, reason: "unsupported-content" };
      continue;
    }
    const phrased = sentence !== raw && /^[a-z]/u.test(normalized) ? normalized.charAt(0).toUpperCase() + normalized.slice(1) : normalized;
    const content = /[.!?]$/u.test(phrased) ? phrased : `${phrased}.`;
    const ranked = sources
      .map((source, index) => ({ index, score: generatedSourceScore(content, source) }))
      .filter((candidate) => candidate.score >= 0)
      .sort((a, b) => b.score - a.score || a.index - b.index);
    const best = ranked[0];
    if (!best) {
      if (blockIndex === 0) return { ok: false, reason: "unsupported-content" };
      continue;
    }
    const key = comparable(content).toLocaleLowerCase("en-US");
    if (!matched.some((item) => comparable(item.content).toLocaleLowerCase("en-US") === key)) {
      matched.push({ content, source: best.index, paragraph, marker });
    }
    if (!prose && matched.length >= 4) break;
  }
  if (!matched.length) return { ok: false, reason: "unsupported-content" };
  const used = [...new Set(matched.map((item) => item.source))];
  const selected = used.map((index) => sources[index]).filter((source) => source !== undefined);
  const markdown = prose ? citedProse(matched, used) : matched.map((item) => `- ${item.content} [Source ${used.indexOf(item.source) + 1}]`).join("\n");
  const coverage = validateQuestionCoverage(markdown, sources, question);
  if (!coverage.ok) return coverage;
  return { ok: true, answer: markdown, sources: selected, filtered: matched.length < rawBlocks.length };
}

/**
 * Convert model JSON into cited Markdown after validation.
 *
 * @param {string} answer
 * @param {CorpusChunk[]} sources
 * @param {string | null} finishReason
 * @returns {{ok: true, answer: string, sources: CorpusChunk[], filtered: boolean} | {ok: false, reason: string, unsupported?: string[]}}
 */
export function formatGroundedAnswer(answer, sources, finishReason) {
  if (finishReason === "length") return { ok: false, reason: "truncated" };
  /** @type {unknown} */
  let parsed;
  try {
    const trimmed = answer.trim();
    const unfenced = trimmed.replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "");
    try {
      parsed = JSON.parse(unfenced);
    } catch {
      const start = unfenced.indexOf("{");
      const end = unfenced.lastIndexOf("}");
      if (start < 0 || end <= start) throw new SyntaxError("No JSON object found.");
      parsed = JSON.parse(unfenced.slice(start, end + 1));
    }
  } catch {
    return { ok: false, reason: "invalid-json" };
  }
  if (!parsed || typeof parsed !== "object" || !("items" in parsed) || !Array.isArray(parsed.items)) {
    return { ok: false, reason: "invalid-shape" };
  }
  if (parsed.items.length < 1 || parsed.items.length > 3) return { ok: false, reason: "invalid-shape" };
  /** @type {Array<{content: string, source: number}>} */
  const items = [];
  for (const item of parsed.items) {
    if (!item || typeof item !== "object" || !("text" in item) || !("source" in item)) {
      return { ok: false, reason: "invalid-shape" };
    }
    if (typeof item.text !== "string" || !Number.isInteger(item.source)) {
      return { ok: false, reason: "invalid-shape" };
    }
    let source = Number(item.source);
    const content = stripAnswerFormLabel(item.text.trim().replace(/\s+/gu, " ").replace(/^(?:[-*+]|\d+\.)\s+/u, ""));
    if (!content || content.length > 140 || /(?:`{3,}|~{3,}|\[Source \d+\])/u.test(content) || source < 1 || source > sources.length) {
      return { ok: false, reason: "invalid-shape" };
    }
    const literals = technicalLiterals(content);
    if (literals.length) {
      const supportedSource = sources.findIndex((candidate) => {
        const documentation = comparable(candidate.content);
        return literals.every((literal) => documentation.includes(comparable(literal)));
      });
      if (supportedSource >= 0) source = supportedSource + 1;
    }
    const sourceChunk = sources[source - 1];
    if (!sourceChunk || !wordingHasSourceSupport(content, sourceChunk)) continue;
    const candidate = `- ${content} [Source ${source}]`;
    if (!validateGroundedAnswer(candidate, sources, finishReason).ok) continue;
    if (!items.some((item) => comparable(item.content).toLocaleLowerCase("en-US") === comparable(content).toLocaleLowerCase("en-US"))) {
      items.push({ content, source });
    }
  }
  if (!items.length) return { ok: false, reason: "unsupported-content" };
  const sourceNumbers = [...new Set(items.map((item) => item.source))];
  const selectedSources = sourceNumbers.map((number) => sources[number - 1]).filter((source) => source !== undefined);
  const markdown = items.map((item) => `- ${item.content} [Source ${sourceNumbers.indexOf(item.source) + 1}]`).join("\n");
  const grounding = validateGroundedAnswer(markdown, selectedSources, finishReason);
  return grounding.ok
    ? { ok: true, answer: markdown, sources: selectedSources, filtered: items.length < parsed.items.length }
    : grounding;
}
