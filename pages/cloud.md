---
title: Cloud sign-in
description: Use GPT, Claude or Gemini in the assistant on a static site without downloading a local model.
weight: 5
llms: guides
menus:
  documentation:
    weight: 5
---

# Cloud sign-in

Open the model list below the question box. Local models appear first.
**Documentation** searches the site without a model. At the bottom,
choose GPT-5.4 mini, Claude Haiku 4.5 or Gemini 3.1 Flash Lite. The assistant
never selects a cloud model automatically.

## Get an answer here

1. Select a cloud model, then **Sign in with OpenRouter**. The assistant
   requests a phone-sized window. Your browser may open a tab instead.
2. Sign in on OpenRouter and review the credit and time limits. The assistant
   suggests a $1 limit and a one-hour expiration. OpenRouter lets you change
   these settings before approval.
3. Return to the assistant and press **Ask**. The answer appears here with
   links to the matching sections. You can switch among OpenRouter models
   during this session.

OpenRouter bills your OpenRouter account. A ChatGPT, Claude or Gemini chat
subscription does not cover these requests. **Ask** sends the current
question and relevant documentation excerpts to OpenRouter and the model
provider. Earlier turns stay in the browser.

**Disconnect** clears the key from this panel. Reloading the page or choosing
a local mode also clears it. To revoke the key on OpenRouter, choose
**Manage key** before disconnecting or visit
[OpenRouter keys](https://openrouter.ai/keys). **New chat** clears your
conversation independently of sign-in.

## Use an existing chat subscription

Before connecting, enter a question and select **Review prompt**. Edit
the excerpts and copy the prompt. Open ChatGPT, Claude or Gemini from
the review window and paste the prompt into your own conversation.
The answer appears on that site. The link contains no question or excerpt.

## Configure a static site

The default setup works on HTTPS or localhost. The existing assistant frame
handles the OAuth return. You need no service process, API secret or extra
page. If your Content Security Policy limits connections, allow
`https://openrouter.ai` in the frame’s `connect-src`.

To change the defaults, set `cloud` in `.smgen-assistant.yaml`. A mapping
lists only the providers to show. Use `openrouter` for in-panel answers,
`handoff` for copy and paste, or `cloud: false` to remove the group.

```yaml
cloud:
  chatgpt: openrouter
  claude: openrouter
  gemini: openrouter
```

[OpenRouter OAuth](https://openrouter.ai/docs/guides/overview/auth/oauth)
provides a key that can spend the reader’s credits. Only enable browser
sign-in on a site whose scripts you trust. The assistant keeps the key in
memory and never puts it in browser storage, URLs or the published site.

Sites that register their own provider sign-ins can also specify an HTTPS
service origin per provider. For those optional deployments, see
`node_modules/smgen-assistant/cloud/README.md`.
