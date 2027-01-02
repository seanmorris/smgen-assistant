// @ts-check

import assert from "node:assert/strict";
import test from "node:test";
import { formatExtractiveAnswer, formatExtractiveAnswerSet, formatGeneratedAnswer, formatGroundedAnswer, formatGroundedMarkdown, validateGroundedAnswer } from "../src/shared/grounding.mjs";

const sources = [{
  id: "1",
  sourceId: "start",
  title: "Getting Started",
  heading: "Create a Site",
  url: "/index.html#create-a-site",
  content: "Run `smgen init`, replace `pages/index.md`, then run `smgen build` and `smgen serve`."
}];

test("grounding accepts cited technical literals copied from a source", () => {
  const answer = "1. Run `smgen init`. [Source 1]\n2. Replace `pages/index.md`. [Source 1]";
  assert.deepEqual(validateGroundedAnswer(answer, sources, "stop"), { ok: true });
});

test("grounding rejects invented identifiers and commands", () => {
  const answer = "Set `SMGEN_CONFIG_PATH`, then run `smgen deploy`. [Source 1]";
  const result = validateGroundedAnswer(answer, sources, "stop");
  assert.equal(result.ok, false);
  assert.equal(result.ok ? "" : result.reason, "unsupported-literals");
  assert.deepEqual(result.ok ? [] : result.unsupported, ["SMGEN_CONFIG_PATH", "smgen deploy"]);
});

test("grounding rejects missing citations, repetition, and truncation", () => {
  assert.equal(validateGroundedAnswer("Run `smgen init`.", sources, "stop").ok, false);
  assert.equal(validateGroundedAnswer("Run `smgen init`. [Source 2]", sources, "stop").ok, false);
  assert.equal(validateGroundedAnswer("Run `smgen init`. [Source 1]", sources, "length").ok, false);
  const repeated = "1. Run `smgen init`. [Source 1]\n2. Run `smgen init`. [Source 1]";
  assert.equal(validateGroundedAnswer(repeated, sources, "stop").ok, false);
});

test("grounding rejects answers beyond the concise response shape", () => {
  const answer = Array.from({ length: 5 }, (_, index) => `- Step ${index + 1} uses \`smgen init\`. [Source 1]`).join("\n");
  assert.deepEqual(validateGroundedAnswer(answer, sources, "stop"), { ok: false, reason: "too-long" });
});

test("structured answers become concise cited Markdown", () => {
  const answer = JSON.stringify({ items: [
    { text: "Run `smgen init`.", source: 1 },
    { text: "Replace `pages/index.md`.", source: 1 }
  ] });
  assert.deepEqual(formatGroundedAnswer(answer, sources, "stop"), {
    ok: true,
    answer: "- Run `smgen init`. [Source 1]\n- Replace `pages/index.md`. [Source 1]",
    sources,
    filtered: false
  });
});

test("cited Markdown keeps natural paraphrases and compacts its sources", () => {
  const primary = sources[0];
  assert.ok(primary);
  const other = { ...primary, id: "2", sourceId: "other", content: "SMGen produces HTML." };
  assert.deepEqual(formatGroundedMarkdown("- Build a page by running `smgen init`. [Source 1]", [primary, other], "stop"), {
    ok: true,
    answer: "- Build a page by running `smgen init`. [Source 1]",
    sources: [primary],
    filtered: false
  });
});

test("cited Markdown rejects an unrelated claim", () => {
  assert.deepEqual(formatGroundedMarkdown("- Bootstrap uploads remote assets. [Source 1]", sources, "stop"), {
    ok: false,
    reason: "unsupported-content"
  });
});

test("generated prose receives citations from its supporting passages", () => {
  const primary = sources[0];
  assert.ok(primary);
  const other = { ...primary, id: "2", sourceId: "other", content: "SMGen produces static HTML pages." };
  assert.deepEqual(formatGeneratedAnswer([
    "- Initialize the site with `smgen init`.",
    "- SMGen produces static HTML pages."
  ].join("\n"), [primary, other], "stop"), {
    ok: true,
    answer: "- Initialize the site with `smgen init`. [Source 1]\n- SMGen produces static HTML pages. [Source 2]",
    sources: [primary, other],
    filtered: false
  });
});

test("generated prose accepts documented call shorthand and inline HTML literals", () => {
  const baseSource = sources[0];
  assert.ok(baseSource);
  const source = {
    ...baseSource,
    content: "Load the module with `<script async type = \"module\">`. Put PHP in a `<script type = \"text/php\">` element. Call `php.run('<?php echo 1;')` and await its exit code."
  };
  assert.equal(formatGeneratedAnswer("- Load the module with a `<script>` whose `type=\"module\"`.\n- Put PHP in a `<script type=\"text/php\">` element.\n- Call `php.run()` and await its exit code.", [source], "stop").ok, true);
});

test("question coverage ignores a leading environment phrase", () => {
  const baseSource = sources[0];
  assert.ok(baseSource);
  const source = {
    ...baseSource,
    content: "Import `PhpWeb`. Listen for `output` and `error` events. Call `php.run('<?php echo 1;')` with a PHP string and await its exit code."
  };
  const answer = "- Import `PhpWeb`.\n- Add `output` and `error` listeners to capture stdout and stderr.\n- Call `php.run()` with the string and store its exit code.";
  assert.equal(formatGeneratedAnswer(answer, [source], "stop", "From JavaScript, how do I run a PHP string, capture stdout and stderr, and get its exit code?").ok, true);
});

test("question coverage lets concise procedures rely on the question's setting", () => {
  const baseSource = sources[0];
  assert.ok(baseSource);
  const staticHtml = {
    ...baseSource,
    content: "PHP can be included in static HTML pages. Load `php-tags.mjs` with an asynchronous `<script type=\"module\">` element. Put PHP inside `<script type=\"text/php\">` and set `data-stdout` to an output selector."
  };
  const staticAnswer = "- Load `php-tags.mjs` from a CDN using an asynchronous `<script type=\"module\">` element.\n- Put PHP inside `<script type=\"text/php\">` and set `data-stdout` to the output selector.";
  assert.equal(formatGeneratedAnswer(staticAnswer, [staticHtml], "stop", "How do I add php-wasm to a plain static HTML page and display PHP output?").ok, true);

  const pglite = {
    ...baseSource,
    content: "Install `php-wasm`, `pdo-pglite`, and `@electric-sql/pglite@^0.5.8`. Pass the `PGlite` constructor into `PhpWeb`. The `pgsql:` PDO driver becomes available. PHP 8.1 or newer and Vrzno are required."
  };
  const pgliteAnswer = "- Install `php-wasm`, `pdo-pglite`, and `@electric-sql/pglite@^0.5.8`.\n- Pass the `PGlite` constructor into `PhpWeb`.\n- Use the `pgsql:` PDO driver and ensure PHP 8.1 or newer and Vrzno are available.";
  assert.equal(formatGeneratedAnswer(pgliteAnswer, [pglite], "stop", "What do I install and pass to PhpWeb so browser PHP can open a PostgreSQL-style PDO database with PGlite?").ok, true);
});

test("generated prose rejects an instruction that reverses a documented warning", () => {
  const baseSource = sources[0];
  assert.ok(baseSource);
  const source = {
    ...baseSource,
    content: "Using `pages dev --no-bundle` can fail before PHP starts. Run `npx wrangler pages dev dist --d1 DB` for local testing."
  };
  assert.deepEqual(formatGeneratedAnswer("- Use `pages dev --no-bundle` for local testing.", [source], "stop"), {
    ok: false,
    reason: "unsupported-content"
  });
});

test("generated prose removes a repeated answer-form cue", () => {
  const baseSource = sources[0];
  assert.ok(baseSource);
  const source = { ...baseSource, content: "SMGen produces static HTML pages." };
  assert.deepEqual(formatGeneratedAnswer("- WHAT: SMGen produces static HTML pages.", [source], "stop"), {
    ok: true,
    answer: "- SMGen produces static HTML pages. [Source 1]",
    sources: [source],
    filtered: false
  });
});

test("generated prose ignores private reasoning tags from chat templates", () => {
  for (const answer of [
    "<think>Compare the source before answering.</think>\n\n- Initialize the site with `smgen init`.",
    "<think>\n\n</think>\n\n- Initialize the site with `smgen init`.\n\n</think>"
  ]) {
    assert.deepEqual(formatGeneratedAnswer(answer, sources, "stop"), {
      ok: true,
      answer: "- Initialize the site with `smgen init`. [Source 1]",
      sources,
      filtered: false
    });
  }
});

test("generated prose rejects output that contains only private reasoning", () => {
  assert.deepEqual(formatGeneratedAnswer("<think>Consider the documentation.</think>", sources, "stop"), {
    ok: false,
    reason: "empty"
  });
});

test("generated prose drops unsupported claims while keeping grounded bullets", () => {
  assert.deepEqual(formatGeneratedAnswer([
    "- Initialize the site with `smgen init`.",
    "- Bootstrap uploads remote assets."
  ].join("\n"), sources, "stop"), {
    ok: true,
    answer: "- Initialize the site with `smgen init`. [Source 1]",
    sources,
    filtered: true
  });
});

test("generated prose drops a stray Markdown fence instead of rendering it as a bullet", () => {
  const baseSource = sources[0];
  assert.ok(baseSource);
  const source = {
    ...baseSource,
    content: [
      "Answer-form annotations identify whether a passage answers what or how.",
      "",
      "```markdown",
      "<!-- <what> -->",
      "A widget is a named group of links.",
      "<!-- </what> -->",
      "```",
      "",
      "The builder removes annotations before sending source text to the model."
    ].join("\n")
  };
  assert.deepEqual(formatGeneratedAnswer([
    "- Answer-form annotations identify whether a passage answers what or how.",
    "- The builder removes annotations before sending source text to the model.",
    "- ```"
  ].join("\n"), [source], "stop"), {
    ok: true,
    answer: [
      "- Answer-form annotations identify whether a passage answers what or how. [Source 1]",
      "- The builder removes annotations before sending source text to the model. [Source 1]"
    ].join("\n"),
    sources: [source],
    filtered: true
  });
  assert.deepEqual(validateGroundedAnswer("- ```. [Source 1]", [source], "stop"), {
    ok: false,
    reason: "unsupported-content"
  });
});

test("generated prose ignores a supplied passage that does not help the answer", () => {
  const primary = sources[0];
  assert.ok(primary);
  const other = { ...primary, id: "2", sourceId: "menus", content: "Use `menus` in page frontmatter." };
  assert.deepEqual(formatGeneratedAnswer("- Initialize the site with `smgen init`.", [primary, other], "stop"), {
    ok: true,
    answer: "- Initialize the site with `smgen init`. [Source 1]",
    sources: [primary],
    filtered: false
  });
});

test("generated prose rejects claims assembled from separate source paragraphs", () => {
  const primary = sources[0];
  assert.ok(primary);
  const source = {
    ...primary,
    content: "Place Markdown pages under `pages/`.\n\nThe watch command rebuilds after a template changes."
  };
  assert.deepEqual(formatGeneratedAnswer("- Copy templates into `pages/`.", [source], "stop"), {
    ok: false,
    reason: "unsupported-content"
  });
});

test("generated prose keeps related facts from one documentation section", () => {
  const primary = sources[0];
  assert.ok(primary);
  const source = {
    ...primary,
    content: [
      "Initialize an empty directory:",
      "```bash\nmkdir my-site\ncd my-site\nsmgen init\n```",
      "Set the site identity in `.smgen-rc`.",
      "Replace `pages/index.md` with your first page.",
      "Build and serve the site with `smgen build` and `smgen serve`.",
      "Open <http://localhost:8000>."
    ].join("\n\n")
  };
  const answer = [
    "- Create an empty directory named `my-site` and navigate into it: `mkdir my-site && cd my-site`",
    "- Initialize SMGen and set the site identity in `.smgen-rc` with `smgen init`.",
    "- Replace `pages/index.md` with your first page and build the site with `smgen build`.",
    "- Serve and view the site using `smgen serve`, then open <http://localhost:8000>"
  ].join("\n");
  const displayed = answer.split("\n").map((line) => `${/[.!?]$/u.test(line) ? line : `${line}.`} [Source 1]`).join("\n");
  assert.deepEqual(formatGeneratedAnswer(answer, [source], "stop"), {
    ok: true,
    answer: displayed,
    sources: [source],
    filtered: false
  });
});

test("generated prose keeps a documented command introduced with generic wording", () => {
  const primary = sources[0];
  assert.ok(primary);
  const source = {
    ...primary,
    content: "Build and serve the site with `smgen build`. On Linux, `smgen watch` builds, serves, and watches the source directories."
  };
  assert.deepEqual(formatGeneratedAnswer(
    "- Use `smgen build` to generate the site or `smgen watch` to build and serve it automatically.",
    [source],
    "stop"
  ), {
    ok: true,
    answer: "- Use `smgen build` to generate the site or `smgen watch` to build and serve it automatically. [Source 1]",
    sources: [source],
    filtered: false
  });
});

test("structured answers accept a JSON fence or short model preface", () => {
  const json = JSON.stringify({ items: [{ text: "Run `smgen init`.", source: 1 }] });
  for (const answer of [`\`\`\`json\n${json}\n\`\`\``, `Here is the answer:\n${json}`]) {
    assert.deepEqual(formatGroundedAnswer(answer, sources, "stop"), {
      ok: true,
      answer: "- Run `smgen init`. [Source 1]",
      sources,
      filtered: false
    });
  }
});

test("structured answers reject invalid JSON and unsupported cited literals", () => {
  assert.deepEqual(formatGroundedAnswer("not json", sources, "stop"), { ok: false, reason: "invalid-json" });
  const answer = JSON.stringify({ items: [{ text: "Run `smgen deploy`.", source: 1 }] });
  assert.deepEqual(formatGroundedAnswer(answer, sources, "stop"), {
    ok: false,
    reason: "unsupported-content"
  });
});

test("structured answers derive citations from exact technical literals", () => {
  const primary = sources[0];
  assert.ok(primary);
  const other = { ...primary, id: "2", sourceId: "other", content: "SMGen produces HTML." };
  const answer = JSON.stringify({ items: [{ text: "Run `smgen init`.", source: 2 }] });
  assert.deepEqual(formatGroundedAnswer(answer, [primary, other], "stop"), {
    ok: true,
    answer: "- Run `smgen init`. [Source 1]",
    sources: [primary],
    filtered: false
  });
});

test("structured answers retain supported items when other items are unsupported", () => {
  const answer = JSON.stringify({ items: [
    { text: "Run `smgen init`.", source: 1 },
    { text: "Create templates and assets.", source: 1 }
  ] });
  assert.deepEqual(formatGroundedAnswer(answer, sources, "stop"), {
    ok: true,
    answer: "- Run `smgen init`. [Source 1]",
    sources,
    filtered: true
  });
});

test("structured answers fail closed when every item is unsupported", () => {
  const answer = JSON.stringify({ items: [
    { text: "Create templates and assets.", source: 1 },
    { text: "Install Bootstrap.", source: 1 }
  ] });
  assert.deepEqual(formatGroundedAnswer(answer, sources, "stop"), { ok: false, reason: "unsupported-content" });
});

test("structured answers allow connective wording around an exact command", () => {
  const baseSource = sources[0];
  assert.ok(baseSource);
  const commandSource = { ...baseSource, content: "Initialize an empty directory:\n\n`smgen init`" };
  const answer = JSON.stringify({ items: [{ text: "Initialize an empty directory by running `smgen init`.", source: 1 }] });
  assert.deepEqual(formatGroundedAnswer(answer, [commandSource], "stop"), {
    ok: true,
    answer: "- Initialize an empty directory by running `smgen init`. [Source 1]",
    sources: [commandSource],
    filtered: false
  });
});

test("structured answers allow grounded paraphrases with new wording", () => {
  const baseSource = sources[0];
  assert.ok(baseSource);
  const pluginSource = {
    ...baseSource,
    content: "Menu plugins can register a custom renderer for a named menu type."
  };
  const answer = JSON.stringify({ items: [{
    text: "Plugins let authors define additional menu types with their own renderer.",
    source: 1
  }] });
  assert.deepEqual(formatGroundedAnswer(answer, [pluginSource], "stop"), {
    ok: true,
    answer: "- Plugins let authors define additional menu types with their own renderer. [Source 1]",
    sources: [pluginSource],
    filtered: false
  });
});

test("structured answers still reject prose unrelated to its source", () => {
  const answer = JSON.stringify({ items: [{ text: "Bootstrap automatically uploads remote assets.", source: 1 }] });
  assert.deepEqual(formatGroundedAnswer(answer, sources, "stop"), { ok: false, reason: "unsupported-content" });
});

test("extractive fallback adds short command blocks to concise prose", () => {
  const baseSource = sources[0];
  assert.ok(baseSource);
  const source = {
    ...baseSource,
    content: "Initialize an empty directory:\n\n```bash\nmkdir my-site\ncd my-site\n```\n\n…\n\nSet the site identity in `.smgen-rc`:\n\nBuild and serve the site."
  };
  assert.equal(formatExtractiveAnswer(source), [
    "- Initialize an empty directory: `mkdir my-site`, `cd my-site` [Source 1]",
    "- Set the site identity in `.smgen-rc`: [Source 1]",
    "- Build and serve the site. [Source 1]"
  ].join("\n"));
  assert.deepEqual(validateGroundedAnswer(formatExtractiveAnswer(source), [source], "stop"), { ok: true });
});

test("extractive fallback balances multiple sources and skips image markers", () => {
  /** @type {import("../src/shared/types.mjs").CorpusChunk} */
  const first = { id: "1", sourceId: "deploy", title: "Deployment", heading: "Actions", url: "/deployment.html#actions", content: "Configure GitHub Actions.\n\n![Screenshot](/actions.png)\n\nUpload `docs/` as the artifact." };
  /** @type {import("../src/shared/types.mjs").CorpusChunk} */
  const second = { id: "2", sourceId: "url", title: "Deployment", heading: "Public URL", url: "/deployment.html#url", content: "Set `BASE_URL` before the build.\n\nUse the public site root." };
  const extracted = formatExtractiveAnswerSet([first, second]);
  assert.deepEqual(extracted.sources, [first, second]);
  assert.equal(extracted.answer, [
    "- Configure GitHub Actions. [Source 1]",
    "- Upload `docs/` as the artifact. [Source 1]",
    "- Set `BASE_URL` before the build. [Source 2]",
    "- Use the public site root. [Source 2]"
  ].join("\n"));
});

test("question-aware fallback omits a weak secondary passage", () => {
  const baseSource = sources[0];
  assert.ok(baseSource);
  const commonjs = {
    ...baseSource,
    id: "commonjs",
    content: "Core Node runtimes support CommonJS. Load `PhpNode` with `require('php-wasm/PhpNode')`, then pass PHP version `8.5` to its constructor."
  };
  const changelog = {
    ...baseSource,
    id: "changelog",
    content: "Expanded Bun testing to include CommonJS coverage."
  };
  const extracted = formatExtractiveAnswerSet([commonjs, changelog], "How do I load the PHP 8.5 runtime from CommonJS in Node.js?");
  assert.deepEqual(extracted.sources, [commonjs]);
  assert.match(extracted.answer, /`require\('php-wasm\/PhpNode'\)`/u);
  assert.doesNotMatch(extracted.answer, /Bun/u);
});

test("extractive fallback omits standalone emphasis labels", () => {
  const baseSource = sources[0];
  assert.ok(baseSource);
  const source = {
    ...baseSource,
    content: "Load `php-tags.mjs` as an asynchronous module.\n\n**JSDelivr**\n\n**Unpkg**\n\nPut PHP in a `<script type=\"text/php\">` element."
  };
  const answer = formatExtractiveAnswer(source, "How do I put PHP in static HTML?");
  assert.doesNotMatch(answer, /JSDelivr|Unpkg/u);
  assert.match(answer, /`php-tags\.mjs`/u);
});

test("question-aware fallback selects feed membership, date order, and missing-date behavior", () => {
  const baseSource = sources[0];
  assert.ok(baseSource);
  const membership = {
    ...baseSource,
    id: "feed-membership",
    heading: "Select Pages",
    content: "Use a list when a page belongs to each named feed:\n\n```yaml\n---\ndate: 2026-10-24T12:30:00Z\nfeeds: [main, releases]\n---\n```\n\nPages without `feeds` do not appear in any RSS feed."
  };
  const dates = {
    ...baseSource,
    id: "feed-dates",
    heading: "Dates and Item Data",
    content: "SMGen chooses an item's publication time in this order:\n\n1. `date`\n2. `created`\n\nA selected page without either field fails the build.\n\nThe default template adds one discovery link for each configured feed."
  };
  const question = "Which frontmatter puts an article in my main and releases RSS feeds, which date does RSS use, and what happens without one?";
  const extracted = formatExtractiveAnswerSet([membership, dates], question);
  assert.match(extracted.answer, /`feeds: \[main, releases\]`/u);
  assert.match(extracted.answer, /publication time in this order: `date`; `created`/u);
  assert.match(extracted.answer, /without either field fails the build/u);
  assert.doesNotMatch(extracted.answer, /discovery link/u);
});

test("question-aware fallback keeps timeline rendering, date, and asset details together", () => {
  const baseSource = sources[0];
  assert.ok(baseSource);
  const timeline = {
    ...baseSource,
    id: "timeline",
    heading: "Timeline Menus",
    content: "A timeline menu renders:\n\n- a linked calendar\n- expandable year and month groups\n\nSMGen chooses dates in this order:\n\n1. `date`\n2. `created`\n3. filesystem birth time\n4. first Git addition time\n5. filesystem modification time\n\nTimeline markup uses native `details` elements. SMGen adds no timeline-specific JavaScript. It links `archive.css` only for a populated rendered timeline."
  };
  const answer = formatExtractiveAnswer(timeline, "How does the calendar group years and months, which dates does it use, and which browser assets load?");
  assert.match(answer, /linked calendar.*expandable year and month groups/u);
  assert.match(answer, /`date`; `created`.*Git addition.*modification time/u);
  assert.match(answer, /no timeline-specific JavaScript.*`archive\.css`/u);
});

test("question-aware fallback preserves configuration order and legacy migration behavior", () => {
  const baseSource = sources[0];
  assert.ok(baseSource);
  const precedence = {
    ...baseSource,
    id: "precedence",
    heading: "Precedence",
    content: "SMGen resolves settings in this order, from lowest to highest:\n\n1. built-in defaults\n2. `.smgen.yaml`\n3. `.smgen.<environment>.yaml`\n4. `.smgen-rc`\n5. `.env`\n6. values exported by the calling process\n\nUse `.smgen-rc` for shell expansion."
  };
  const order = formatExtractiveAnswer(precedence, "My shell value and `.smgen.yaml` disagree. Which one wins?");
  assert.match(order, /lowest to highest: built-in defaults; `.smgen\.yaml`.*values exported by the calling process/u);

  const legacy = {
    ...baseSource,
    id: "legacy",
    heading: "Legacy Navigation",
    content: "Pages without a `menus` field use the original rules:\n\n- `leftBarLink: false` removes the page from the sidebar tree.\n- a page with `date` joins the archive.\n\nPages with a `menus` field use explicit named menu membership instead.\n\nExisting `renderNavBar()` helpers remain usable while a project migrates incrementally."
  };
  const migration = formatExtractiveAnswer(legacy, "Will `leftBarLink` and `renderNavBar()` work while I migrate to named `menus`?");
  assert.match(migration, /`leftBarLink: false`/u);
  assert.match(migration, /explicit named menu membership/u);
  assert.match(migration, /`renderNavBar\(\)` helpers remain usable/u);
});

test("generated prose falls back when it omits the question's documented facts", () => {
  const baseSource = sources[0];
  assert.ok(baseSource);
  const dates = {
    ...baseSource,
    id: "feed-dates",
    heading: "Dates and Item Data",
    content: "SMGen chooses an item's publication time in this order: `date`, then `created`. A selected page without either field fails the build. The default template adds one discovery link for each RSS feed."
  };
  const question = "Which date does RSS use, and what happens without one?";
  assert.deepEqual(formatGeneratedAnswer("The default template adds one discovery link for each RSS feed.", [dates], "stop", question), {
    ok: false,
    reason: "incomplete-answer",
    missing: ["date", "without"]
  });
  assert.equal(formatGeneratedAnswer("SMGen chooses `date`, then `created`, as the publication time. A selected page without either field fails the build.", [dates], "stop", question).ok, true);
});

test("Generated prose keeps related sentences together and cites each change in source", () => {
  const first = sources[0];
  assert(first);
  const other = { ...first, id: "2", sourceId: "other", content: "SMGen produces static HTML pages. The browser loads the documentation." };
  const answer = "Run `smgen init`. Replace `pages/index.md`, then run `smgen build`. SMGen produces static HTML pages.\n\nThe browser loads the documentation.";
  assert.deepEqual(formatGeneratedAnswer(answer, [first, other], "stop", "", "prose"), {
    ok: true,
    answer: "Run `smgen init`. Replace `pages/index.md`, then run `smgen build`. [Source 1] SMGen produces static HTML pages. [Source 2]\n\nThe browser loads the documentation. [Source 2]",
    sources: [first, other], filtered: false
  });
});

test("Generated prose retains numbered steps with a prose introduction and rejects unsupported commands", () => {
  const first = sources[0];
  assert(first);
  assert.deepEqual(formatGeneratedAnswer("Run `smgen init`.\n1. Replace `pages/index.md`.\n2. Run `smgen build`.\n3. Run `smgen nonexistent`.", sources, "stop", "", "prose"), {
    ok: true,
    answer: "Run `smgen init`. [Source 1]\n\n1. Replace `pages/index.md`. [Source 1]\n2. Run `smgen build`. [Source 1]",
    sources: [first], filtered: true
  });
  assert.equal(formatGeneratedAnswer("Run `smgen nonexistent`.", sources, "stop", "", "prose").ok, false);
});

test("Generated prose checks more than four sentences without adding list markers", () => {
  const first = sources[0];
  assert(first);
  const answer = "Run `smgen init`. Replace `pages/index.md`. Run `smgen build`. Run `smgen serve`. Open the browser.";
  const source = { ...first, content: answer };
  assert.deepEqual(formatGeneratedAnswer(answer, [source], "stop", "", "prose"), {
    ok: true, answer: answer + " [Source 1]", sources: [source], filtered: false
  });
});

test("a correct ordering followed by a reversed conclusion yields the documented ranking", () => {
  const source = { ...sources[0], id:"rank", sourceId:"main", title:"Configuration", heading:"Order", url:"/order",
    content: "Settings apply from lowest to highest:\n\n1. defaults\n2. `.smgen.yaml`\n3. exported shell values\n\nMore setup." };
  const question = "Which wins, the shell or `.smgen.yaml`?";
  for (const raw of ["The `.smgen.yaml` file will override the shell value.",
    "Settings apply from lowest to highest: defaults, `.smgen.yaml`, exported shell values. The file wins."]) {
    assert.equal(formatGeneratedAnswer(raw, [source], "stop", question, "prose").ok, false);
  }
  const result = formatExtractiveAnswerSet([source], question);
  assert.deepEqual(result.sources, [source]);
  assert.equal(result.answer, "Settings apply from lowest to highest: [Source 1]\n\n1. defaults\n2. `.smgen.yaml`\n3. exported shell values");
});

test("discard an unverified opener, never change the condition on a warning", () => {
  const first = sources[0];
  assert(first);
  const source = { ...first, content: "Set `feeds` to select feeds. Without `date` a selected page fails the build." };
  const bad = "Without `feeds` a selected page fails the build.";
  const good = "Without `date` a selected page fails the build.";
  for (const answer of [bad, "Yes.", "No. " + bad]) {
    assert.equal(formatGeneratedAnswer(answer, [source], "stop", "", "prose").ok, false);
  }
  const result = formatGeneratedAnswer("Yes. " + good, [source], "stop", "", "prose");
  assert(result.ok);
  assert.equal(result.answer, good + " [Source 1]");
  assert.equal(formatGeneratedAnswer(good, [source], "length", "", "prose").ok, false);
});

test("high word overlap cannot reverse a prohibition or a documented state", () => {
  const first = sources[0];
  assert(first);
  for (const [text, wrong] of [
    ["Never put secret keys or tokens in public Markdown.", "Put secret keys or tokens in public Markdown."],
    ["External links and scripts are disabled in previews.", "External links and scripts are enabled in previews."],
    ["The payment service remains responsible for tax and shipping.", "The payment service is not responsible for tax and shipping."],
    ["Use `share: true` for public drafts.", "Use `share: true` for private drafts."],
    ["`alpha` takes precedence over `beta`.", "`beta` takes precedence over `alpha`."],
    ["Set `COPY=1` for shared assets. Use `0` when the project owns every asset.", "Set `COPY=1` when the project owns every asset."]
  ]) {
    assert(text && wrong);
    assert.equal(formatGeneratedAnswer(wrong, [{ ...first, content: text }], "stop", "", "prose").ok, false, wrong);
  }
});

test("unrelated warnings do not reject valid setup instructions", () => {
  const first = sources[0];
  assert(first);
  const docs = [{ ...first, content: "Configure Pages to use GitHub Actions. The workflow does not need a cleanup step." }];
  const answer = formatGeneratedAnswer("Sure. You need to configure Pages to use GitHub Actions.", docs, "stop", "", "prose");
  assert(answer.ok);
  assert.equal(answer.answer, "You need to configure Pages to use GitHub Actions. [Source 1]");
});

test("a sentence starting with an inline identifier gets its own citation", () => {
  const first = sources[0];
  assert(first);
  const docs = [{ ...first, content: "The service manages tax." }, { ...first, id:"store", content: "`shop` adds checkout controls." }];
  const answer = formatGeneratedAnswer("The service manages tax. `shop` adds checkout controls.", docs, "stop", "", "prose");
  assert(answer.ok);
  assert.equal(answer.answer, "The service manages tax. [Source 1] `shop` adds checkout controls. [Source 2]");
});
