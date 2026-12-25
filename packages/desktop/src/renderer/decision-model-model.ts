import type {
	DecisionApiKind,
	DecisionLocalModelView,
	DecisionLocalServerView,
	DecisionModelView,
	DecisionPlace,
	DecisionPoint,
	DecisionPointMode,
} from '../shared/decision-model-protocol.js'

/** The words and rules of the Decision model section, apart from the components so they are tested as data. */

export const DECISION_PLACE_LABELS: Record<DecisionPlace, string> = {
	subscription: 'Through your subscription',
	api: 'Through an API',
	local: 'On this computer',
	off: 'Off',
}

/**
 * The places to offer. "Through your subscription" only when the engine declared the capability and
 * has a signed-in subscription to list; "On this computer" only when it declared it can run a model here.
 */
export function availablePlaces(view: DecisionModelView): DecisionPlace[] {
	const places: DecisionPlace[] = []
	if (view.subscriptions && view.subscriptions.length > 0) places.push('subscription')
	places.push('api')
	if (view.local) places.push('local')
	places.push('off')
	return places
}

export const DECISION_POINT_ROWS: readonly { id: DecisionPoint; label: string; help: string }[] = [
	{
		id: 'notify',
		label: 'Tell me when a reply needs me',
		help: 'Sends a notification only when a finished reply is waiting on you.',
	},
	{
		id: 'memory',
		label: 'Remember what matters',
		help: 'Decides which things from a conversation are worth keeping in memory.',
	},
	{
		id: 'skill',
		label: 'Offer to save a skill',
		help: 'Suggests saving a repeated way of working as a skill, and stays quiet when it is not one.',
	},
	{
		id: 'pick',
		label: 'Choose the control to click',
		help: 'Picks the right button in a window when Namzu uses your computer. Sends only the names of the controls.',
	},
	{
		id: 'goal',
		label: 'Check that a goal is really met',
		help: 'Reads a goal’s final report and says whether the goal is done.',
	},
]

/** Under a switch that is half on: the memory point first only takes notes. */
export function pointNote(mode: DecisionPointMode): string | undefined {
	return mode === 'shadow'
		? 'Only taking notes for now: it writes what it would do to the decision log and changes nothing.'
		: undefined
}

/** The wire id of the keyed typed service. */
const KEYED_KIND = 'openai' as const

export const API_KIND_LABELS: Record<DecisionApiKind, string> = {
	openrouter: 'OpenRouter',
	[KEYED_KIND]: 'OpenAI (your API key)',
	azure: 'Azure AI Foundry',
	http: 'Another service, by address',
}

export interface ApiDraft {
	kind: DecisionApiKind
	model: string
	endpoint: string
	deployment: string
	url: string
	key: string
	keyEnv: string
}

export const EMPTY_API_DRAFT: ApiDraft = {
	kind: 'openrouter',
	model: '',
	endpoint: '',
	deployment: '',
	url: '',
	key: '',
	keyEnv: '',
}

/** What is still missing before the connection can be saved, in a plain phrase; undefined when complete. */
export function apiDraftProblem(draft: ApiDraft): string | undefined {
	if (draft.kind === 'azure') {
		if (!draft.endpoint.trim()) return 'Enter the resource address.'
		if (!/^https:\/\//i.test(draft.endpoint.trim())) return 'The address starts with https://.'
		if (!draft.deployment.trim()) return 'Enter the deployment name.'
		return undefined
	}
	if (draft.kind === 'http') {
		if (!draft.url.trim()) return 'Enter the service address.'
		if (!/^https?:\/\//i.test(draft.url.trim())) return 'The address starts with https://.'
		return undefined
	}
	// The typed service has its own default model and reuses a key Namzu already holds, so both may stay empty.
	if (draft.kind === 'openai') return undefined
	if (!draft.model.trim()) return 'Enter the model name.'
	return undefined
}

/** The change the draft stands for. Blank optional fields are left out. */
export function apiDraftChange(draft: ApiDraft) {
	const part = (key: string, value: string) => (value.trim() ? { [key]: value.trim() } : {})
	return {
		place: 'api' as const,
		kind: draft.kind,
		...(draft.kind === 'azure'
			? { ...part('endpoint', draft.endpoint), ...part('deployment', draft.deployment) }
			: {}),
		...(draft.kind === 'http' ? part('url', draft.url) : {}),
		...(draft.kind !== 'azure' ? part('model', draft.model) : {}),
		// The key is sent as typed: trimming a secret would change it.
		...(draft.key ? { key: draft.key } : {}),
		...(draft.kind === 'openrouter' ? part('keyEnv', draft.keyEnv) : {}),
	}
}

/** One line about this computer above the list of models. */
export function machineLine(view: NonNullable<DecisionModelView['local']>): string {
	const servers =
		view.servers.length === 0
			? 'No model server was found on this computer.'
			: `Found ${view.servers.map((server) => server.label).join(', ')}.`
	return `${view.headline} ${servers}`.trim()
}

export type LocalModelAction =
	| { kind: 'use'; url: string; name: string }
	| { kind: 'get'; url: string }
	| { kind: 'command'; command: string }
	| { kind: 'none' }

/** What the button of a listed model does. */
export function localModelAction(model: DecisionLocalModelView): LocalModelAction {
	if (model.installedOn && model.installedName)
		return { kind: 'use', url: model.installedOn, name: model.installedName }
	if (model.downloadOn) return { kind: 'get', url: model.downloadOn }
	if (model.command) return { kind: 'command', command: model.command }
	return { kind: 'none' }
}

/** Whether a listed model is the one in use right now. */
export function modelInUse(view: DecisionModelView, model: DecisionLocalModelView): boolean {
	return (
		view.place === 'local' &&
		model.installedName !== undefined &&
		view.connection?.model === model.installedName
	)
}

/** The words before a download: the size, said once, and where it goes. */
export function getConfirmation(model: DecisionLocalModelView): string {
	return `Download ${model.label}? It is ${model.sizeNote}, and it is stored by Ollama on this computer.`
}

/** Models a found server holds that are not on the curated list: still choosable, without a mark. */
export function otherInstalledModels(
	view: NonNullable<DecisionModelView['local']>,
): { server: DecisionLocalServerView; name: string }[] {
	const out: { server: DecisionLocalServerView; name: string }[] = []
	for (const server of view.servers)
		for (const model of server.models) if (!model.curatedId) out.push({ server, name: model.name })
	return out
}

export function sizeOf(bytes: number | undefined): string | undefined {
	if (bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) return undefined
	return bytes >= 1e9
		? `${(bytes / 1e9).toFixed(1)} GB`
		: `${Math.max(1, Math.round(bytes / 1e6))} MB`
}

/** The line under the place choice: where questions go for the place that is selected, in plain words. */
export function privacyLine(place: DecisionPlace, subscriptionPrivacy?: string): string {
	if (place === 'subscription')
		return (
			subscriptionPrivacy ||
			'Short excerpts of your conversations are sent to your subscription to answer quick questions about them.'
		)
	if (place === 'off')
		return 'Nothing is sent anywhere. Namzu decides these things by its own rules.'
	if (place === 'local') return 'Nothing leaves this computer.'
	return 'Short excerpts of a conversation are sent to the service you connect. Nothing is sent until you connect one.'
}

/** The line shown when the keyed-service option is chosen: the excerpts leave this computer. */
export const TYPED_SERVICE_PRIVACY_LINE =
	'Short excerpts of a turn are sent to OpenAI, using your API key.'

/** The line under a model that is downloading: how far, when the engine has said. */
export function downloadLine(
	label: string,
	progress?: { percent: number; completedBytes: number; totalBytes: number },
): string {
	if (!progress) return `Downloading ${label}. This can take a few minutes.`
	const total = sizeOf(progress.totalBytes)
	const done = sizeOf(progress.completedBytes)
	return `Downloading ${label}: ${progress.percent}%${total && done ? ` (${done} of ${total})` : ''}.`
}
