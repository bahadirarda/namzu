/**
 * Setup recipes: the jobs Namzu hands to a conversation instead of doing itself ("Set it up for
 * me"). A recipe is text and rules, no I/O: when its button shows, what to say about this computer,
 * the prepared first message for each operating system, how to tell from the engine's own read that
 * the job is done, and the lines that report how it went. The host reads the machine and runs the
 * conversation; the app watches the engine, never the agent's words.
 *
 * Pure data and functions, so every message is tested as data.
 */

import { type CuratedDecisionModel, findCuratedDecisionModel, modelGetCommand } from './models.js'

export type SetupOs = 'windows' | 'macos' | 'linux'

/** Every setup conversation asks before each command; this is the one mode it is ever sent with. */
export const SETUP_PERMISSION_MODE = 'prompt'

/** The longest a setup job is watched: past it, the watch stops and says so. */
export const SETUP_MAX_WATCH_MS = 30 * 60_000

/**
 * How long a setup conversation must sit idle after the agent's last reply, with the model still
 * missing, before the job counts as ended without it (the engine may need a moment to show it).
 */
export const SETUP_IDLE_GRACE_MS = 45_000

/** The ports a model server may already answer on, in the order the message names them. */
export const SETUP_SERVER_PORTS = [11434, 1234, 8080, 8000] as const

/** What the recipe needs to know about this computer to write its message. */
export interface SetupFacts {
	readonly os: SetupOs
	/** Running inside WSL: the install goes on the Linux side. */
	readonly wsl?: boolean
	/** One plain line about the machine (graphics card, memory, free disk), as the check described it. */
	readonly machine: string
	/** The curated model the machine check recommends. */
	readonly modelId: string
}

/** The part of the engine's `namzu/decision/read` answer a recipe looks at. */
export interface SetupSnapshot {
	readonly place: 'off' | 'api' | 'local'
	readonly switchedOff: boolean
	readonly local?: {
		readonly noLocal?: boolean
		readonly servers: readonly { readonly url: string }[]
		readonly models: readonly {
			readonly id: string
			readonly label: string
			readonly installedOn?: string
			readonly installedName?: string
		}[]
	}
}

/** The person's earlier answers: Off, or "no local model", both end the offer. */
export interface SetupAnswers {
	/** The person chose Off or "Don't ask again" for a local decision model. */
	readonly declined?: boolean
}

export type SetupVerdict =
	| { readonly done: false }
	| {
			readonly done: true
			readonly modelId: string
			readonly label: string
			readonly url: string
			readonly name: string
	  }

export interface SetupTestOutcome {
	readonly ok: boolean
	readonly uncalibrated: boolean
	readonly text: string
}

export interface SetupRecipe {
	readonly id: string
	/** The button's words. */
	readonly button: string
	/** The hint under the button in Settings. */
	readonly hint: string
	/** The title of the conversation it opens. */
	readonly conversationTitle: string
	readonly permissionMode: typeof SETUP_PERMISSION_MODE
	/** The line shown while the conversation works. */
	readonly workingLine: string
	/** Whether the button shows: nothing connected, nothing declined, no server found, not too small. */
	detect(snapshot: SetupSnapshot, answers?: SetupAnswers): boolean
	/** The curated model for this machine, with the facts the message states. */
	facts(input: {
		os: SetupOs
		wsl?: boolean
		machine: string
		recommendedId: string | undefined
	}): SetupFacts | undefined
	/** The prepared first message of the conversation. */
	message(facts: SetupFacts): string
	/** Is the job done, by the engine's own read. */
	verify(snapshot: SetupSnapshot, facts: Pick<SetupFacts, 'modelId'>): SetupVerdict
	/** The line after connecting and testing. */
	resultLine(label: string, test: SetupTestOutcome): { ok: boolean; text: string }
	/** The line when the conversation ended without the model appearing. */
	failureLine(reason: string): string
	/** The line when the model appeared but the person connected something else meanwhile. */
	foundLine(label: string): string
}

const MAX_REASON = 140

function shortReason(reason: string): string {
	const text = reason
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/[.\s]+$/, '')
	if (text.length === 0) return 'the conversation ended without installing the model'
	return text.length > MAX_REASON ? `${text.slice(0, MAX_REASON - 1)}…` : text
}

/** A machine fact as one plain line: control characters and line breaks become single spaces. */
export function oneLine(text: string): string {
	let out = ''
	for (const char of text) {
		const code = char.codePointAt(0) ?? 0
		const control =
			code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029
		out += control ? ' ' : char
	}
	return out.replace(/\s+/g, ' ').trim()
}

const SHARED_RULES =
	'Rules: ask me before every command that installs or changes something; show me the exact command first. ' +
	'Do not run a script piped from the internet; if the only route is a downloaded installer, download it to a folder, tell me where, show me what it is, and wait. ' +
	'Stay on 127.0.0.1. Do not change anything else.'

const OS_NAME: Record<SetupOs, string> = {
	windows: 'Windows',
	macos: 'macOS',
	linux: 'Linux',
}

/** Step 2 for each system, as data. */
const SERVER_STEP: Record<SetupOs, string> = {
	windows:
		'Install Ollama with winget: `winget install --id Ollama.Ollama -e`. ' +
		'If winget is missing, tell me, and open https://ollama.com/download/windows for me to run the installer myself. ' +
		'Then start it (`ollama serve` in a new window, or the tray app) and wait until `curl http://127.0.0.1:11434/api/tags` answers.',
	macos:
		'If Homebrew is installed (`brew --version`), run `brew install ollama` and `brew services start ollama`. ' +
		'If not, do not install Homebrew; instead open https://ollama.com/download/mac so I can use the official app, then wait until it answers on 127.0.0.1:11434. ' +
		'Apple silicon: say that speed here is expected, not measured.',
	linux:
		'Use the distribution package if one exists (`apt`, `dnf`, `pacman`, `zypper`: check with the package manager, show the package name and version). ' +
		"Otherwise use the vendor's documented route: download the install script from https://ollama.com/install.sh to a file, print it for me to read, and run it only after I say yes. " +
		'On WSL, install inside the Linux side. ' +
		'Start with `ollama serve` (or `systemctl --user`/`systemctl` if the package made a service) and wait until it answers.',
}

/** Step 2 for a model only llama.cpp serves. */
const LLAMACPP_STEP: Record<SetupOs, string> = {
	windows:
		"Make sure llama.cpp's `llama-server` is installed (`llama-server --version`). If it is not, install it with winget (`winget install --id ggml.LlamaCpp -e`) after showing me the command; if winget is missing, tell me and open https://github.com/ggml-org/llama.cpp/releases for me to download it myself.",
	macos:
		"Make sure llama.cpp's `llama-server` is installed (`llama-server --version`). If Homebrew is installed (`brew --version`), run `brew install llama.cpp`; if not, do not install Homebrew, tell me, and open https://github.com/ggml-org/llama.cpp/releases for me to download it myself.",
	linux:
		"Make sure llama.cpp's `llama-server` is installed (`llama-server --version`). Use the distribution package if one exists (show the package name and version); otherwise tell me and open https://github.com/ggml-org/llama.cpp/releases for me to download it myself. On WSL, install inside the Linux side.",
}

function pullStep(model: CuratedDecisionModel): string {
	if (model.ollamaTag) return `Run \`ollama pull ${model.ollamaTag}\` and tell me when it finishes.`
	const command = modelGetCommand(model, 'llamacpp') ?? `llama-server -hf ${model.gguf}`
	return `Download and start ${model.label} with \`${command}\` (it listens on 127.0.0.1:8080 only; add \`--host 127.0.0.1\`) and tell me when it is loaded.`
}

function checkStep(model: CuratedDecisionModel): string {
	if (model.ollamaTag)
		return `Check the server: \`curl http://127.0.0.1:11434/api/tags\` lists ${model.ollamaTag}, then send one short test request to it and tell me how long it took.`
	return 'Check the server: `curl http://127.0.0.1:8080/v1/models` answers, then send one short test request to it and tell me how long it took.'
}

/** The prepared message, shared rules first, the system's own second step. */
export function decisionLocalMessage(facts: SetupFacts): string {
	const model = findCuratedDecisionModel(facts.modelId)
	if (!model) throw new Error(`No curated model named ${facts.modelId}.`)
	const viaOllama = model.ollamaTag !== undefined
	const source = model.ollamaTag ?? model.gguf ?? model.id
	const os = facts.wsl && facts.os === 'linux' ? 'Linux (inside WSL)' : OS_NAME[facts.os]
	const machine = oneLine(facts.machine).replace(/[.\s]+$/, '')
	const plan = viaOllama
		? `install Ollama if no model server is running, download ${model.label} (${source}, ${model.sizeNote.replace(/^about /, '')}), start the server on this computer only, and check it works.`
		: `install llama.cpp's server if no model server is running, download ${model.label} (${source}, ${model.sizeNote.replace(/^about /, '')}), start the server on this computer only, and check it works.`
	const ports = SETUP_SERVER_PORTS.join(', ')
	return [
		"Set up a small local model for Namzu's decision helper on this computer.",
		`This computer: ${os}.${machine ? ` ${machine}.` : ''}`,
		`Plan: ${plan}`,
		SHARED_RULES,
		'Steps:',
		`1. Check whether a server already answers on 127.0.0.1 ports ${ports}. If one does, skip step 2.`,
		`2. ${(viaOllama ? SERVER_STEP : LLAMACPP_STEP)[facts.os]}`,
		`3. ${pullStep(model)}`,
		`4. ${checkStep(model)}`,
		`5. Tell me to press "Check it" in Settings > Models > Decision model, or say "done" here; do not edit Namzu's settings files yourself.`,
		'If a step fails, stop, say what failed in plain words, and leave things as they are.',
	].join('\n')
}

export const DECISION_LOCAL_RECIPE: SetupRecipe = {
	id: 'decision-local',
	button: 'Set it up for me',
	hint: 'Namzu opens a conversation and does the install with you, step by step.',
	conversationTitle: 'Set up the local decision model',
	permissionMode: SETUP_PERMISSION_MODE,
	workingLine: 'Setting up in a conversation…',
	detect(snapshot, answers = {}) {
		if (answers.declined) return false
		if (snapshot.switchedOff) return false
		if (snapshot.place !== 'off') return false
		const local = snapshot.local
		if (!local || local.noLocal) return false
		return local.servers.length === 0
	},
	facts({ os, wsl, machine, recommendedId }) {
		const model = recommendedId ? findCuratedDecisionModel(recommendedId) : undefined
		if (!model) return undefined
		return { os, ...(wsl ? { wsl } : {}), machine, modelId: model.id }
	},
	message: decisionLocalMessage,
	verify(snapshot, facts) {
		for (const model of snapshot.local?.models ?? []) {
			if (model.id !== facts.modelId) continue
			const server = model.installedOn
			if (server && model.installedName)
				return {
					done: true,
					modelId: model.id,
					label: model.label,
					url: server,
					name: model.installedName,
				}
		}
		return { done: false }
	},
	resultLine(label, test) {
		if (test.ok && !test.uncalibrated) {
			const ms = /(\d+)\s*ms/.exec(test.text)?.[1]
			return {
				ok: true,
				text: `Ready: ${label} on this computer${ms ? `, answers in about ${ms} ms` : ''}.`,
			}
		}
		if (test.ok)
			return {
				ok: true,
				text: `${label} is connected. It answers, but gives no probabilities, so only the click choice will use it.`,
			}
		return {
			ok: false,
			text: `Connected ${label}, but the test did not answer: ${shortReason(test.text.replace(/^Not connected:\s*/, ''))}. Try the test again in Settings.`,
		}
	},
	foundLine(label) {
		return `Found ${label} on this computer. Use it?`
	},
	failureLine(reason) {
		return `Setup did not finish: ${shortReason(reason)}. Nothing was changed in Namzu.`
	},
}

/** Every recipe, by id. The clicker model gets its own entry later. */
export const SETUP_RECIPES: readonly SetupRecipe[] = [DECISION_LOCAL_RECIPE]

export function findSetupRecipe(id: string): SetupRecipe | undefined {
	return SETUP_RECIPES.find((recipe) => recipe.id === id)
}
