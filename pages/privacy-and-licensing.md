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

## Sharing with OpenAI

The optional [personal ChatGPT connection](cloud.html) requires explicit
sign-in. Pressing **Ask** sends the current question and matching passages
through a listener on your computer to OpenAI. Earlier messages stay in
the browser. Use only documentation you are authorized to share externally.

For [hosted ChatGPT](cloud.html#hosted-sites), the panel identifies the
site operator’s relay before sign-in. Opening the panel checks relay
availability using the Assistant frame URL. The Worker handles OAuth and
forwards the question, instructions and relevant passages to OpenAI when
you ask. It holds an encrypted access token for up to 30 minutes. Sign out
to delete the session earlier.

The frame keeps the conversation in this tab's session storage.
**New chat** clears the conversation. **Sign out** ends the Assistant session.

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
