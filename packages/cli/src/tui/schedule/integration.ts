import { explainFailure } from '../plain-failure.js'
/**
 * Everything the TUI's App needs from the scheduler, behind one object so
 * the App changes by a few lines: the `schedule` and `session_loop` tools for
 * the session, `/schedule` and `/loop`, the loop timer, the startup line, and
 * the answer path for a parked scheduled run.
 *
 * The App hands it getters rather than values, because what they read
 * (the conversation on screen, the model, whether a turn is running) changes
 * after this object is made.
 */

import {
	type ToolDefinition,
	buildScheduleTools,
	buildSessionLoopTools,
	buildSessionTimerTools,
	buildWakeUpTool,
} from '@namzu/sdk'
import { migrateLegacyScheduleTask } from '../../commands/desktop-host-schedule-service.js'
import type { NamzuCliConfig } from '../../config/schema.js'
import type { PermissionMode } from '../../permissions/mode.js'
import type { CallEnd } from '../../schedule/fire/calls.js'
import { schedulePaths } from '../../schedule/paths.js'
import { scheduleHomes } from '../../schedule/service/homes.js'
import { listJobs } from '../../schedule/store/jobs.js'
import { readState } from '../../schedule/store/state.js'
import type { ScheduleReviewAnswer, ScheduleReviewRequest } from '../ScheduleReviewOverlay.js'
import type { QuestionFn, ScreenPermissionFn } from '../agent.js'
import type { ScheduleCommandContext } from './host-commands.js'
import { SessionLoopScheduler, pacedLoopWasQuiet, pacedTickPrompt } from './loop-host.js'
import {
	type ResumeEnvironment,
	type ScheduledResume,
	findScheduledPark,
	prepareScheduledResume,
} from './resume.js'
import { scheduleStartupLine } from './startup.js'
import { SessionTimerScheduler } from './timer-host.js'
import { createScheduleToolHost } from './tool-host.js'

/** `/schedule` and `/loop` themselves, loaded when one is used: no first screen needs them. */
const commands = () => import('./host-commands.js')

export interface ScheduleIntegrationDeps {
	/** `NAMZU_HOME` of the conversations on screen, once known. */
	readonly home: () => string | undefined
	readonly cwd: () => string
	readonly extraRoots: () => readonly string[]
	readonly config: () => Pick<NamzuCliConfig, 'limits'>
	readonly model: () => { readonly provider: string; readonly model?: string } | undefined
	readonly sessionId: () => string | undefined
	/** The durable conversation receiving results from jobs proposed here, when it exists. */
	readonly sourceConversation: () =>
		| {
				readonly kind: 'source-conversation'
				readonly sessionId: string
				readonly projectSlug: string
				readonly projectId: string
				readonly tenantId: string
		  }
		| undefined
	/** `<session-id>/loops.json` of the conversation on screen. */
	readonly loopsFile: () => string | undefined
	readonly isIdle: () => boolean
	readonly say: (text: string) => void
	readonly ask: QuestionFn
	readonly review?: (
		request: ScheduleReviewRequest,
		signal?: AbortSignal,
	) => Promise<ScheduleReviewAnswer>
	/** The permission screen; a scheduled turn's prompts are batch-only. */
	readonly askPermission: ScreenPermissionFn
	/**
	 * Send a loop's prompt as the next turn. `createdBy` says whose loop it is:
	 * an operator's loop runs a `/` command as if typed; a loop the model made
	 * is only ever a plain prompt (see `SubmitSource` in `../Composer.tsx`).
	 */
	readonly submit: (text: string, createdBy: 'model' | 'operator') => void
}

export interface ScheduleIntegration {
	readonly loops: SessionLoopScheduler
	/** In-memory timers the model set; gone with the session. */
	readonly timers: SessionTimerScheduler
	/** Fire what is due in loops and timers, when idle; `turnEnded` after a turn. */
	tick(options?: { readonly turnEnded?: boolean }): void
	/** Whether a loop or timer will send something later. */
	hasPending(): boolean
	/** The tools a person-attended session offers. */
	tools(): ToolDefinition[]
	/** `/schedule` and `/loop`; false for any other name. */
	/** `text` is what followed the command as written, when `args` no longer says that. */
	handleSlash(name: string, args: readonly string[], text?: string): Promise<void> | false
	/**
	 * What a `/schedule` command is given, for the task screen; undefined, with the reason said,
	 * while scheduled jobs are unavailable.
	 */
	commandContext(): ScheduleCommandContext | undefined
	/** The names of the scheduled jobs here and in each service, for completion. */
	jobNames(): string[]
	startupLine(): string | undefined
	/**
	 * After a parked scheduled turn answered here has run: record the run's
	 * end in its job, as a scheduler would, so `schedule list` and `status`
	 * stop showing it waiting. A turn that parked again stays waiting.
	 */
	settleAnswered(ended?: readonly CallEnd[]): Promise<void>
	/** Whether the conversation on screen is a scheduled run parked on a decision or a handoff. */
	isParked(): Promise<boolean>
	/**
	 * Ask about a parked scheduled batch, or whether to continue a run a tool
	 * paused for a person. Throws, saying which session would match, when
	 * `environment` is not how the job runs.
	 */
	prepareResume(
		operatorMode: PermissionMode,
		environment: ResumeEnvironment,
		/** The resume's own: a question of it still unanswered is closed when it is stopped. */
		signal?: AbortSignal,
	): Promise<ScheduledResume | undefined>
	dispose(): void
}

const LOOP_TICK_MS = 15_000

export function createScheduleIntegration(deps: ScheduleIntegrationDeps): ScheduleIntegration {
	const home = () => {
		const value = deps.home()
		if (!value)
			throw new Error('Scheduled jobs are unavailable until this folder’s conversations are open.')
		return value
	}
	const loops = new SessionLoopScheduler({
		file: deps.loopsFile,
		isIdle: deps.isIdle,
		say: deps.say,
		fire: (loop) => {
			// A quiet tick follows a quiet tick: the run prints nothing of its own.
			if (!(loop.paced && pacedLoopWasQuiet(loop)))
				deps.say(`↻ loop ${loop.id}${loop.createdBy === 'model' ? ' (created by the model)' : ''}`)
			if (loop.paced) {
				// The tick text is a plain prompt, whoever made the loop.
				deps.submit(pacedTickPrompt(loop), 'model')
				return
			}
			// Fails closed: a loop read back from disk that does not say it is
			// the operator's is treated as the model's.
			deps.submit(loop.prompt, loop.createdBy === 'operator' ? 'operator' : 'model')
		},
	})
	const timers = new SessionTimerScheduler({
		isIdle: deps.isIdle,
		sessionId: deps.sessionId,
		fire: (fired) => {
			deps.say(
				`⏰ timer ${fired.id} (set by the model, ${fired.schedule}${fired.recurring ? '' : ', once'}): ${fired.prompt.replace(/\s+/g, ' ').slice(0, 80)}`,
			)
			// Always a plain prompt: a timer the model set never runs a command.
			deps.submit(fired.prompt, 'model')
		},
	})
	const tick = (options?: { readonly turnEnded?: boolean }) => {
		loops.tick(options)
		timers.tick()
	}
	const timer = setInterval(() => {
		try {
			tick()
		} catch {}
	}, LOOP_TICK_MS)
	timer.unref?.()
	const commandContext = (): ScheduleCommandContext | undefined => {
		let ctxHome: string
		try {
			ctxHome = home()
		} catch (error) {
			deps.say(explainFailure(error, 'Scheduling is not available right now.'))
			return undefined
		}
		const model = deps.model()
		return {
			home: ctxHome,
			cwd: deps.cwd(),
			config: deps.config(),
			...(model ? { model } : {}),
			say: deps.say,
			ask: deps.ask,
			...(deps.review ? { review: deps.review } : {}),
			extraRoots: deps.extraRoots(),
			sourceConversation: deps.sourceConversation(),
		}
	}
	return {
		loops,
		timers,
		tick,
		hasPending: () => loops.list().length > 0 || timers.list().length > 0,
		tools: () => [
			...buildScheduleTools(
				createScheduleToolHost({
					home,
					cwd: deps.cwd,
					extraRoots: deps.extraRoots,
					model: deps.model,
					config: deps.config,
					sessionId: deps.sessionId,
					sourceConversation: deps.sourceConversation,
					say: deps.say,
					ask: deps.ask,
					...(deps.review ? { review: deps.review } : {}),
				}),
			),
			...buildSessionLoopTools(loops),
			...buildSessionTimerTools(timers),
			buildWakeUpTool(loops),
		],
		handleSlash(name, args, text) {
			if (name === 'loop') {
				return commands()
					.then(({ runLoopCommand }) => runLoopCommand(args, loops, deps.say))
					.then(() => {
						try {
							tick()
						} catch {}
					})
					.catch((error) => {
						deps.say(explainFailure(error, 'The loop command failed.'))
					})
			}
			if (name !== 'schedule') return false
			const context = commandContext()
			if (!context) return Promise.resolve()
			return commands()
				.then(({ runScheduleCommand }) => runScheduleCommand(args, context, text))
				.catch((error) => {
					deps.say(explainFailure(error, 'The schedule command failed.'))
				})
		},
		commandContext,
		jobNames() {
			const value = deps.home()
			if (!value) return []
			try {
				const names = scheduleHomes(value).homes.flatMap((at) =>
					at.unreadable ? [] : listJobs(at.paths).jobs.map((job) => job.name),
				)
				return [...new Set(names)].sort()
			} catch {
				// Completion offers nothing; the command itself says what is wrong.
				return []
			}
		},
		startupLine() {
			const value = deps.home()
			if (!value) return undefined
			// A task still on the old PowerShell launch is moved to the launcher form (Windows only).
			void migrateLegacyScheduleTask(schedulePaths(value)).catch(() => {})
			try {
				return scheduleStartupLine(value, deps.cwd())
			} catch {
				return undefined
			}
		},
		async settleAnswered(ended) {
			const value = deps.home()
			const sessionId = deps.sessionId()
			if (!value || !sessionId) return
			const paths = schedulePaths(value)
			try {
				for (const job of listJobs(paths).jobs) {
					const run = readState(paths, job.id).activeRun
					if (run?.status === 'awaiting-approval' && run.sessionId === sessionId) {
						// The scheduler's run code is large and no first screen needs it: load it here.
						const { settleAnsweredPark } = await import('../../schedule/commands/lifecycle.js')
						await settleAnsweredPark(paths, job.id, ended)
					}
				}
			} catch {
				// A scheduler settles it on its next tick; the screen is not the place to fail.
			}
		},
		async isParked() {
			const value = deps.home()
			const sessionId = deps.sessionId()
			if (!value || !sessionId) return false
			try {
				return (await findScheduledPark(value, sessionId)) !== undefined
			} catch {
				return false
			}
		},
		async prepareResume(operatorMode, environment, signal) {
			const value = deps.home()
			const sessionId = deps.sessionId()
			if (!value || !sessionId) return undefined
			return prepareScheduledResume({
				home: value,
				sessionId,
				operatorMode,
				environment,
				ask: deps.askPermission,
				choose: (question) => deps.ask(question, signal),
				say: deps.say,
				config: deps.config(),
			})
		},
		dispose() {
			clearInterval(timer)
			timers.clear()
		},
	}
}
