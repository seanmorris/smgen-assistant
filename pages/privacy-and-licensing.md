---
title: Privacy and Licensing
description: Understand local processing, published corpus data, and third-party licenses.
weight: 6
llms: optional
menus:
  documentation:
    weight: 6
---

# Privacy and Licensing

The assistant retrieves documentation in the browser. Local models and
Documentation mode keep questions, excerpts and answers on the device.

## Sharing with a cloud provider

The browser contacts OpenRouter only when you choose to sign in. After
authorization, **Ask** sends your current question and matching excerpts
with source URLs to OpenRouter and the model provider. The full corpus and
prior turns stay in the browser. The assistant checks the response against
the passages before displaying it. Provider data policies apply.

The OpenRouter key remains in memory. **Disconnect** or switch to local
mode to forget it. **Manage key** opens OpenRouter’s controls for revocation.
**New chat** clears the conversation from tab storage. Sites can configure
their own [cloud sign-in](cloud.html) services, named before you send a question.

**Review prompt** lets you copy a question and excerpts into another chat
yourself. The link to the chat service carries no prompt.

## Local model storage

WebLLM downloads runtime and model artifacts from the locations in its model
configuration. The browser may retain those files in IndexedDB.

## Published Corpus

`corpus.json` is a public static asset. It contains the Markdown text selected
for the assistant, plus page titles, section titles, and URLs. Do not place
secrets or private source material under an included `PAGES_DIR`.

Set `assistant: false` on content that should remain outside the corpus. This
setting removes the page from `corpus.json`; it does not make a generated HTML
page private.

## Output Safety

Assistant answers support headings, paragraphs, lists, block quotes, emphasis,
code, and links. The renderer creates DOM nodes directly. It treats raw HTML as
text and rejects executable URL schemes.

The assistant can link to a documented page or heading. It has no tools for
network browsing, command execution, or host-page mutation.

## Project License

smgen-assistant is licensed under the
[Apache License 2.0](https://github.com/seanmorris/smgen-assistant/blob/master/LICENSE).
That license covers the project code and original documentation.

## Third-Party Software and Models

The browser bundle includes
[WebLLM](https://github.com/mlc-ai/web-llm), which uses Apache License 2.0.
Model weights retain the license published by each model author. Review a
model's terms before adding it to a public configuration.

The default Qwen2.5 model uses Apache License 2.0. Gemma 2 is subject to the
[Gemma Terms of Use](https://ai.google.dev/gemma/terms).

## Lotus Artwork

The launcher uses
[Lotus flower animation.svg](https://commons.wikimedia.org/wiki/File:Lotus_flower_animation.svg)
by Denis Giffeler, Wikimedia Commons user Giffeler. The artwork uses
[Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).

smgen-assistant removes the original autonomous SMIL timing, applies
monochrome styling, and controls petal movement from the launcher state. The
copied SVG records the author, source, license, and modifications in its XML
metadata.

See the repository's
[third-party notices](https://github.com/seanmorris/smgen-assistant/blob/master/THIRD_PARTY_NOTICES.md)
for the maintained attribution list.
