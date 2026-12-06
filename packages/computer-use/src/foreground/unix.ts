import { ForegroundLadder, type LadderTiming } from './ladder.js'
import { createLinuxProbe } from './linux-probes.js'
import type { ForegroundApprover, ForegroundPolicy, PauseState } from './types.js'
import { type UnixDesktopProbe, UnixInputMonitor } from './unix-monitor.js'
import { screenLeasePath } from './windows.js'

export interface UnixLadderOptions {
	readonly env?: NodeJS.ProcessEnv
	readonly approve?: ForegroundApprover
	readonly session?: string
	readonly timing?: Partial<LadderTiming>
	readonly onPause?: (state: PauseState | undefined) => void
	readonly resumeOnNewTurn?: boolean
	readonly policy?: () => ForegroundPolicy
}

function ladderFor(probe: () => UnixDesktopProbe, options: UnixLadderOptions): ForegroundLadder {
	return new ForegroundLadder({
		leasePath: screenLeasePath(options.env),
		createMonitor: () => new UnixInputMonitor(probe()),
		...(options.approve ? { approve: options.approve } : {}),
		...(options.session ? { session: options.session } : {}),
		...(options.timing ? { timing: options.timing } : {}),
		...(options.onPause ? { onPause: options.onPause } : {}),
		...(options.resumeOnNewTurn ? { resumeOnNewTurn: true } : {}),
		...(options.policy ? { policy: options.policy } : {}),
	})
}

/**
 * The ladder for a Linux desktop. It only watches: the person's idle time and
 * the application in front decide whether a background action waits (see
 * `quietFor`). Where the idle time cannot be read the ladder answers "go" and
 * the run says it cannot see the person's input.
 */
export function createLinuxForegroundLadder(
	options: UnixLadderOptions & {
		readonly displayServer: 'x11' | 'wayland'
		/** The application in front from the accessibility tree, for desktops that will not say. */
		readonly activePid?: () => Promise<number | undefined>
	},
): ForegroundLadder {
	return ladderFor(
		() =>
			createLinuxProbe({
				displayServer: options.displayServer,
				...(options.activePid ? { activePid: options.activePid } : {}),
			}),
		options,
	)
}

/** The ladder for a Mac, watching through the helper app that already holds the accessibility permission. */
export function createUnixForegroundLadder(
	probe: () => UnixDesktopProbe,
	options: UnixLadderOptions,
): ForegroundLadder {
	return ladderFor(probe, options)
}
