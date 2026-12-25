/**
 * When a project's engine may be put to sleep. Every project has an engine process of its own
 * that costs memory whether or not anyone is using it, so an engine nobody has used for a while
 * is stopped and started again by the next request. The decision lives here, free of processes
 * and clocks, so it can be tested with plain objects.
 */
import { freemem, totalmem } from 'node:os'

/** A saved project's engine as the planner sees it. */
export interface SleepCandidate {
	id: string
	/** Milliseconds since the engine was last used. */
	idleMs: number
	/** False while anything in the project is running or waiting: such an engine is never stopped. */
	sleepable: boolean
}

export interface SleepPolicy {
	/** An engine unused for this long is stopped. */
	idleMs: number
	/** An engine must have been unused at least this long to be stopped for any other reason. */
	minIdleMs: number
	/** How many engines may be awake at once; the longest unused beyond it are stopped. */
	cap: number
}

/** The engine count a computer of this size keeps awake: at least six, one more for every 3 GiB of memory. */
export function engineCap(memoryBytes: number = totalmem()): number {
	return Math.max(6, Math.floor(memoryBytes / 3 / 1024 ** 3))
}

/**
 * True when less than a twelfth of the computer's memory is free.
 *
 * Never on macOS: the free count Node reads there leaves out the memory the system hands back on
 * demand (cached files, purgeable and inactive pages), so a Mac with room to spare reads as full.
 * There only the idle time and the cap put an engine to sleep.
 */
export function lowOnMemory(
	free: number = freemem(),
	total: number = totalmem(),
	platform: NodeJS.Platform = process.platform,
): boolean {
	if (platform === 'darwin') return false
	return total > 0 && free / total < 1 / 12
}

export const SLEEP_IDLE_MS = 15 * 60_000
export const SLEEP_MIN_IDLE_MS = 60_000

export function defaultSleepPolicy(): SleepPolicy {
	return { idleMs: SLEEP_IDLE_MS, minIdleMs: SLEEP_MIN_IDLE_MS, cap: engineCap() }
}

export interface SleepPlanItem {
	id: string
	reason: 'idle' | 'cap' | 'memory'
}

/**
 * Which of the awake engines to stop now, longest unused first. `awake` counts every awake engine,
 * including ones that cannot be stopped, since they take their memory all the same. Under memory
 * pressure the cap is one: every engine unused for the minimum goes.
 */
export function planSleep(
	candidates: readonly SleepCandidate[],
	awake: number,
	policy: SleepPolicy,
	pressure = false,
): SleepPlanItem[] {
	const plan: SleepPlanItem[] = []
	const cap = pressure ? 1 : policy.cap
	let remaining = awake
	for (const item of [...candidates].sort((a, b) => b.idleMs - a.idleMs)) {
		if (!item.sleepable) continue
		if (item.idleMs >= policy.idleMs) {
			plan.push({ id: item.id, reason: 'idle' })
			remaining--
		} else if (remaining > cap && item.idleMs >= policy.minIdleMs) {
			plan.push({ id: item.id, reason: pressure ? 'memory' : 'cap' })
			remaining--
		}
	}
	return plan
}
