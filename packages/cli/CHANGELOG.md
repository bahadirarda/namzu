# @namzu/cli

## 70.2.2

### Patch Changes

- bbb4fb3: On WSL with Claude Code signed in on both Windows and Linux, Namzu now uses the Claude session that is valid now instead of the first one found, and falls back to the other session when a request with the chosen one is refused. `namzu doctor` shows which session was chosen and why.

## 70.2.1

### Patch Changes

- d5457a1: The "Through your subscription" choice for the decision model now appears when your ChatGPT plan is connected through the Codex app's sign-in too, not only through a sign-in Namzu stored itself. Nothing to change on your side.

## 70.2.0

### Minor Changes

- 77bba67: Connect a decision model through your OpenAI API key. The connect flow lists "OpenAI (your API key)" under "Through an API"; it reuses the key from `OPENAI_API_KEY` or the one already saved for the openai provider and asks for one only when there is none. A ChatGPT plan sign-in is never used. In config: `decision: { provider: openai, model?, apiKeyEnv?, timeoutMs? }`. Existing decision blocks are unchanged.
- 77bba67: Quick decisions can now run through the ChatGPT plan you are signed in with, with no extra key and nothing to download. `@namzu/decision` adds a `subscription` provider that takes an injected `complete(request)` (the package still holds no credential) and asks a small model for a strict JSON answer; the questions of one moment about the same text travel as one call. An answer now says how far it can be trusted: the `calibrated` field of an answer is `'logprobs'`, `'self-reported'` or `false` (absent still means measured by a decision service), so a caller that tested `calibrated === false` keeps working, and one that treated any other value as measured should check for `'self-reported'`.

  In the CLI, `decision: { provider: subscription, route: codex }` connects the plan (optional `model`, and `maxCallsPerSession`, default 60). A saved connection wins, then a signed-in subscription (the one your chat model already runs on first), then an OpenRouter key, then this computer, then off. When the plan is the one your chat already uses it connects without asking, with `memory` only recording; otherwise it asks once. Only `notify`, `skill`, `goal` and auto routing act on a named confidence, and only when the model says it is sure; `memory` acts on measured probabilities only and `pick` never asks a subscription. The route is offered only when Namzu holds its own stored ChatGPT sign-in; a sign-in seen only in another app's files is not offered. It says what is sent ("Short excerpts of your chats are sent to your ChatGPT plan to answer quick questions about them.") before the first decision call, tests the plan before saving, and sends nothing for `memory` in shadow mode. Calls are counted per conversation, every request to the plan counts (model listing and retries included), and a 429 pauses decisions for that conversation for 10 minutes, shown in `/status`. Quick decisions wait up to 4 s on this route (5 s for the `decide` tool and the connection test), and a model the plan lists for decisions or classification is preferred over the smallest chat model. To keep the old behaviour do nothing: nothing connects unless you answer the offer or add the block.

## 70.1.0

### Minor Changes

- ee7cba0: You can now run the decision model on your own computer, through Ollama, LM Studio, llama.cpp or vLLM, and it answers every decision point (notify, memory, skill, pick, goal, auto routing and the decide tool). Set `decision: { provider: local, url: 127.0.0.1:11434, model: <name> }`; `wire` (`auto`, `decision` or `chat`), `timeoutMs` and `apiKeyEnv` are optional. With `auto`, models built to decide are asked on `/v1/systemone` and answer with real probabilities; a general model is asked on `/v1/chat/completions`. The address may be a bare `host:port`, and an `https://` address or one on this computer may carry a key (a key for a plain `http://` address elsewhere is refused). An answer whose probability is only a stand-in (`calibrated: false`) never changes what a point or auto routing does; the decision log records it as `uncalibrated`. The connection test works for it, and for an address on this computer the privacy note says nothing leaves it. Existing `azure` and `http` blocks keep working as before.
- a4a0d81: The first time computer use runs with no decision model connected, Namzu now offers once to check this computer and set up a small helper model on it that chooses where to click without a trip to the internet: Yes, Not now (asks again after a day) or Don't ask again. Yes looks at the graphics card, memory, free disk and the model servers on this computer, suggests a model, and downloads only after a second yes that shows the size. Computer use keeps working as before throughout. Turn the offer off with `computerUse.offerLocalDecision: false` (on by default; a project file can only turn it off) or `NAMZU_NO_DECISION=1`. The answer is kept in `computer-use-decision-offer.json`, apart from the offer after a model pick. The "On this computer" decision setup now reads memory and free disk too, and says so when a computer is too small for a model and the API is the better route. The Desktop engine gains `namzu/decision/offer` and `namzu/decision/offer_answer`, and its decision read now carries a one-line description of the computer.
- a4a0d81: Computer use can now run its screen steps on the provider's fast model while the conversation model keeps planning. Nothing changes until you choose it: `computerUse.model` stays `same` (the conversation's own model) by default, and the first time the screen is used in a conversation Namzu offers the fast model once, in one line (Claude Haiku 5.5 on Anthropic, GPT 5.4 Mini on OpenAI, Gemini 3 Flash on Google, DeepSeek Flash on DeepSeek, Haiku 4.5 on Bedrock, and for OpenRouter, Zen and other providers the cheapest priced model that takes images). Say yes, or set `computerUse.model` to `auto` (Settings, Computer use, "Model for computer use"), and the conversation model hands a screen task over in words with a new `computer_task` tool; an operator on the fast model does the looking and clicking, asks you before it acts in an app as before, and returns what it did plus one picture of the screen that goes through the same screen-sharing question as any screenshot. Set it to a model name, as `provider/model`, to choose your own; when that model belongs to another provider than the conversation, Namzu says before the first step that screenshots go there and keeps the steps on the conversation model if you decline. If your account cannot use the fast model (not found, not signed in, not allowed), the next listed model is tried and then the conversation model, and Namzu says so once. Turn the one-time offer off with `computerUse.suggestFastModel: false`. A project file cannot set either setting. Runs with nobody to ask (`exec`, scheduled jobs) and Pals are unchanged.
- a7a37dc: New setting `computerUse.smallScreenshots` (Settings, Computer use: "Smaller screenshots"), on by default. With it on, the terminal app and Desktop send the model computer-use screenshots as JPEG when the picture is large and the JPEG is smaller, so each computer-use step uploads less; set it to `false` to always send PNG, as before. Computer use also tells the model in plain words ("The screen did not change after this click.") when a click, double click, drag or scroll changed nothing on the screen.
- a7a37dc: The engine host now answers four questions for the Desktop app's Decision model settings: `namzu/decision/read` (where the decision model runs, its points and, on this computer, the servers and curated models found), `namzu/decision/set` (through an API, on this computer or off, and each point's switch), `namzu/decision/test` and `namzu/decision/get` (a download through Ollama, only after the app sends the person's confirmation). An app that does not list these methods keeps the settings row that points at the config file. Choosing Off in the app records the same "do not ask again" answer the terminal's Off does. A key sent here goes to the private credential store and is never returned.
- a7a37dc: Connecting a decision model now starts with "Where should the decision model run?": Through an API (OpenRouter, Azure AI Foundry or your own server, as before), On this computer, or Off. On this computer, Namzu looks for Ollama, LM Studio, llama.cpp and vLLM on 127.0.0.1, lists the models already installed (the recommended ones first), and picks by your machine: an NVIDIA card with 8 GB or more gets Kev 4B (fast, good for every point) and Perplexity Decider Flash (more accurate, a bit slower); 16 GB or more with llama.cpp adds Clef Flash; with no such card it says plainly that only the click choice gets faster here and offers the API. If Ollama has no recommended model it offers the download, shows the size and licence, and downloads only after you say yes. For LM Studio and llama.cpp it shows the one command to run. A model on this computer is loaded before the connection test, so the test measures a warm answer. `/status` now says where the decision model runs and which model. Off records that you do not want one, and "Not now" and "Don't ask again" work as before.
- 354a64f: The first computer-use offer has a new choice, "Set it up for me", when no model server is found on this computer, the computer is big enough for a local decision model and you have not turned the decision model off. It opens a new conversation titled "Set up the local decision model" whose first message is a prepared one with this computer's facts. The conversation always asks before running a command, whatever your default permission mode is, and adds no allow rule. Namzu then watches its own read of this computer, not the agent's reply, and when the recommended model appears on a local server it connects it, tests it and says one line, "Ready: Kev 4B on this computer, answers in about 50 ms." If you connected another decision model meanwhile, nothing is replaced: you are asked "Found Kev 4B on this computer. Use it?". If the model connects but its test does not answer, the line says it is connected and to try the test again in Settings. The watch stops when you leave the conversation, when the conversation ends without the model, and after 30 minutes. If the conversation ends without it, you get the reason and "Nothing was changed in Namzu"; the offer is asked again tomorrow and "don't ask again" is never written for you. The Desktop host gains `namzu/decision/setup` and `namzu/decision/setup_check` (with an optional `use` flag), and the decision model read gains `setupRecipe`. Nothing existing changes.

### Patch Changes

- a7a37dc: `namzu exec --browser` (and `exec --json --browser`) lists the browser tools in the first model request instead of behind `search_tools`, which saves one model round trip per run.
- a7a37dc: Computer-use frames shown in Desktop are sent as JPEG only to an app that says it can show one (`namzu/computer-frame-jpeg`); an older app keeps getting PNG frames. The SDK computer-use tool takes a new optional `observationFormat` for the picture its `onObservation` receives; it follows `screenshotFormat` when absent, so nothing changes for existing callers.
- 354a64f: The two computer-use setup prompts now take fair turns. The "Computer use steps run faster on <model>" suggestion keeps its own answer (Yes, Not now, Don't ask again; Not now asks again after a day, Esc counts as Not now) and is never asked once `computerUse.model` is set. When both prompts are due in one session, the decision-model offer comes first and the suggestion waits for a later session, so the decision offer is no longer shut out.
- 354a64f: "Set it up for me" now agrees across the terminal and the app: a decision model reached over HTTP at an address on this computer counts as running on this computer in both, the app takes its waiting limits from the engine instead of keeping its own copy, and cancelling the job while a check is running saves nothing and leaves your decision model as it was.
- Updated dependencies [a4a0d81]
- Updated dependencies [a7a37dc]
- Updated dependencies [a7a37dc]
- Updated dependencies [a7a37dc]
  - @namzu/sdk@89.1.0
  - @namzu/computer-use@4.14.0

## 70.0.0

### Major Changes

- f3325f4: The extension and brand-pack publisher is now "namzu": its key is `namzu-2026` and its ids start with `ai.namzu.` (`ai.namzu.brand.` for brand packs). The previous publisher key, name and id prefixes are no longer trusted, so an extension or brand pack signed with them is refused as coming from an untrusted publisher. To keep using one, ask its publisher to re-sign it with `namzu-2026` under an `ai.namzu.` id, then add it again. A signed brand pack now reads "verified by Namzu", and the terminal header and the agents screen read "Namzu vX" with no byline. No command, flag or setting changes.

### Minor Changes

- c30aa13: Adds the `namzu/usage/report` method to the desktop host: spend over the last 7, 30, 90 or 365 days by day and by model, conversation or project, read from the same record as `namzu cost`. A price that is not known is `null` and is never reported as zero. Nothing changes for existing callers; an older app does not call it.

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- 6d35043: `namzu exec --help` said `--max-iterations` defaults to 50. The default is unlimited, as it has always been; the help now says so.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
- 3c72d68: Namzu now answers "What can you do?" and other simple questions in plain words. The assistant introduces itself by what it does for the person in the app they are using, and the SDK's coding-agent doctrine gains a short "Talking to people" block (a simple question gets one to three sentences, a longer answer opens with the one thing to know), placed before the working rules and absent from sub-agents. In Desktop, the "What can you do?" starter now puts exactly that question in the box instead of adding a stray full stop. Nothing to change in your code; text that was written to override these prompt lines can drop them.
- Updated dependencies [dad08bf]
- Updated dependencies [6d35043]
- Updated dependencies [f3325f4]
- Updated dependencies [f3325f4]
- Updated dependencies [f3325f4]
- Updated dependencies [f3325f4]
- Updated dependencies [3c72d68]
- Updated dependencies [c30aa13]
  - @namzu/browser@3.5.1
  - @namzu/computer-use@4.13.2
  - @namzu/files@1.1.6
  - @namzu/anthropic@7.4.1
  - @namzu/deepseek@2.5.7
  - @namzu/google@2.0.2
  - @namzu/http@6.3.2
  - @namzu/ollama@2.4.2
  - @namzu/openai@5.0.4
  - @namzu/openrouter@4.0.4
  - @namzu/zen@6.0.1
  - @namzu/sandbox@64.0.0
  - @namzu/sdk@89.0.0
