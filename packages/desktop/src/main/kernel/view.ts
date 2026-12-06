import type {
	EngineDeliveryView,
	EngineProblem,
	EngineRun,
	EngineStatus,
	EngineVersions,
} from '../../shared/engine-delivery-protocol.js'
import { type KernelState, leftEngineUnfetched } from './state.js'
import { compareKernelVersions, isKernelVersion } from './version.js'

/**
 * The screen's view of the engine (section 5.5), derived from the stored state, the last
 * check and what runs. Pure: the same inputs give the same view.
 */

/** After this long without a fresh answer, the screen says the check is not working. */
export const STALE_AFTER_MS = 3 * 24 * 60 * 60 * 1000

export interface ViewInput {
	available: boolean
	enabled: boolean
	override: boolean
	state: KernelState
	running: EngineRun
	bundled: EngineVersions
	checking: boolean
	now: number
}

/** How long a give-up is still worth a line on the screen. */
const GIVE_UP_NOTE_MS = 7 * 24 * 60 * 60 * 1000

/** A stored reason in one of a few fixed kinds; undefined for a reason that is not a failure. */
export function problemOf(reason: string): EngineProblem | undefined {
	if (reason === 'withdrawn' || reason.includes('chose this app')) return undefined
	// Housekeeping verdicts, not failures: the stored engine simply is not one this app would use
	// (the installed app outgrew it, or the app is too old for it). Nothing broke, so nothing is said.
	if (
		reason.includes('not newer than') ||
		reason.includes('lowest allowed') ||
		reason.includes('needs another version') ||
		reason.includes('data format differs')
	)
		return undefined
	if (reason.startsWith('host failed')) return 'did-not-start'
	if (reason.includes('ended early')) return 'ended-early'
	return 'failed-checks'
}

/**
 * The part of a stored reason that says how the host ended ("exited with code 1: ..."), already
 * scrubbed when it was stored. A reason without an exit code gives nothing.
 */
export function exitDetail(reason: string): string | undefined {
	const at = reason.indexOf('exited with code')
	if (at === -1) return undefined
	return reason.slice(at).replace(/\)$/, '').slice(0, 300)
}

/** The newest give-up that is later than the engine now in use, if it was a failure. */
function lastGiveUp(
	state: KernelState,
	runningCommandLine: string | undefined,
	now: number,
): { version: string; problem: EngineProblem; detail?: string } | undefined {
	let found: { version: string; problem: EngineProblem; at: number; detail?: string } | undefined
	for (const [version, entry] of Object.entries(state.bad)) {
		if (!isKernelVersion(version)) continue
		const problem = problemOf(entry.reason)
		if (!problem) continue
		if (entry.at <= (state.updatedAt ?? 0)) continue
		// A failure is worth saying only while it is recent and the version is newer than the app's own engine.
		if (now - entry.at > GIVE_UP_NOTE_MS) continue
		if (
			runningCommandLine &&
			isKernelVersion(runningCommandLine) &&
			compareKernelVersions(version, runningCommandLine) <= 0
		)
			continue
		if (!found || entry.at > found.at) {
			const detail = exitDetail(entry.reason)
			found = { version, problem, at: entry.at, ...(detail ? { detail } : {}) }
		}
	}
	return found
		? {
				version: found.version,
				problem: found.problem,
				...(found.detail ? { detail: found.detail } : {}),
			}
		: undefined
}

export function engineStatus(input: ViewInput): EngineStatus {
	if (input.override) return { kind: 'override' }
	if (!input.enabled) return { kind: 'off' }
	if (input.checking) return { kind: 'checking' }
	const { state } = input
	if (state.pending && isKernelVersion(state.pending))
		return { kind: 'ready', version: state.pending }
	const to = input.running.commandLine ?? input.bundled.commandLine
	// Compared with the app's own engine, not the last host: that host may be the very engine given up.
	const gave = lastGiveUp(state, input.bundled.commandLine, input.now)
	if (gave) {
		return { kind: 'went-back', ...gave, ...(to ? { to } : {}) }
	}
	if (state.lastCheck?.kind === 'needs-newer-app') return { kind: 'needs-newer-app' }
	const fresh = state.lastFreshCheckAt
	// A newer engine exists and the last attempt could not fetch or store it: not "up to date".
	if (state.lastCheck?.kind === 'failed' && leftEngineUnfetched(state.lastCheck.stage))
		return { kind: 'cannot-check', since: fresh ?? state.lastCheck.at }
	if (fresh !== undefined && input.now - fresh > STALE_AFTER_MS)
		return { kind: 'cannot-check', since: fresh }
	if (fresh !== undefined) return { kind: 'current', checkedAt: fresh }
	return { kind: 'unknown' }
}

export function buildEngineView(input: ViewInput): EngineDeliveryView {
	const { state } = input
	return {
		available: input.available,
		enabled: input.enabled,
		runs: input.running,
		bundled: input.bundled,
		status: engineStatus(input),
		// Offered only while a fetched engine runs or is the one the next start would use (not with the
		// setting off: the app already runs its own engine then).
		canUseOwn: input.running.source === 'managed' || (input.enabled && Boolean(state.current)),
	}
}
