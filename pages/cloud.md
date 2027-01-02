---
title: Personal ChatGPT access
description: Use an eligible ChatGPT plan in a local installation of SMGen Assistant.
weight: 5
llms: guides
menus:
  documentation:
    weight: 5
---

# Personal ChatGPT access

The hosted demo offers local models and **Documentation**. A personal
installation can also use [ChatGPT plan access](https://developers.openai.com/siwc/token-sharing-open-source)
with a listener running on the reader's own computer.

## Ask in the Assistant

1. Open the model picker and choose **ChatGPT** below **Documentation**.
2. Select **Sign in with ChatGPT**. In the OpenAI popup, choose your account
   and approve plan use. The Assistant checks that the account has access
   to a model before enabling **Ask**.
3. Type your question and press **Ask**. OpenAI receives the question and
   relevant passages. The response appears with source links in this conversation.
4. Select **Sign out** to end the session or switch back to a local option.

## Connect a personal installation

Use a trusted local site. Add the following setting to
`.smgen-assistant.yaml`, then rebuild.

```yaml
cloud:
  chatgpt: http://127.0.0.1:8790
```

Run the [personal listener](https://github.com/seanmorris/smgen-assistant/blob/master/cloud/README.md)
on the same computer as the browser. Give it the exact URL of that site's
Assistant frame. It registers the installation with OpenAI and keeps
provider tokens in memory. Only the Assistant session reaches the browser.

## Public sites and intranets

Leave `cloud` unset for local processing. No external access to the
documentation server is required.

[Website sign-in](https://developers.openai.com/siwc/website) alone cannot
authorize model requests. OpenAI directs operators of remotely hosted
products to its [plan access form](https://openai.com/form/sign-in-with-chatgpt-interest/).
Installing the plugin does not grant that access. The model picker ignores
older standalone login links.
