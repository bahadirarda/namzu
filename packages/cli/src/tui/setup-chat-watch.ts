import { SETUP_IDLE_GRACE_MS, SETUP_MAX_WATCH_MS, type SetupRecipe } from '@namzu/decision'
import type { SetupStart } from '../integrations/decision/setup-chat.js'
import {
	type SetupCheck,
	type SetupCheckDeps,
	checkSetup,
} from '../integrations/decision/setup-chat.js'

/**
 * The terminal's side of "Set it up for me" once the conversation is open: one look at the engine
 * every few seconds, never at the agent's words, until the job is over. It ends when the person
 * leaves the setup conversation, when the conversation ends (idle after its last reply) without the
 * model appearing, when thirty minutes have passed, or when the model is connected or found. A model
 * that appears after the person connected something else is offered, not connected.
 */

export const SETUP_WATCH_POLL_MS = 3000

export interface SetupWatchDeps {
	readonly recipe: SetupRecipe
	readonly modelId: string
	/** The engine's read, the connect and the test: the same three a check always takes. */
	readonly check: SetupCheckDeps
	/** The conversation the job runs in. */
	readonly sessionId: string
	/** The conversation on screen now (undefined when none). */
	readonly currentSessionId: () => string | undefined
	/** Whether the conversation is idle: no turn running and nothing asked of the person. */
	readonly idle: () => boolean
	readonly now: () => number
	/** The line shown in the transcript. */
	readonly say: (text: string) => void
	/** The job ended with a model that is not connected; the person decides. */
	readonly onFound: (text: string) => void
	/** Why a watch ended, for the owner of the watch to forget it. */
	readonly onEnd?: () => void
	readonly timers?: {
		setInterval(handler: () => void, ms: number): unknown
		clearInterval(handle: unknown): void
	}
	/** Ends the watch when the app does. */
	readonly signal?: AbortSignal
}

export interface SetupWatch {
	/** Stops looking; nothing is said. */
	stop(): void
	/** One look now (the timer calls this). Resolves when the look is over. */
	tick(): Promise<void>
	/** The person said "Use it" on a found model. */
	useFound(): Promise<void>
}

export function watchSetup(deps: SetupWatchDeps): SetupWatch {
	const timers = deps.timers ?? {
		setInterval: (handler, ms) => setInterval(handler, ms),
		clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
	}
	const begun = deps.now()
	let sawBusy = false
	let idleSince: number | undefined
	let looking = false
	let over = false
	let found = false

	const stop = () => {
		if (over) return
		over = true
		timers.clearInterval(handle)
		deps.onEnd?.()
	}

	const finish = (answer: SetupCheck) => {
		found = answer.state === 'found'
		stop()
		if (answer.state === 'found') deps.onFound(answer.text)
		else if (answer.state !== 'waiting') deps.say(answer.text)
	}

	const tick = async (): Promise<void> => {
		if (over || looking) return
		if (deps.signal?.aborted || deps.currentSessionId() !== deps.sessionId) {
			stop()
			return
		}
		looking = true
		try {
			const now = deps.now()
			if (!deps.idle()) {
				sawBusy = true
				idleSince = undefined
			} else if (sawBusy && idleSince === undefined) idleSince = now
			const ended = idleSince !== undefined && now - idleSince >= SETUP_IDLE_GRACE_MS
			const giveUp = ended
				? 'the conversation ended before the model was installed'
				: now - begun >= SETUP_MAX_WATCH_MS
					? 'the model did not appear within 30 minutes'
					: undefined
			let answer: SetupCheck
			try {
				answer = await checkSetup(
					deps.recipe,
					deps.modelId,
					{
						...deps.check,
						started: true,
						cancelled: () =>
							over || deps.currentSessionId() !== deps.sessionId || !!deps.check.cancelled?.(),
					},
					giveUp,
				)
			} catch {
				// A look that failed is tried again, unless the job is already over.
				if (giveUp !== undefined && !over) {
					finish({ state: 'failed', ok: false, text: deps.recipe.failureLine(giveUp) })
				}
				return
			}
			if (over || deps.signal?.aborted) return
			if (answer.state !== 'waiting') finish(answer)
		} finally {
			looking = false
		}
	}

	const handle = timers.setInterval(() => void tick(), SETUP_WATCH_POLL_MS)
	deps.signal?.addEventListener('abort', stop, { once: true })

	return {
		stop,
		tick,
		async useFound() {
			if (!found || deps.signal?.aborted) return
			found = false
			try {
				const answer = await checkSetup(
					deps.recipe,
					deps.modelId,
					{ ...deps.check, started: true },
					undefined,
					{
						use: true,
					},
				)
				if (answer.state === 'found' || answer.state === 'waiting') return
				deps.say(answer.text)
			} catch (failure) {
				deps.say(
					`Setup did not finish: ${failure instanceof Error ? failure.message : 'the model could not be connected'}. Look in Settings to see what is connected.`,
				)
			}
		},
	}
}

export interface OpenSetupConversationDeps<Id extends string = string> {
	/** A new empty conversation; false when it could not be opened. */
	startFresh(): Promise<boolean | undefined>
	aborted(): boolean
	/** Sets this conversation's permission mode, quietly. */
	setMode(mode: SetupStart['permissionMode']): void
	/** The id of the conversation on screen. */
	sessionId(): Id | undefined
	setTitle(id: Id, title: string): Promise<void>
	say(text: string): void
	/** Puts the prepared message first in the queue. */
	queue(text: string): void
}

/**
 * Opens the setup conversation: new, ask-first whatever the person's default is, titled, with the
 * prepared message queued. It adds no allowlist rule and asks for none. Resolves the conversation's id.
 */
export async function openSetupConversation<Id extends string>(
	start: SetupStart,
	deps: OpenSetupConversationDeps<Id>,
): Promise<Id | undefined> {
	const started = await deps.startFresh()
	if (!started || deps.aborted()) return undefined
	deps.setMode(start.permissionMode)
	const id = deps.sessionId()
	if (id) {
		try {
			await deps.setTitle(id, start.title)
		} catch {
			// A busy log keeps the usual title; the job does not depend on it.
		}
	}
	deps.say(`${start.workingLine} ${start.title}.`)
	deps.queue(start.message)
	return id
}
