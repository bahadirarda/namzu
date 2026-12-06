import { readFile } from 'node:fs/promises'
import { CANNOT_SEE_INPUT_LINE } from '../presence/notice.js'
import { hasExecutable, runCommand } from '../util/spawn.js'
import type { UnixDesktopProbe, UnixDesktopReading } from './unix-monitor.js'

type Run = (
	command: string,
	args: readonly string[],
) => Promise<{ readonly exitCode: number; readonly stdout: string }>

const defaultRun: Run = async (command, args) => {
	const result = await runCommand(command, args, { timeoutMs: 2_000 })
	return { exitCode: result.exitCode, stdout: result.stdout.toString('utf8') }
}

/** `xprintidle` and `xssstate -i` print the idle time in milliseconds, alone. */
export function parseIdleMillis(stdout: string): number | undefined {
	const text = stdout.trim()
	if (!/^\d+$/.test(text)) return undefined
	return Number(text)
}

/** `gdbus call ... GetIdletime` answers `(uint64 1234,)`. */
export function parseMutterIdle(stdout: string): number | undefined {
	const match = /\(\s*(?:uint64\s+)?(\d+)\s*,?\s*\)/.exec(stdout.trim())
	return match ? Number(match[1]) : undefined
}

/** `xdotool getmouselocation --shell`. */
export function parseMouseLocation(stdout: string): { x: number; y: number } | undefined {
	const x = /^X=(-?\d+)$/m.exec(stdout)?.[1]
	const y = /^Y=(-?\d+)$/m.exec(stdout)?.[1]
	return x !== undefined && y !== undefined ? { x: Number(x), y: Number(y) } : undefined
}

const MUTTER_IDLE = [
	'call',
	'--session',
	'--dest',
	'org.gnome.Mutter.IdleMonitor',
	'--object-path',
	'/org/gnome/Mutter/IdleMonitor/Core',
	'--method',
	'org.gnome.Mutter.IdleMonitor.GetIdletime',
] as const

export interface LinuxProbeOptions {
	readonly displayServer: 'x11' | 'wayland'
	readonly run?: Run
	readonly has?: (name: string) => Promise<boolean>
	/** The application the person is in, from the accessibility tree, where the display server will not say. */
	readonly activePid?: () => Promise<number | undefined>
	readonly exeOf?: (pid: number) => Promise<string>
}

/** Why the person's input cannot be seen, in one sentence. */
export function cannotSeeInputReason(displayServer: 'x11' | 'wayland'): string {
	return displayServer === 'x11'
		? `${CANNOT_SEE_INPUT_LINE} Install xprintidle (or xssstate) to let it.`
		: `${CANNOT_SEE_INPUT_LINE} This Wayland desktop gives no way to read idle time to a program (GNOME does; others need a compositor that offers it).`
}

/**
 * Reads the person's idle time, front application and pointer on Linux.
 *
 * X11: the XScreenSaver extension, through `xprintidle` or `xssstate`.
 * Wayland: GNOME's idle monitor over D-Bus. Anywhere else the idle time is
 * not readable and `start` throws, which the ladder takes as "cannot see your
 * input" (the action goes, and the person is told once).
 *
 * Escape is not observable without a global key grab, which Namzu does not
 * take on Linux, so `escape` is false and the run's result says so.
 */
export function createLinuxProbe(options: LinuxProbeOptions): UnixDesktopProbe {
	const run = options.run ?? defaultRun
	const probed = new Map<string, Promise<boolean>>()
	const hasRaw = options.has ?? hasExecutable
	const has = (name: string): Promise<boolean> => {
		let found = probed.get(name)
		if (!found) {
			found = hasRaw(name)
			probed.set(name, found)
		}
		return found
	}
	const exeOf =
		options.exeOf ??
		(async (pid: number): Promise<string> =>
			(await readFile(`/proc/${pid}/comm`, 'utf8').catch(() => '')).trim() || 'application')
	let idleSource: 'xprintidle' | 'xssstate' | 'mutter' | undefined
	const tryRun = async (command: string, args: readonly string[]) =>
		run(command, args).catch(() => ({ exitCode: -1, stdout: '' }))

	const readIdle = async (): Promise<number | undefined> => {
		switch (idleSource) {
			case 'xprintidle':
				return parseIdleMillis((await tryRun('xprintidle', [])).stdout)
			case 'xssstate':
				return parseIdleMillis((await tryRun('xssstate', ['-i'])).stdout)
			case 'mutter':
				return parseMutterIdle((await tryRun('gdbus', MUTTER_IDLE)).stdout)
			default:
				return undefined
		}
	}

	return {
		escape: false,
		async start() {
			const sources: NonNullable<typeof idleSource>[] = []
			if (options.displayServer === 'x11') {
				if (await has('xprintidle')) sources.push('xprintidle')
				if (await has('xssstate')) sources.push('xssstate')
			}
			if (await has('gdbus')) sources.push('mutter')
			for (const source of sources) {
				idleSource = source
				if ((await readIdle()) !== undefined) return
			}
			idleSource = undefined
			throw new Error(cannotSeeInputReason(options.displayServer))
		},
		async read(): Promise<UnixDesktopReading> {
			const idleMs = await readIdle()
			if (idleMs === undefined) throw new Error('the idle time could not be read')
			let pid: number | undefined
			if (options.displayServer === 'x11' && (await has('xdotool'))) {
				const out = await tryRun('xdotool', ['getactivewindow', 'getwindowpid'])
				const parsed = out.exitCode === 0 ? parseIdleMillis(out.stdout) : undefined
				if (parsed && parsed > 0) pid = parsed
			}
			if (pid === undefined) pid = await options.activePid?.().catch(() => undefined)
			let cursor: { x: number; y: number } | undefined
			if (options.displayServer === 'x11' && (await has('xdotool'))) {
				const out = await tryRun('xdotool', ['getmouselocation', '--shell'])
				cursor = out.exitCode === 0 ? parseMouseLocation(out.stdout) : undefined
			}
			return {
				idleMs,
				front: pid ? { hwnd: `pid:${pid}`, pid, exe: await exeOf(pid) } : null,
				...(cursor ? { cursor } : {}),
			}
		},
	}
}
