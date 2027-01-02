---
title: Cloud sign-in
description: Choose ChatGPT, Claude or Gemini without downloading a local model.
weight: 5
llms: guides
menus:
  documentation:
    weight: 5
---

# Cloud sign-in

Open the model list beneath the question box. Models that run on this
device appear first. **Documentation** finds answers without a model.
**ChatGPT**, **Claude** and **Gemini** appear in the Cloud group below
them. Choosing one never sends a question or downloads a local model.

## Use your existing chat account

An arrow beside the name means the conversation continues on the
provider's site. Enter a question and select **Review**. Edit the prompt
or remove any passages you prefer to keep private. Select **Copy prompt**,
open the chat service, sign in there and paste the prompt.

The assistant never puts the prompt in a link. If the browser blocks
clipboard access, use your device’s Copy command on the selected text.

## Get an answer in the panel

When the site has configured sign-in, select the provider and use the
sign-in button. Gemini uses your Google account. Complete sign-in in the
new tab and return to the assistant. Check who pays for the request before
pressing **Ask**.

The assistant sends the current question and relevant passages through the
named service. Earlier turns stay in the browser. It checks the answer
against the passages and adds links to the documentation.
**Sign out** disconnects the assistant. Use **New chat** to clear the
visible conversation.

## Configure a site

A static site offers all three external chats by default. Use
`cloud: false` in `.smgen-assistant.yaml` to remove the group. A mapping
shows only the named providers. For example, this configuration offers
in-panel ChatGPT and Claude alongside the external Gemini chat.

```yaml
cloud:
  chatgpt: https://assistant-api.example.org
  claude: https://assistant-api.example.org
  gemini: handoff
```

For in-panel answers, deploy the optional Node service from
`node_modules/smgen-assistant/cloud/server.mjs`. Follow the registration
and setup instructions in `node_modules/smgen-assistant/cloud/README.md`.
Keep API keys and OAuth secrets on the service. Publish only its origin.

A hosted service uses the site's API account after
[ChatGPT](https://developers.openai.com/siwc/website),
[Claude](https://platform.claude.com/docs/en/manage-claude/oauth-apps/sign-in-with-claude)
or [Google](https://developers.google.com/identity/openid-connect/openid-connect)
sign-in. Set provider spending limits before enabling access. The service
also supports [eligible ChatGPT plans](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
through a personal listener on the reader's computer. This mode requires
neither a GPU nor a site-funded API key.
