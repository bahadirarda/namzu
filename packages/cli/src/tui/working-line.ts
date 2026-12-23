/**
 * What the working line says, as plain functions: the mark before the word, the
 * word, and the figures after it.
 *
 * Kept apart from the component so each rule can be tested without a terminal,
 * and so the words are chosen in one place: the kernel's own plain voice, a
 * state named only where the kernel actually knows it. Everything else is
 * `Working`. A model can be silent for minutes while it thinks, and this line
 * does not guess whether it is: a connection that really stopped sending is
 * ended by the stream's own limit, which then says so.
 */

import { isTaskTool, taskCallLabel } from './task-activity.js'
import { formatCompactCount, formatElapsed } from './units.js'

/** The default word, when no phase is known. */
export const WORKING_WORD = 'Working'

/**
 * The mark's shapes, a slow loop: a disc that shrinks to a point and swells back. One
 * cell wide each. Under reduced motion, without colour or with a screen reader
 * it stays on {@link WORKING_MARK_STILL}.
 */
export const WORKING_MARK_FRAMES: readonly string[] = ['●', '•', '·', '•']
export const WORKING_MARK_STILL = '●'
/** Animation ticks (120 ms each) per shape: 0.48 s a step, a loop of about two seconds. */
const TICKS_PER_SHAPE = 4

export function workingMark(tick: number, animated: boolean): string {
	if (!animated) return WORKING_MARK_STILL
	const frame = Math.floor(Math.max(0, tick) / TICKS_PER_SHAPE) % WORKING_MARK_FRAMES.length
	return WORKING_MARK_FRAMES[frame] ?? WORKING_MARK_STILL
}

/** From this much of the turn on, the clock is on the line: from the second second, and then always. */
export const CLOCK_FROM_MS = 1_000
export interface PhaseInput {
	/** A word the host chose for a stretch that is not a reply (a compaction). Wins. */
	readonly activityLabel?: string | undefined
	/** A question for the person is up. */
	readonly waitingFor?: 'approval' | undefined
	/** The provider is being asked again after a failure. */
	readonly retrying: boolean
	/** There is no connection, and the turn is waiting for one. */
	readonly offline?: boolean
	/** Calls drawn as rows: their tool names, and whether each is a shell command or a wait on an agent. */
	readonly tools: readonly {
		readonly toolName?: string | undefined
		readonly shell: boolean
		readonly waitsOnAgent: boolean
	}[]
	/** Calls running in all, including the ones folded into a counted line. */
	readonly running: number
	/** @deprecated Ignored: the row under the line shows the reasoning. */
	readonly thinking?: boolean
	/** @deprecated Ignored. */
	readonly tokens?: boolean
	/** @deprecated Ignored: a silent stretch has no word of its own. */
	readonly sinceProgressMs?: number
	/** @deprecated Ignored. */
	readonly sinceTokenMs?: number | undefined
}

/** The tool's own name, lower case, for `Running grep`. */
function plainToolName(toolName: string): string {
	if (toolName.startsWith('mcp__')) return 'a connector tool'
	return toolName.replace(/[_-]+/gu, ' ').toLowerCase()
}

/** The word on the working line for this moment. */
export function workingWord(input: PhaseInput): string {
	if (input.activityLabel) return input.activityLabel
	if (input.waitingFor === 'approval') return 'Waiting for your approval'
	if (input.offline) return 'Waiting for the network'
	if (input.retrying) return 'Retrying'
	if (input.running > 0) {
		const [only] = input.tools
		if (input.tools.length === 1 && input.running === 1 && only) {
			if (only.waitsOnAgent) return 'Waiting for an agent'
			if (only.shell) return 'Running a command'
			if (only.toolName !== undefined && isTaskTool(only.toolName))
				return taskCallLabel(only.toolName)
			return only.toolName ? `Running ${plainToolName(only.toolName)}` : 'Running a tool'
		}
		if (input.tools.length > 0 && input.tools.every((tool) => tool.waitsOnAgent))
			return 'Waiting for agents'
		return `Running ${input.running} tools`
	}
	return WORKING_WORD
}

export interface FiguresInput {
	readonly elapsedMs: number
	readonly tokens?: number | undefined
	readonly agents: number
	/** @deprecated Ignored: the clock already says how long it has been. */
	readonly quietMs?: number | undefined
	/** @deprecated Ignored. */
	readonly replied?: boolean | undefined
}

/**
 * The figures in parentheses after the word, or `''` before the clock's
 * moment. The clock is first and, once on, always there.
 */
export function workingFigures(input: FiguresInput): string {
	const parts: string[] = []
	if (input.elapsedMs >= CLOCK_FROM_MS) parts.push(formatElapsed(input.elapsedMs))
	if (input.tokens !== undefined && input.tokens > 0)
		parts.push(`↓ ${formatCompactCount(input.tokens)} tokens`)
	if (input.agents > 0)
		parts.push(`${input.agents} agent${input.agents === 1 ? '' : 's'} · ↓ to view`)
	if (parts.length === 0) return ''
	return `(${parts.join(' · ')})`
}
