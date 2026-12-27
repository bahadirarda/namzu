import {
	DECISION_LOCAL_RECIPE,
	SETUP_IDLE_GRACE_MS,
	SETUP_MAX_WATCH_MS,
	type SETUP_PERMISSION_MODE,
	type SetupOs,
	type SetupRecipe,
	type SetupSnapshot,
	type SetupTestOutcome,
	isLocalAddress,
} from '@namzu/decision'
import { isWslEnv, readTextOrUndefined } from '../clipboard/wsl.js'
import {
	type ConnectionOptions,
	type SavedConnection,
	readConnection,
	readOffer,
} from './connection.js'

/**
 * "Set it up for me": the engine's side of handing a job to a conversation. The recipe (in
 * `@namzu/decision`) owns the words and rules; this file reads this computer for it, builds the
 * prepared first message, and later checks, from the engine's own read and never from the agent's
 * reply, whether the job is done. The terminal and the Desktop host both call it.
 */

/** The part of the host's read this file looks at: the snapshot a recipe reads, plus the machine line. */
export interface SetupReadView extends SetupSnapshot {
	/** What is saved now: the model's name, when one is. Lets a check tell "this model" from another. */
	readonly connection?: { readonly model?: string }
	readonly local?: {
		readonly noLocal?: boolean
		readonly machine?: string
		readonly servers: readonly { readonly url: string }[]
		readonly models: readonly {
			readonly id: string
			readonly label: string
			readonly installedOn?: string
			readonly installedName?: string
			readonly recommended?: boolean
		}[]
	}
}

export interface SetupSystem {
	readonly platform?: NodeJS.Platform
	readonly env?: NodeJS.ProcessEnv
	/** Whether this process runs inside WSL; absent reads the system. */
	readonly wsl?: boolean
}

/** Where the saved connection points, in the words a recipe reads: nothing, an API, or this computer. */
export function setupPlaceOf(connection: SavedConnection | undefined): SetupSnapshot['place'] {
	if (!connection) return 'off'
	if (
		connection.provider === 'azure' ||
		connection.provider === 'subscription' ||
		connection.provider === 'openai'
	)
		return 'api'
	return isLocalAddress(connection.url) ? 'local' : 'api'
}

/** The saved connection as a read view's first two fields, so a guard sees what is really saved. */
export function setupConnectionView(
	opts: ConnectionOptions = {},
): Pick<SetupReadView, 'place' | 'connection'> {
	const saved = readConnection(opts)
	const model = saved?.provider === 'azure' ? saved.deployment : saved ? saved.model : undefined
	return {
		place: setupPlaceOf(saved),
		...(saved ? { connection: model ? { model } : {} } : {}),
	}
}

/** What the engine says about this computer, in the shape a setup recipe reads, with the real saved place. */
export function setupReadView(
	opts: ConnectionOptions,
	local: SetupReadView['local'],
): SetupReadView {
	return {
		...setupConnectionView(opts),
		switchedOff: (opts.env ?? process.env).NAMZU_NO_DECISION === '1',
		...(local ? { local } : {}),
	}
}

export function setupOs(platform: NodeJS.Platform): SetupOs {
	return platform === 'win32' ? 'windows' : platform === 'darwin' ? 'macos' : 'linux'
}

/**
 * Whether the person has said no to a model on this computer: the decision model set to Off (which
 * records "never"). A "never" given to the computer-use card alone is not this: Settings can bring
 * the offer back.
 */
export function declinedLocalModel(opts: ConnectionOptions = {}): boolean {
	return readOffer(opts)?.answer === 'never'
}

/** The recipe whose button shows for this read, or undefined. Settings and both offers use this. */
export function setupRecipeFor(
	view: SetupSnapshot,
	answers: { declined?: boolean } = {},
): SetupRecipe | undefined {
	return DECISION_LOCAL_RECIPE.detect(view, answers) ? DECISION_LOCAL_RECIPE : undefined
}

/** Why the button does not show for this read, in plain words; undefined when it does. */
export function setupRefusal(
	view: SetupReadView,
	answers: { declined?: boolean } = {},
): string | undefined {
	if (setupRecipeFor(view, answers)) return undefined
	if (answers.declined) return 'You turned the local decision model off.'
	if (view.switchedOff) return 'The decision model is switched off for this engine.'
	if (view.place !== 'off') return 'A decision model is already connected.'
	if (view.local?.noLocal) return 'This computer is too small to run a decision model.'
	if ((view.local?.servers.length ?? 0) > 0)
		return 'A model server is already running on this computer.'
	return 'This engine cannot say what this computer can run.'
}

export interface SetupStart {
	readonly recipe: string
	readonly title: string
	readonly message: string
	/** Always ask-first: whatever the person's default is, and with no allowlist rule added. */
	readonly permissionMode: typeof SETUP_PERMISSION_MODE
	readonly workingLine: string
	readonly model: { readonly id: string; readonly label: string }
	/** How long a watcher waits, from the one definition in @namzu/decision, so no host keeps its own copy. */
	readonly idleGraceMs: number
	readonly maxWatchMs: number
}

/** The conversation to open: its title, the prepared message and the mode it runs in. */
export function buildSetupStart(
	recipe: SetupRecipe,
	view: SetupReadView,
	system: SetupSystem = {},
): SetupStart | undefined {
	const platform = system.platform ?? process.platform
	const wsl =
		system.wsl ??
		isWslEnv({ platform, env: system.env ?? process.env, readText: readTextOrUndefined })
	const recommended = view.local?.models.find((model) => model.recommended)
	const facts = recipe.facts({
		os: setupOs(platform),
		wsl,
		machine: view.local?.machine ?? '',
		recommendedId: recommended?.id,
	})
	if (!facts || !recommended) return undefined
	return {
		recipe: recipe.id,
		title: recipe.conversationTitle,
		message: recipe.message(facts),
		permissionMode: recipe.permissionMode,
		workingLine: recipe.workingLine,
		model: { id: recommended.id, label: recommended.label },
		idleGraceMs: SETUP_IDLE_GRACE_MS,
		maxWatchMs: SETUP_MAX_WATCH_MS,
	}
}

export type SetupCheck =
	| { readonly state: 'waiting' }
	| { readonly state: 'connected'; readonly ok: true; readonly text: string }
	/** The model is there, but the person connected something else meanwhile: they decide. */
	| { readonly state: 'found'; readonly ok: true; readonly text: string }
	| {
			readonly state: 'ready' | 'uncalibrated' | 'failed'
			readonly ok: boolean
			readonly text: string
	  }

export interface SetupCheckDeps {
	/** Only a live setup started by the person may save or test, even with Use it. */
	readonly started?: boolean
	/** The engine's own read of this computer. */
	readonly read: () => Promise<SetupReadView>
	/** Saves the connection (place: local). */
	readonly connect: (url: string, model: string) => void | Promise<void>
	/** Loads the model, then asks it one cheap question. */
	readonly test: () => Promise<SetupTestOutcome>
	/** The person cancelled this job: a look already running saves nothing. */
	readonly cancelled?: () => boolean
}

export interface SetupCheckOptions {
	/** The person pressed "Use it" on a found model: connect it even though something else is saved. */
	readonly use?: boolean
}

/**
 * One look at the engine. While the recommended model is on no local server this answers waiting
 * (or, when the conversation ended without it, the failure line). A check outside a started job
 * only reports what it found, even with `use`. When it has appeared during a job and nothing
 * else was connected since the job started, connects it (place local), tests it, and answers the one
 * result line. When something else was connected meanwhile it connects nothing: it answers `found`,
 * and only a later look with `use` (the person's click) connects it. The agent's last message is
 * never read.
 */
export async function checkSetup(
	recipe: SetupRecipe,
	modelId: string,
	deps: SetupCheckDeps,
	giveUp?: string,
	options: SetupCheckOptions = {},
): Promise<SetupCheck> {
	const view = await deps.read()
	const taken = view.place !== 'off' && view.place !== undefined
	const verdict = recipe.verify(view, { modelId })
	if (!verdict.done) {
		if (giveUp !== undefined)
			return { state: 'failed', ok: false, text: recipe.failureLine(giveUp) }
		return { state: 'waiting' }
	}
	if (!deps.started || (taken && !options.use)) {
		if (view.place === 'local' && view.connection?.model === verdict.name)
			return { state: 'connected', ok: true, text: 'A decision model is already connected.' }
		return { state: 'found', ok: true, text: recipe.foundLine(verdict.label) }
	}
	// A job the person cancelled while this look was running saves nothing.
	if (deps.cancelled?.()) return { state: 'waiting' }
	await deps.connect(verdict.url, verdict.name)
	if (deps.cancelled?.()) return { state: 'waiting' }
	let test: SetupTestOutcome
	try {
		test = await deps.test()
	} catch (failure) {
		test = {
			ok: false,
			uncalibrated: false,
			text: failure instanceof Error ? failure.message : 'The test gave no answer.',
		}
	}
	const line = recipe.resultLine(verdict.label, test)
	return {
		state: !line.ok ? 'failed' : test.uncalibrated ? 'uncalibrated' : 'ready',
		ok: line.ok,
		text: line.text,
	}
}
