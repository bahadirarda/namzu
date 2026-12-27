/**
 * What the Settings section "Decision model" reads and writes. The engine answers over its own
 * methods (`namzu/decision/*`); every reader accepts only the shape it expects and drops the rest,
 * so an answer from another version never reaches the screen as it came.
 */

const record = (value: unknown): Record<string, unknown> | undefined =>
	value && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined

const short = (value: unknown, max: number): string | undefined =>
	typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined

/** A model name from a server on a local port: no control characters, not longer than `max`. */
const modelName = (value: unknown, max: number): string | undefined => {
	const text = short(value, max)
	if (text === undefined) return undefined
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i)
		if (code < 32 || (code >= 127 && code <= 159)) return undefined
	}
	return text
}

export const DECISION_POINTS = ['notify', 'memory', 'skill', 'pick', 'goal'] as const
export type DecisionPoint = (typeof DECISION_POINTS)[number]
export type DecisionPointMode = 'off' | 'shadow' | 'on'
export type DecisionPlace = 'off' | 'api' | 'local' | 'subscription'
export type DecisionApiKind = 'azure' | 'http' | 'openrouter' | 'openai'
/** The subscriptions a decision model can run through. */
export type DecisionSubscriptionRoute = 'codex'

/** A subscription signed in now, as the engine lists it. */
export interface DecisionSubscriptionView {
	route: DecisionSubscriptionRoute
	/** In plain words, such as the plan name. */
	label: string
	/** What is sent to it, in one sentence. */
	privacy: string
}

export interface DecisionConnectionView {
	kind: DecisionApiKind | 'local' | 'subscription'
	/** Where it runs and which model, in plain words. */
	label: string
	/** A subscription whose quick decisions are paused for the conversation asked about, in one line. */
	paused?: string
	address?: string
	model?: string
	hasKey: boolean
}

export interface DecisionLocalServerView {
	runtime: string
	label: string
	url: string
	models: { name: string; sizeBytes?: number; curatedId?: string }[]
}

export interface DecisionLocalModelView {
	id: string
	label: string
	summary: string
	sizeNote: string
	licence: string
	recommended: boolean
	installedOn?: string
	installedName?: string
	downloadOn?: string
	command?: string
	caveat?: string
}

/** A screen operator has to understand both pictures and function calls. */
export interface ComputerLocalModelView {
	id: string
	label: string
	provider: 'ollama'
	model: string
	installed: boolean
	sizeBytes?: number
	sizeNote?: string
	downloadOn?: string
}

export interface DecisionLocalView {
	gpuGb?: number
	/** What was found about this computer, in one plain line; empty when nothing could be read. */
	machine?: string
	headline: string
	apiAdvised: boolean
	/** True when nothing should be downloaded here (not enough memory or disk). */
	noLocal?: boolean
	servers: DecisionLocalServerView[]
	models: DecisionLocalModelView[]
	computerModels?: ComputerLocalModelView[]
}

export interface DecisionModelView {
	place: DecisionPlace
	connection?: DecisionConnectionView
	points: Record<DecisionPoint, DecisionPointMode>
	/** The kill switch (`NAMZU_NO_DECISION`) is set for this engine. */
	switchedOff: boolean
	/**
	 * The subscriptions signed in now that can answer decisions. Present only when the engine itself
	 * declares that capability; an older engine sends none, and the app then offers no such choice.
	 */
	subscriptions?: DecisionSubscriptionView[]
	/** Present only when the engine itself declares that a model can run on this computer. */
	local?: DecisionLocalView
	/**
	 * The setup the engine offers to hand to a conversation ("Set it up for me"), by recipe id. Present
	 * only when the button shows: nothing connected, no server found, the computer big enough, and the
	 * person has not said Off.
	 */
	setupRecipe?: string
}

/** What a change asks: the place, with the fields that place needs, or one point's switch. */
export type DecisionModelChange =
	| { place: 'off' }
	| { place: 'local'; url: string; model: string }
	| { place: 'subscription'; route: DecisionSubscriptionRoute }
	| {
			place: 'api'
			kind: DecisionApiKind
			endpoint?: string
			deployment?: string
			url?: string
			model?: string
			/** A key is saved to the private credential store and never read back. */
			key?: string
			keyEnv?: string
	  }
	| { point: DecisionPoint; mode: 'on' | 'off' }

export interface DecisionModelTestResult {
	ok: boolean
	/** The server answered but returns no probabilities. */
	uncalibrated: boolean
	text: string
}

export interface DecisionModelGetResult {
	ok: boolean
	/** The person (or the app, leaving the page) stopped it. */
	cancelled?: boolean
	name?: string
	text: string
}

const MODES: readonly DecisionPointMode[] = ['off', 'shadow', 'on']

function readComputerModels(items: unknown[]): ComputerLocalModelView[] {
	const models: ComputerLocalModelView[] = []
	for (const item of items.slice(0, 203)) {
		const row = record(item)
		const id = modelName(row?.id, 220)
		const label = modelName(row?.label, 200)
		const model = modelName(row?.model, 200)
		if (
			!row ||
			row.provider !== 'ollama' ||
			!id?.startsWith('computer-') ||
			!label ||
			!model ||
			!/^[\w][\w./:-]*$/u.test(model) ||
			/(?:^|[-:])cloud$/iu.test(model) ||
			typeof row.installed !== 'boolean'
		)
			continue
		const sizeNote = modelName(row.sizeNote, 60)
		models.push({
			id,
			label,
			model,
			provider: 'ollama',
			installed: row.installed,
			...(typeof row.sizeBytes === 'number' &&
			Number.isSafeInteger(row.sizeBytes) &&
			row.sizeBytes > 0
				? { sizeBytes: row.sizeBytes }
				: {}),
			...(sizeNote ? { sizeNote } : {}),
			...(!row.installed && row.downloadOn === 'http://127.0.0.1:11434'
				? { downloadOn: row.downloadOn }
				: {}),
		})
	}
	return models
}

function readLocal(value: unknown): DecisionLocalView | undefined {
	const row = record(value)
	if (!row) return undefined
	const servers: DecisionLocalServerView[] = []
	for (const item of Array.isArray(row.servers) ? row.servers.slice(0, 8) : []) {
		const server = record(item)
		const runtime = short(server?.runtime, 40)
		const label = short(server?.label, 80)
		const url = short(server?.url, 200)
		if (!server || !runtime || !label || !url) continue
		const models: DecisionLocalServerView['models'] = []
		for (const entry of Array.isArray(server.models) ? server.models.slice(0, 200) : []) {
			const model = record(entry)
			const name = modelName(model?.name, 200)
			if (!model || !name) continue
			models.push({
				name,
				...(typeof model.sizeBytes === 'number' && model.sizeBytes >= 0
					? { sizeBytes: model.sizeBytes }
					: {}),
				...(short(model.curatedId, 80) ? { curatedId: short(model.curatedId, 80) as string } : {}),
			})
		}
		servers.push({ runtime, label, url, models })
	}
	const models: DecisionLocalModelView[] = []
	for (const item of Array.isArray(row.models) ? row.models.slice(0, 20) : []) {
		const model = record(item)
		const id = short(model?.id, 80)
		const label = short(model?.label, 120)
		if (!model || !id || !label) continue
		models.push({
			id,
			label,
			summary: short(model.summary, 300) ?? '',
			sizeNote: short(model.sizeNote, 60) ?? '',
			licence: short(model.licence, 60) ?? '',
			recommended: model.recommended === true,
			...(short(model.installedOn, 200)
				? { installedOn: short(model.installedOn, 200) as string }
				: {}),
			...(modelName(model.installedName, 200)
				? { installedName: modelName(model.installedName, 200) as string }
				: {}),
			...(short(model.downloadOn, 200)
				? { downloadOn: short(model.downloadOn, 200) as string }
				: {}),
			...(short(model.command, 400) ? { command: short(model.command, 400) as string } : {}),
			...(short(model.caveat, 300) ? { caveat: short(model.caveat, 300) as string } : {}),
		})
	}
	return {
		...(typeof row.gpuGb === 'number' && row.gpuGb > 0 ? { gpuGb: row.gpuGb } : {}),
		machine: short(row.machine, 400) ?? '',
		headline: short(row.headline, 400) ?? '',
		apiAdvised: row.apiAdvised === true,
		noLocal: row.noLocal === true,
		servers,
		models,
		...(Array.isArray(row.computerModels)
			? { computerModels: readComputerModels(row.computerModels) }
			: {}),
	}
}

/** The engine's answer, or null when it is not the shape asked for. */
export function readDecisionModel(value: unknown): DecisionModelView | null {
	const row = record(value)
	if (!row) return null
	const place = (['off', 'api', 'local', 'subscription'] as const).find(
		(item) => item === row.place,
	)
	const pointsRow = record(row.points)
	if (!place || !pointsRow) return null
	const points = {} as Record<DecisionPoint, DecisionPointMode>
	for (const point of DECISION_POINTS) {
		const mode = MODES.find((item) => item === pointsRow[point])
		points[point] = mode ?? 'off'
	}
	const connection = record(row.connection)
	const kind = (['azure', 'http', 'openrouter', 'openai', 'local', 'subscription'] as const).find(
		(item) => item === connection?.kind,
	)
	const label = short(connection?.label, 300)
	const view: DecisionModelView = {
		place,
		points,
		switchedOff: row.switchedOff === true,
	}
	if (connection && kind && label)
		view.connection = {
			kind,
			label,
			...(short(connection.address, 400)
				? { address: short(connection.address, 400) as string }
				: {}),
			...(short(connection.model, 200) ? { model: short(connection.model, 200) as string } : {}),
			hasKey: connection.hasKey === true,
			...(kind === 'subscription' && short(connection.paused, 300)
				? { paused: short(connection.paused, 300) as string }
				: {}),
		}
	if (Array.isArray(row.subscriptions)) {
		const found: DecisionSubscriptionView[] = []
		for (const item of row.subscriptions.slice(0, 4)) {
			const entry = record(item)
			const route = entry?.route === 'codex' ? ('codex' as const) : undefined
			const entryLabel = short(entry?.label, 80)
			if (!route || !entryLabel || found.some((one) => one.route === route)) continue
			found.push({ route, label: entryLabel, privacy: short(entry?.privacy, 300) ?? '' })
		}
		view.subscriptions = found
	}
	const local = readLocal(row.local)
	if (local) view.local = local
	const setupRecipe = short(row.setupRecipe, 60)
	if (setupRecipe && /^[a-z][a-z0-9-]*$/.test(setupRecipe)) view.setupRecipe = setupRecipe
	return view
}

export function readDecisionTest(value: unknown): DecisionModelTestResult {
	const row = record(value)
	return {
		ok: row?.ok === true,
		uncalibrated: row?.uncalibrated === true,
		text: short(row?.text, 400) ?? 'The test gave no answer.',
	}
}

export function readDecisionGet(value: unknown): DecisionModelGetResult {
	const row = record(value)
	const name = short(row?.name, 200)
	return {
		ok: row?.ok === true,
		...(row?.cancelled === true ? { cancelled: true } : {}),
		...(name ? { name } : {}),
		text: short(row?.text, 400) ?? 'The download gave no answer.',
	}
}

/** Whether the offer at the first computer-use step is due now. */
export interface DecisionOfferView {
	due: boolean
}

export function readDecisionOffer(value: unknown): DecisionOfferView {
	return { due: record(value)?.due === true }
}

export type DecisionOfferAnswer = 'later' | 'never'

/** The conversation "Set it up for me" opens: its title, the prepared first message, and its mode. */
export interface DecisionSetupStart {
	/** Issued by engines that track setup jobs. */
	job?: string
	recipe: string
	title: string
	message: string
	/** Always `prompt`: every install command shows its approval, whatever the person's default is. */
	permissionMode: 'prompt'
	workingLine: string
	model: { id: string; label: string }
	/** How long the app watches the job; the engine's numbers, so the hosts cannot drift. */
	idleGraceMs: number
	maxWatchMs: number
}

export function readDecisionSetupStart(value: unknown): DecisionSetupStart | null {
	const row = record(value)
	const model = record(row?.model)
	const job = short(row?.job, 80)
	const recipe = short(row?.recipe, 60)
	const title = short(row?.title, 120)
	const message = short(row?.message, 8000)
	const modelId = short(model?.id, 80)
	const modelLabel = short(model?.label, 120)
	if (!row || !recipe || !title || !message || !modelId || !modelLabel) return null
	// The mode is not read from the engine: this conversation is never anything but ask-first.
	if (row.permissionMode !== 'prompt') return null
	const idleGraceMs = row.idleGraceMs
	const maxWatchMs = row.maxWatchMs
	if (
		typeof idleGraceMs !== 'number' ||
		typeof maxWatchMs !== 'number' ||
		!Number.isFinite(idleGraceMs) ||
		!Number.isFinite(maxWatchMs) ||
		idleGraceMs <= 0 ||
		maxWatchMs <= 0
	)
		return null
	return {
		...(job ? { job } : {}),
		recipe,
		title,
		message,
		permissionMode: 'prompt',
		workingLine: short(row.workingLine, 120) ?? 'Setting up in a conversation…',
		model: { id: modelId, label: modelLabel },
		idleGraceMs,
		maxWatchMs,
	}
}

/** One look at the engine for that job. */
export interface DecisionSetupCheck {
	state: 'waiting' | 'connected' | 'found' | 'ready' | 'uncalibrated' | 'failed'
	ok: boolean
	text: string
}

export function readDecisionSetupCheck(value: unknown): DecisionSetupCheck {
	const row = record(value)
	const state = (
		['waiting', 'connected', 'found', 'ready', 'uncalibrated', 'failed'] as const
	).find((item) => item === row?.state)
	if (!state) return { state: 'waiting', ok: false, text: '' }
	return { state, ok: row?.ok === true, text: short(row?.text, 600) ?? '' }
}

/** The notification the engine sends while a model downloads. */
export const DECISION_PROGRESS_NOTIFICATION = 'namzu/decision/progress'

/**
 * How long the app waits on the engine. A model on this computer takes up to a minute to load
 * (the engine's own limit), so the wait for that step is longer than it, and the test that follows
 * keeps the same room in case the model was unloaded in between.
 */
export const DECISION_WARM_LIMIT_MS = 60_000
export const DECISION_WARM_WAIT_MS = 90_000
export const DECISION_TEST_WAIT_MS = 90_000

export interface DecisionProgressView {
	id: string
	percent: number
	completedBytes: number
	totalBytes: number
}

export function readDecisionProgress(value: unknown): DecisionProgressView | null {
	const row = record(value)
	const id = short(row?.id, 80)
	const num = (v: unknown) =>
		typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined
	const percent = num(row?.percent)
	const completedBytes = num(row?.completedBytes)
	const totalBytes = num(row?.totalBytes)
	if (!id || percent === undefined || completedBytes === undefined || totalBytes === undefined)
		return null
	return { id, percent: Math.min(100, Math.floor(percent)), completedBytes, totalBytes }
}
