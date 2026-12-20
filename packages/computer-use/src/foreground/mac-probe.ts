import type { MacA11yHost } from '../a11y/macos.js'
import { CANNOT_SEE_INPUT_LINE } from '../presence/notice.js'
import type { UnixDesktopProbe, UnixDesktopReading } from './unix-monitor.js'

/**
 * The person's use of a Mac, read through the helper app: the time since the
 * last real keyboard or mouse event (the system's HID counters, which input
 * posted to one process does not move), the window in front, Escape and the
 * pointer. Needs no permission beyond the ones the helper already holds for
 * the accessibility tree.
 */
export function createMacProbe(host: Pick<MacA11yHost, 'presence'>): UnixDesktopProbe {
	return {
		async start() {
			try {
				await host.presence()
			} catch (error) {
				const why = error instanceof Error ? error.message : String(error)
				throw new Error(`${CANNOT_SEE_INPUT_LINE} (${why})`)
			}
		},
		async read(): Promise<UnixDesktopReading> {
			const p = await host.presence()
			return {
				idleMs: p.idleMs,
				...(p.inputRevision !== undefined ? { inputRevision: p.inputRevision } : {}),
				...(p.actionRevision !== undefined ? { actionRevision: p.actionRevision } : {}),
				escapes: p.escapes,
				front: p.front
					? {
							hwnd: String(p.front.windowId),
							pid: p.front.pid,
							exe: p.front.app,
						}
					: null,
				...(p.cursor ? { cursor: p.cursor } : {}),
			}
		},
	}
}
