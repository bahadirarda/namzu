/**
 * `computer_use` before its helper runs.
 *
 * With computer use on, a conversation offers the tool from its first request, but no message waits
 * for the helper and none starts it. The definition the model sees is built from what this machine is
 * expected to have (`planComputerUseHost`) and stays the same for the whole conversation, so the
 * request's beginning does not change once the helper is up. The first call that needs the computer
 * starts it, once, and waits; what only the start can tell (a missing permission, an action this
 * computer lacks, why it could not start) is said in that call's result. A start that no caller
 * waits for any more is given up (`computer-use-live.ts`).
 */

import type { ComputerUseHost, ComputerUseTool, ToolDefinition, ToolResult } from '@namzu/sdk'
import type { ComputerUseLive } from './computer-use-live.js'

/** A wait for the start is shown to the person only once it has lasted this long. */
export const SHOW_START_AFTER_MS = 1_000

/**
 * How long a call may run while the helper is not up yet. A first start can build or download the
 * helper, which takes longer than an ordinary call is given.
 */
const STARTING_CALL_TIMEOUT_MS = 600_000

/** What an ordinary call is given (the executor's default), once the helper is up. */
const STARTED_CALL_TIMEOUT_MS = 120_000

export interface StartedComputer {
	readonly tool: ComputerUseTool
	readonly host: ComputerUseHost & { readonly fallbackReason?: string }
}

export interface ComputerUseStandbyOptions {
	/** The host as it is expected to be; nothing is ever run on it. */
	readonly host: ComputerUseHost
	/** The tool built on {@link host}: its definition is the one the model is shown. */
	readonly planned: ComputerUseTool
	readonly live: ComputerUseLive
	/** The tool and host of the last successful start. */
	readonly started: () => StartedComputer | undefined
	/** Whether a started host offers any control at all. */
	readonly hasControl: (capabilities: ComputerUseHost['capabilities']) => boolean
	/** A call has waited long enough to be shown (true), or no call waits any more (false). */
	readonly onWaiting?: (waiting: boolean) => void
}

export interface ComputerUseStandby {
	readonly host: ComputerUseHost
	/** The stand-in: the planned definition, run by the started tool. */
	readonly tool: ComputerUseTool
	/** Whether the tool is in the request now. */
	offered(): boolean
	/** A turn begins; its signal also ends the wait of a review that needs the helper. */
	turnStarted(signal: AbortSignal | undefined): void
	/** The tool as one review reads it: its application lookup stops waiting when `signal` aborts. */
	lookingUp(signal: AbortSignal | undefined): ComputerUseTool
	/** Gives a listed copy of the tool the time a first start may take. */
	listed<T extends ToolDefinition>(tool: T): T
}

function actionsOf(tool: ComputerUseTool): readonly string[] {
	const type = (tool.modelInputSchema?.properties as { type?: { enum?: unknown } } | undefined)
		?.type
	return Array.isArray(type?.enum) ? type.enum.map(String) : []
}

/** What the start told that the definition could not; undefined when there is nothing to add. */
function startNote(
	planned: ComputerUseTool,
	plannedClicks: number,
	real: StartedComputer,
): string | undefined {
	const has = new Set(actionsOf(real.tool))
	const missing = actionsOf(planned).filter((action) => !has.has(action))
	// The definition says how many clicks one `mouse_click` takes; the computer may take fewer.
	const clicks = real.host.capabilities.maxClickCount ?? 1
	const lines = [
		...(missing.length > 0 ? [`Not available on this computer: ${missing.join(', ')}.`] : []),
		...(has.has('mouse_click') && clicks < plannedClicks
			? [`A mouse_click here takes a count of at most ${clicks}.`]
			: []),
		...(real.host.capabilities.unavailableReason ? [real.host.capabilities.unavailableReason] : []),
		...(real.host.fallbackReason ? [real.host.fallbackReason] : []),
	]
	return lines.length > 0 ? `[computer helper] ${lines.join(' ')}` : undefined
}

function withNote(result: ToolResult, note: string): ToolResult {
	return {
		...result,
		...(result.success
			? { output: `${result.output}\n${note}` }
			: { error: `${result.error ?? result.output}\n${note}` }),
		...(result.content === undefined
			? {}
			: {
					content:
						typeof result.content === 'string'
							? `${result.content}\n${note}`
							: [...result.content, { type: 'text' as const, text: note }],
				}),
	}
}

/**
 * One action of a call that was given the time of a start: the action itself keeps the time an
 * ordinary call has, and is told to stop when that is over.
 */
async function withActionDeadline(
	tool: ComputerUseTool,
	input: Parameters<ComputerUseTool['execute']>[0],
	context: Parameters<ComputerUseTool['execute']>[1],
): Promise<ToolResult> {
	const deadline = new AbortController()
	const message = `Tool "${tool.name}" timed out after ${STARTED_CALL_TIMEOUT_MS}ms and was abandoned. It may still be running.`
	let timer: ReturnType<typeof setTimeout> | undefined
	const expired = new Promise<ToolResult>((resolve) => {
		timer = setTimeout(() => {
			deadline.abort(new Error(message))
			resolve({ success: false, output: '', error: message })
		}, STARTED_CALL_TIMEOUT_MS)
	})
	try {
		const abortSignal = AbortSignal.any([context.abortSignal, deadline.signal])
		return await Promise.race([tool.execute(input, { ...context, abortSignal }), expired])
	} finally {
		clearTimeout(timer)
	}
}

/** The wait for `work`, given up when `signal` aborts; what it answers after that is dropped. */
async function untilAborted<T>(
	work: () => Promise<T>,
	signal: AbortSignal | undefined,
): Promise<T> {
	if (!signal) return work()
	signal.throwIfAborted()
	let stop = () => {}
	const stopped = new Promise<never>((_resolve, reject) => {
		stop = () => reject(signal.reason)
		signal.addEventListener('abort', stop, { once: true })
	})
	try {
		return await Promise.race([work(), stopped])
	} finally {
		signal.removeEventListener('abort', stop)
	}
}

export function createComputerUseStandby(options: ComputerUseStandbyOptions): ComputerUseStandby {
	const { planned, live } = options
	const started = (): StartedComputer | undefined =>
		live.state === 'ready' ? options.started() : undefined

	let waiting = 0
	let shown = false
	let timer: ReturnType<typeof setTimeout> | undefined
	/** A call of this turn met a start that failed: the calls after it still get the reason. */
	let answering = false
	let turnSignal: AbortSignal | undefined
	let told = false

	/** Starts the helper if nothing has, and waits for it. Never starts it while the switch is off. */
	const start = async (signal: AbortSignal | undefined): Promise<StartedComputer | undefined> => {
		// A host that is up is used only while the switch reads on.
		if (live.state === 'ready') return live.allowed() ? options.started() : undefined
		signal?.throwIfAborted()
		if (waiting++ === 0)
			timer = setTimeout(() => {
				// Only while something is really being started: a failed or switched-off call is not.
				if (live.state !== 'starting') return
				shown = true
				options.onWaiting?.(true)
			}, SHOW_START_AFTER_MS)
		try {
			await live.refresh(undefined, signal)
			signal?.throwIfAborted()
		} finally {
			if (--waiting === 0) {
				clearTimeout(timer)
				if (shown) {
					shown = false
					options.onWaiting?.(false)
				}
			}
		}
		// The switch may have changed while it started.
		if (live.ready()) await live.refresh()
		const real = live.ready() ? options.started() : undefined
		if (live.wanted() && (!real || !options.hasControl(real.host.capabilities))) answering = true
		return real
	}

	const refused = (): ToolResult => ({
		success: false,
		output: '',
		error: !live.allowed()
			? 'computer_use failed: computer use is switched off. Nothing was done.'
			: `computer_use failed: the computer helper could not start: ${live.failure?.message ?? 'unknown reason'} Nothing was done, and it is not tried again until computer use is switched off and on in settings. Do not retry; tell the user.`,
	})

	/** The started tool once there is one, else what can be said without it. */
	const current = (): ComputerUseTool => started()?.tool ?? planned

	/** The applications a call works on. The window list is waited for no longer than `signal`. */
	const appsOf = (input: unknown, signal: AbortSignal | undefined): Promise<string[]> =>
		untilAborted(async () => (await start(signal))?.tool.appsOf(input) ?? [], signal)

	const tool: ComputerUseTool = {
		...planned,
		// What the host will see is not known before it is up, so every call is taken to share the screen.
		capturesScreen: (input) => {
			const real = live.ready() ? options.started() : undefined
			return real ? real.tool.capturesScreen?.(input) === true : true
		},
		execute: async (input, context) => {
			const cold = live.state !== 'ready'
			const real = await start(context.abortSignal)
			if (!real) return refused()
			const result = cold
				? await withActionDeadline(real.tool, input, context)
				: await real.tool.execute(input, context)
			if (told) return result
			told = true
			const note = startNote(planned, options.host.capabilities.maxClickCount ?? 1, real)
			return note ? withNote(result, note) : result
		},
		presentCall: (input) => current().presentCall?.(input) ?? { kind: 'generic', label: '' },
		// A review card names the application, which only the helper can tell.
		appOf: async (input) => (await appsOf(input, turnSignal))[0],
		appsOf: (input) => appsOf(input, turnSignal),
		looksBeyondWindows: (input) => current().looksBeyondWindows(input),
		consequence: (input) => current().consequence(input),
		// Judged by the tool that runs the call: it knows the controls the model was shown.
		...(planned.requiresApproval
			? {
					requiresApproval: (input: Parameters<ComputerUseTool['consequence']>[0]) =>
						current().requiresApproval?.(input as never) === true,
				}
			: {}),
		describeUiRef: (ref) => current().describeUiRef(ref),
		usage: () => current().usage(),
		browserGrants: () => current().browserGrants(),
		revokeBrowserGrant: (app) => current().revokeBrowserGrant(app),
		browserQuestionPending: (app) => current().browserQuestionPending(app),
		browserAsk: (input, apps) => current().browserAsk(input, apps),
	}

	const listed = new WeakSet<ToolDefinition>()

	return {
		host: options.host,
		tool,
		offered() {
			if (!live.wanted()) return false
			if (answering) return true
			if (live.state === 'failed') return false
			const real = started()
			return !real || options.hasControl(real.host.capabilities)
		},
		turnStarted(signal) {
			answering = false
			turnSignal = signal
		},
		lookingUp(signal) {
			if (!signal) return tool
			const either = () => (turnSignal ? AbortSignal.any([turnSignal, signal]) : signal)
			return { ...tool, appsOf: (input) => appsOf(input, either()) }
		},
		listed(copy) {
			if (!listed.has(copy)) {
				listed.add(copy)
				Object.defineProperty(copy, 'timeoutMs', {
					configurable: true,
					enumerable: true,
					get: () => (live.state === 'ready' ? undefined : STARTING_CALL_TIMEOUT_MS),
				})
			}
			return copy
		},
	}
}
