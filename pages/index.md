---
title: Getting Started
description: Build a private in-browser documentation assistant for an SMGen site.
weight: 0
llms: start
author:
  - name: Sean Morris
jsonld:
  "@context": https://schema.org
  "@graph":
    - "@type": WebSite
      "@id": "https://seanmorris.github.io/smgen-assistant/#website"
      url: https://seanmorris.github.io/smgen-assistant/
      name: smgen-assistant
      description: Build a private, in-browser AI assistant for an SMGen site.
      inLanguage: en
      author:
        "@id": "https://seanmorris.github.io/smgen-assistant/#author"
    - "@type": WebPage
      "@id": "https://seanmorris.github.io/smgen-assistant/#webpage"
      url: https://seanmorris.github.io/smgen-assistant/
      name: Getting Started
      description: Build a private, in-browser AI assistant for an SMGen site.
      inLanguage: en
      isPartOf:
        "@id": "https://seanmorris.github.io/smgen-assistant/#website"
      about:
        "@id": "https://seanmorris.github.io/smgen-assistant/#software"
      mainEntity:
        "@id": "https://seanmorris.github.io/smgen-assistant/#software"
      author:
        "@id": "https://seanmorris.github.io/smgen-assistant/#author"
    - "@type": SoftwareSourceCode
      "@id": "https://seanmorris.github.io/smgen-assistant/#software"
      url: https://seanmorris.github.io/smgen-assistant/
      name: smgen-assistant
      description: Build a private, in-browser AI assistant for an SMGen site.
      codeRepository: https://github.com/seanmorris/smgen-assistant
      license: https://www.apache.org/licenses/LICENSE-2.0
      programmingLanguage: JavaScript
      author:
        "@id": "https://seanmorris.github.io/smgen-assistant/#author"
    - "@type": Person
      "@id": "https://seanmorris.github.io/smgen-assistant/#author"
      name: Sean Morris
menus:
  documentation:
    title: Getting Started
    weight: 0
---

# smgen-assistant

smgen-assistant adds a local documentation assistant to an
[SMGen](https://seanmorris.github.io/smgen/) site. It builds a static search
corpus from the site's Markdown and runs WebLLM in the visitor's browser.
Local questions, excerpts and answers stay on that device. Readers can
also [choose a cloud provider](cloud.html) below the local models.

The default setup uses static files. Sign in with OpenRouter to get cloud
answers in the assistant using your own credits.

## Requirements

The build requires Node.js 20 or newer and an existing SMGen site. See the
[SMGen installation guide](https://seanmorris.github.io/smgen/index.html) to
create one. Local generation requires WebGPU and enough memory for one
configured model. Other devices can use documentation excerpts or a cloud provider.

Install the package in the site project:

```bash
npm install --save-dev smgen-assistant
```

## Add the Assistant

Activate the installed plugin in `.smgen.yaml`:

```yaml
PLUGINS:
  - use: smgen-assistant
    options:
      config: .smgen-assistant.yaml
    watch:
      - .smgen-assistant.yaml
```

The plugin inserts the deferred loader and builds the corpus inside SMGen's
staged output.

Build and serve the site:

```bash
smgen build
smgen serve
```

Open <http://localhost:8000>. The lotus launcher appears after loading the
configuration. The iframe and corpus load when the visitor opens the assistant.

## First Question

On iPhone, iPad and devices without a compatible GPU, questions return
matching documentation excerpts by default. For a local model the first
question starts its download. The interface reports
the estimated download and memory use before it starts. WebLLM stores the model
in browser storage for later visits.

The assistant retrieves the closest Markdown sections, asks the model to
rephrase those passages, validates the answer, and links each accepted claim
to its source section. A failed validation returns a relevant documented
excerpt when one is available.

## Next Steps

- [Installation](getting-started.html): build output, SMGen hooks, and local verification
- [Configuration](configuration.html): models, device requirements, retrieval, and paths
- [Preparing Content](content.html): corpus selection, section links, and retrieval guidance
- [Browser Runtime](browser-runtime.html): loading, caching, compatibility, and failures
- [Deployment](deployment.html): GitHub Pages and subpath builds
- [Development](development.html): checks, evaluation, and release work
- [Privacy and Licensing](privacy-and-licensing.html): local data flow and third-party terms
