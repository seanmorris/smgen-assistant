# Third-party notices

smgen-assistant bundles [WebLLM](https://github.com/mlc-ai/web-llm), which is licensed under Apache License 2.0.

WebLLM packages model runtime code. Model weights retain the license published by each model author. The default Qwen2.5 model uses the Apache License 2.0. Site operators can select another compatible model and must review its license before distribution.

The configuration example also lists Gemma 2. Gemma is provided under and subject to the [Gemma Terms of Use](https://ai.google.dev/gemma/terms).

The launcher uses [Lotus flower animation.svg](https://commons.wikimedia.org/wiki/File:Lotus_flower_animation.svg) by Denis Giffeler, Wikimedia Commons user Giffeler. The artwork is licensed under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). smgen-assistant removes the original autonomous SMIL timing, applies monochrome styling, and controls the petal animation from the launcher state. The copied SVG contains the attribution, source, license, and modification notice in its XML metadata.

## Optional sign-in service

The OAuth Worker and optional personal listener use [jose](https://github.com/panva/jose) to verify OpenID Connect tokens. Its MIT license is included in the installed dependency. The static site does not load this library.
