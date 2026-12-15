import {
	DECISION_LOCAL_RECIPE,
	type SETUP_PERMISSION_MODE,
	type SetupOs,
	type SetupRecipe,
	type SetupSnapshot,
	type SetupTestOutcome,
} from '@namzu/decision'
import { isWslEnv, readTextOrUndefined } from '../clipboard/wsl.js'
import { type ConnectionOptions, readOffer } from './connection.js'

/**
 * "Set it up for me": the engine's side of handing a job to a conversation. The recipe (in
 * `@namzu/decision`) owns the words and rules; this file reads this computer for it, builds the
 * prepared first message, and later checks, from the engine's own read and never from the agent's
 * reply, whether the job is done. The terminal and the Desktop host both call it.
 */

/** The part of the host's read this file looks at: the snapshot a recipe reads, plus the machine line. */
export interface SetupReadView extends SetupSnapshot {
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
	}
}

export type SetupCheck =
	| { readonly state: 'waiting' }
	| { readonly state: 'connected'; readonly ok: true; readonly text: string }
	| {
			readonly state: 'ready' | 'uncalibrated' | 'failed'
			readonly ok: boolean
			readonly text: string
	  }

export interface SetupCheckDeps {
	/** The engine's own read of this computer. */
	readonly read: () => Promise<SetupReadView>
	/** Saves the connection (place: local). */
	readonly connect: (url: string, model: string) => void | Promise<void>
	/** Loads the model, then asks it one cheap question. */
	readonly test: () => Promise<SetupTestOutcome>
}

/**
 * One look at the engine. While the recommended model is on no local server this answers waiting
 * (or, when the conversation ended without it, the failure line). When it has appeared, connects it
 * (place local), tests it, and answers the one result line. A person who installed by hand meanwhile
 * gets the same. The agent's last message is never read.
 */
export async function checkSetup(
	recipe: SetupRecipe,
	modelId: string,
	deps: SetupCheckDeps,
	giveUp?: string,
): Promise<SetupCheck> {
	const view = await deps.read()
	if (view.place !== 'off' && view.place !== undefined)
		return { state: 'connected', ok: true, text: 'A decision model is already connected.' }
	const verdict = recipe.verify(view, { modelId })
	if (!verdict.done) {
		if (giveUp !== undefined)
			return { state: 'failed', ok: false, text: recipe.failureLine(giveUp) }
		return { state: 'waiting' }
	}
	await deps.connect(verdict.url, verdict.name)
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
