# @namzu/cli

The Namzu command line app: an AI agent for your terminal with an interactive screen, headless runs, durable sessions, tools, scheduled jobs and diagnostics. It is built on the Namzu SDK.

## Install

```sh
npm i -g @namzu/cli
namzu
```

Node.js 22.13 or newer is required.

## Usage

```sh
namzu                 # interactive session in the current folder
namzu exec "prompt"   # one prompt, answer on stdout
namzu --help          # every command and flag
```

## Choosing a model for Computer use

In **Settings → Computer use**, choose which model runs screen tasks. Turning on Computer use is a separate step.

| `computerUse.model` | Who handles the task |
| --- | --- |
| `decision` | Decision chooses a fast model for clearly routine work and a reasoning model for complex or uncertain work. |
| `auto` | The conversation provider's fast model when available. |
| `same` | The conversation model. This keeps the earlier default. |
| `provider/model` | A specific model, including a local one that can read images and call tools. |

With no explicit choice, Namzu uses Decision when a decision service is connected or the current chat is on a recognized paid ChatGPT plan. Otherwise it keeps the conversation model. A configured decision service, including a local one, takes priority. Set `NAMZU_NO_DECISION=1` to disable Decision.

In Decision mode, set `computerUse.fastModel` and `computerUse.reasoningModel` to override the provider's fast model and the conversation model. Each accepts a model ID or `provider/model`. Only user and managed settings can choose these models.

Decision sees the goal and completion condition once per task, without screenshots or conversation history. The operator can see the screen. Namzu asks before sending screenshots to a different provider.

For a recognized paid ChatGPT plan, Namzu first tries an experimental Skydive WebRTC session using a temporary headless Chrome, Edge or Chromium profile. Plan type alone does not confirm access. Namzu accepts only a text classification and never runs commands from that channel. If the session is unavailable, Namzu can use the same plan's regular decision route within the session budget. If no confident answer arrives in time, the reasoning model handles the task.

## Repository

<https://github.com/bahadirarda/namzu>

## License

MIT. See the [repository](https://github.com/bahadirarda/namzu).
