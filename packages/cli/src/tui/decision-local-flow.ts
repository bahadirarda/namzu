import {
	CURATED_DECISION_MODELS,
	type CuratedDecisionModel,
	type MachineProfile,
	curatedForInstalledName,
	findCuratedDecisionModel,
	modelGetCommand,
	recommendLocalModels,
} from '@namzu/decision'
import type { FoundServer } from '../integrations/decision/local-setup.js'
import { LOCAL_SERVERS } from '../integrations/decision/local-setup.js'
import type { ChoicePickerOption } from './ChoicePicker.js'

/**
 * The "On this computer" half of the decision setup: what to show once the servers on this
 * computer and the machine itself are known. Pure: the terminal runs the discovery, shows these
 * lines and acts on the choice.
 */

export const DECISION_WHERE_TITLE = 'Where should the decision model run?'

export const DECISION_WHERE_VALUES = ['api', 'computer', 'off'] as const
export type DecisionWhereValue = (typeof DECISION_WHERE_VALUES)[number]

export const DECISION_WHERE_OPTIONS: readonly ChoicePickerOption[] = [
	{
		label: 'Through an API',
		description:
			'OpenRouter, Azure AI Foundry or your own server. It sees short excerpts of a turn.',
	},
	{
		label: 'On this computer',
		description:
			'A model that runs here, through Ollama, LM Studio, llama.cpp or vLLM. Nothing leaves it.',
	},
	{
		label: 'Off',
		description: 'No decision model. Namzu keeps its built-in rules.',
	},
]

export const DECISION_OFF_NOTICE =
	'The decision model is off. Namzu keeps its built-in rules and will not ask again.'

export const DECISION_LOCAL_TITLE = 'Which decision model on this computer?'

/** What a row of the "on this computer" list does when it is chosen. */
export type LocalCandidate =
	| {
			readonly kind: 'use'
			readonly server: FoundServer
			readonly model: string
			readonly entry?: CuratedDecisionModel
	  }
	| {
			readonly kind: 'pull'
			readonly server: FoundServer
			readonly entry: CuratedDecisionModel
			readonly tag: string
	  }
	| {
			readonly kind: 'command'
			readonly entry: CuratedDecisionModel
			readonly runtime: 'lmstudio' | 'llamacpp'
			readonly command: string
	  }
	| { readonly kind: 'api' }
	| { readonly kind: 'later' }

export interface LocalChoices {
	/** One short line over the list: what was found. */
	readonly notice: string
	/** What it means for this machine, said in the conversation before the list opens. */
	readonly explain: string
	readonly candidates: readonly LocalCandidate[]
	readonly values: readonly string[]
	readonly options: readonly ChoicePickerOption[]
	readonly defaultIndex: number
}

const MAX_OTHER_MODELS = 8

function serverLine(servers: readonly FoundServer[]): string {
	if (servers.length === 0) return 'No model server was found on this computer.'
	return `Found ${servers.map((s) => `${s.label} (${s.url.replace('http://', '')})`).join(', ')}.`
}

function lookedFor(): string {
	return `Looked for ${LOCAL_SERVERS.map((spec) => `${spec.label} (${spec.port})`).join(', ')}.`
}

function plainModelName(name: string): string {
	return name.replace(/:latest$/, '')
}

/** Embedding and speech models answer no questions of this kind. */
function isQuestionModel(name: string): boolean {
	return !/embed|whisper|rerank|tts/i.test(name)
}

/**
 * The list for "On this computer": models already installed (the recommended ones first), then
 * a download or a command for the recommended ones that are not installed, then the way back to
 * an API. With no card, the API comes first and the notice says why.
 */
export function buildLocalChoices(input: {
	readonly servers: readonly FoundServer[]
	readonly machine: MachineProfile
}): LocalChoices {
	const { servers, machine } = input
	const rec = recommendLocalModels(machine)
	const rank = (entry: CuratedDecisionModel | undefined): number => {
		if (!entry) return Number.MAX_SAFE_INTEGER
		const at = rec.ids.indexOf(entry.id)
		return at === -1 ? CURATED_DECISION_MODELS.length : at
	}

	const candidates: LocalCandidate[] = []
	const options: ChoicePickerOption[] = []
	const push = (candidate: LocalCandidate, option: ChoicePickerOption) => {
		candidates.push(candidate)
		options.push(option)
	}

	// 1. What is already installed: recommended first, then the rest of the curated list, then others.
	type Installed = { server: FoundServer; model: string; entry?: CuratedDecisionModel }
	const installed: Installed[] = []
	for (const server of servers) {
		for (const m of server.models) {
			if (!isQuestionModel(m.name)) continue
			const entry = curatedForInstalledName(m.name)
			installed.push({ server, model: m.name, ...(entry ? { entry } : {}) })
		}
	}
	// A model whose measured route is another server (Clef Flash on llama.cpp) goes last when it
	// sits on Ollama, with the reason said.
	const wrongServer = (i: Installed) =>
		i.server.runtime === 'ollama' && i.entry !== undefined && i.entry.ollamaTag === undefined
	const curatedInstalled = installed
		.filter((i) => i.entry)
		.sort(
			(a, b) =>
				rank(a.entry) + (wrongServer(a) ? 100 : 0) - (rank(b.entry) + (wrongServer(b) ? 100 : 0)),
		)
	const otherInstalled = installed.filter((i) => !i.entry).slice(0, MAX_OTHER_MODELS)
	const recommendedInstalled = curatedInstalled.filter(
		(i) => rec.ids.includes(i.entry?.id ?? '') && !wrongServer(i),
	)

	const apiOption: ChoicePickerOption = {
		label: 'Through an API instead',
		description: rec.apiAdvised
			? 'Works best for the yes/no points on a computer like this one.'
			: 'OpenRouter, Azure AI Foundry or your own server.',
	}
	if (rec.apiAdvised) push({ kind: 'api' }, { ...apiOption, recommended: true })

	let first = true
	for (const item of curatedInstalled) {
		const entry = item.entry as CuratedDecisionModel
		const isRec = rec.ids.includes(entry.id) && !wrongServer(item)
		push(
			{ kind: 'use', server: item.server, model: item.model, entry },
			{
				label: `${entry.label} · installed`,
				description: wrongServer(item)
					? `${entry.caveat ?? 'Measured on another server.'} ${plainModelName(item.model)} · ${entry.licence}`
					: `${entry.summary} ${item.server.label} · ${plainModelName(item.model)} · ${entry.licence}`,
				...(isRec && first && !rec.apiAdvised ? { recommended: true } : {}),
			},
		)
		if (isRec) first = false
	}
	for (const item of otherInstalled) {
		push(
			{ kind: 'use', server: item.server, model: item.model },
			{
				label: `${plainModelName(item.model)} · installed`,
				description: `Your own model on ${item.server.label}. Namzu has not measured it; the connection test checks that it answers.`,
			},
		)
	}

	// 2. Recommended models that are not installed: a download (Ollama) or the command to get one.
	if (recommendedInstalled.length === 0) {
		const ollama = servers.find((s) => s.runtime === 'ollama')
		for (const id of rec.ids) {
			const entry = findCuratedDecisionModel(id)
			if (!entry) continue
			if (ollama && entry.ollamaTag) {
				push(
					{ kind: 'pull', server: ollama, entry, tag: entry.ollamaTag },
					{
						label: `Download ${entry.label}`,
						description: `${entry.summary} ${entry.sizeNote} · ${entry.licence}. Asks before it downloads.${entry.caveat ? ` ${entry.caveat}` : ''}`,
						...(!rec.apiAdvised && !options.some((o) => o.recommended)
							? { recommended: true }
							: {}),
					},
				)
				continue
			}
			for (const server of servers) {
				if (server.runtime !== 'lmstudio' && server.runtime !== 'llamacpp') continue
				const command = modelGetCommand(entry, server.runtime)
				if (!command) continue
				push(
					{ kind: 'command', entry, runtime: server.runtime, command },
					{
						label: `Get ${entry.label} for ${server.label}`,
						description: `${entry.summary} ${entry.sizeNote} · ${entry.licence}. Shows the command to run.`,
					},
				)
				break
			}
		}
	}

	if (!rec.apiAdvised) push({ kind: 'api' }, apiOption)
	push({ kind: 'later' }, { label: 'Not now', description: 'Ask again later, at most once a day.' })

	const recommendedAt = options.findIndex((o) => o.recommended)
	const lines = [rec.headline]
	if (servers.length === 0) {
		lines.unshift(lookedFor())
		lines.push(
			'To run a model here, install Ollama (ollama.com) and start it; Namzu finds it the next time it asks. Or connect a model through an API.',
		)
	} else if (candidates.every((c) => c.kind === 'api' || c.kind === 'later')) {
		if (!rec.noLocal) lines.push('No model is installed on those servers.')
	}
	return {
		notice: serverLine(servers),
		explain: lines.join(' '),
		candidates,
		values: candidates.map((_, i) => String(i)),
		options,
		defaultIndex: recommendedAt === -1 ? 0 : recommendedAt,
	}
}

export const DECISION_PULL_VALUES = ['yes', 'no'] as const

/** The question asked before a download: what, how big, which licence, where it goes. */
export function pullConfirm(candidate: Extract<LocalCandidate, { kind: 'pull' }>): {
	readonly title: string
	readonly notice: string
	readonly options: readonly ChoicePickerOption[]
} {
	const { entry, tag } = candidate
	return {
		title: `Download ${tag}?`,
		notice: `${entry.label}, ${entry.sizeNote}, ${entry.licence}. Ollama fetches it into its own model folder; Namzu keeps no copy.`,
		options: [
			{ label: 'Yes', description: `Download ${tag} now and connect it.` },
			{ label: 'No', description: 'Go back to the list.' },
		],
	}
}

/** The line shown while a download runs, at most one per fifth of it. */
export function pullProgressLine(tag: string, percent: number, totalLabel?: string): string {
	return `Downloading ${tag}: ${percent}%${totalLabel ? ` of ${totalLabel}` : ''}`
}

/** What to say for a model Namzu cannot download itself. */
export function commandNotice(candidate: Extract<LocalCandidate, { kind: 'command' }>): string {
	const where = candidate.runtime === 'lmstudio' ? 'LM Studio' : 'llama.cpp'
	return `To get ${candidate.entry.label} for ${where}, run:\n  ${candidate.command}\nThen choose "On this computer" again.`
}
