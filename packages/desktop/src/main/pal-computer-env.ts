import { join, win32 } from 'node:path'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'

/**
 * The environment a Pal computer needs from Desktop. On Windows the computer runs on the Linux
 * container support Windows ships, unless the person already chose an engine; when the installer
 * carried the Pal computer's manifest, the runtime is told where it is (the archive it names is
 * downloaded on first use, or lies beside it in an older installer). A folder inherited from another
 * version of this install (an update hand-over passed it on) is replaced by this version's own; a
 * person's own value, outside this install, stays. Off Windows nothing is set, so Docker
 * stays the default and today's help stays as it is.
 */
/** `<install>\\app-<version>` of a path, split into the install folder and the version folder. */
function appFolderOf(path: string): { install: string; app: string } | undefined {
	const match = /^(.*?)[\\/](app-[^\\/]+)(?:[\\/]|$)/i.exec(path)
	if (!match) return undefined
	return { install: (match[1] ?? '').toLowerCase(), app: (match[2] ?? '').toLowerCase() }
}

/**
 * Whether `inherited` points into another version's folder of the install this app runs from. An
 * app started by an update hand-over inherits its parent's environment, and the parent's image
 * folder (and the image the release then dropped) is not this version's.
 */
export function isOtherVersionFolder(inherited: string, resourcesPath: string): boolean {
	const own = appFolderOf(resourcesPath)
	const theirs = appFolderOf(inherited)
	return (
		own !== undefined &&
		theirs !== undefined &&
		own.install === theirs.install &&
		own.app !== theirs.app
	)
}

export function palComputerEnvironment(options: {
	platform: NodeJS.Platform
	env: NodeJS.ProcessEnv
	resourcesPath: string
	exists: (path: string) => boolean
}): Record<string, string> {
	if (options.platform !== 'win32') return {}
	const added: Record<string, string> = {}
	if (options.env.NAMZU_PAL_COMPUTER_ENGINE === undefined) added.NAMZU_PAL_COMPUTER_ENGINE = 'wslc'
	const engine = options.env.NAMZU_PAL_COMPUTER_ENGINE ?? added.NAMZU_PAL_COMPUTER_ENGINE
	const folder = join(options.resourcesPath, 'pal-computer')
	if (
		engine === 'wslc' &&
		(options.env.NAMZU_PAL_COMPUTER_BUNDLE === undefined ||
			isOtherVersionFolder(options.env.NAMZU_PAL_COMPUTER_BUNDLE, options.resourcesPath)) &&
		options.exists(join(folder, 'manifest.json'))
	)
		added.NAMZU_PAL_COMPUTER_BUNDLE = folder
	return added
}

/**
 * Whether this launch is a person's own app. An installed Namzu runs from its default profile folder;
 * a trial or end-to-end run names its own with `--user-data-dir`, and only such a run may use the
 * `NAMZU_E2E_*` overrides, even from a packaged build.
 */
export function isEverydayLaunch(packaged: boolean, argv: readonly string[]): boolean {
	return packaged && !argv.some((arg) => arg.startsWith('--user-data-dir='))
}

/** How long no Pal computer has to run before the Linux machine is shut down. */
export const PAL_COMPUTER_IDLE_MS = 10 * 60 * 1000

export interface PalComputerSetupSettings {
	/** Whether Desktop drives `namzu computer` at all. */
	enabled: boolean
	idleMs: number
}

/**
 * Setup is Desktop's job only where the engine is the Windows one. `NAMZU_E2E_PAL_COMPUTER_SETUP`
 * lets an end-to-end run stand in for Windows with a scripted CLI, and
 * `NAMZU_E2E_PAL_COMPUTER_IDLE_MS` shortens the idle delay for such a run; nothing else may.
 */
export function palComputerSetupSettings(
	platform: NodeJS.Platform,
	env: NodeJS.ProcessEnv,
	packaged = false,
): PalComputerSetupSettings {
	// A person's own app ignores the end-to-end overrides (see `isEverydayLaunch`).
	const e2e = !packaged && env.NAMZU_E2E_PAL_COMPUTER_SETUP === '1'
	const override = packaged ? Number.NaN : Number(env.NAMZU_E2E_PAL_COMPUTER_IDLE_MS)
	return {
		enabled: e2e || (platform === 'win32' && env.NAMZU_PAL_COMPUTER_ENGINE === 'wslc'),
		idleMs:
			Number.isFinite(override) && override >= 1000 && env.NAMZU_E2E_PAL_COMPUTER_IDLE_MS
				? override
				: PAL_COMPUTER_IDLE_MS,
	}
}

/**
 * Where setup keeps what it downloaded and recorded: the folder `@namzu/sandbox` writes. It is made by
 * the first step of a setup that changes something, and never by a check.
 */
export function palComputerSetupFolder(
	platform: NodeJS.Platform,
	env: NodeJS.ProcessEnv,
	home: string,
): string {
	return platform === 'win32'
		? win32.join(env.LOCALAPPDATA ?? win32.join(home, 'AppData', 'Local'), 'Namzu', 'setup')
		: join(home, '.namzu', 'setup')
}

/** The name of a Pal's own folder in the Namzu home; it stays when the Pal is deleted. */
const PAL_FOLDER = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/**
 * Whether this PC has, had or may get a Pal computer. One needs a Pal to belong to and, unless an
 * image was added by hand, a setup that ran: a PC with neither has no Linux machine of ours to stop.
 * Two looks at a folder's names, no program started; a folder that cannot be read counts as one
 * that holds something.
 */
export function palComputerMayExist(options: {
	setupFolder: string
	/** `<Namzu home>/pals`. */
	palsFolder: string
	exists: (path: string) => boolean
	names: (path: string) => string[]
}): boolean {
	if (options.exists(options.setupFolder)) return true
	try {
		return options.names(options.palsFolder).some((name) => PAL_FOLDER.test(name))
	} catch (error) {
		return (error as NodeJS.ErrnoException).code !== 'ENOENT'
	}
}

/** The flag Windows starts Namzu with at the next sign-in to go on with setup. */
export const CONTINUE_SETUP_FLAG = '--continue-pal-computer-setup'

export function continueSetupCommand(executable: string): string {
	return `"${executable}" ${CONTINUE_SETUP_FLAG}`
}

/** The command that restarts Windows; run only when the person pressed "Restart now". */
export function restartCommand(
	platform: NodeJS.Platform,
): { program: string; args: string[] } | undefined {
	return platform === 'win32' ? { program: 'shutdown.exe', args: ['/r', '/t', '0'] } : undefined
}

export interface RestartHost {
	platform: NodeJS.Platform
	/** Whether setup is waiting for a restart: the only time "Restart now" does anything. */
	due: boolean
	spawn: (
		program: string,
		args: string[],
		options: { detached: true; stdio: 'ignore'; windowsHide: true },
	) => {
		once(event: 'error', listener: (error: Error) => void): unknown
		unref(): unknown
	}
	/** Called when the restart command could not start. */
	onError: (error: Error) => void
}

/** The handler behind "Restart now". Never runs unless the person pressed it and a restart is due. */
export function restartPc(host: RestartHost): void {
	const restart = restartCommand(host.platform)
	if (!restart || !host.due)
		throw new ExpectedHostAnswer('Windows does not need a restart for Pal computers right now.')
	let child: ReturnType<RestartHost['spawn']>
	try {
		child = host.spawn(restart.program, restart.args, {
			detached: true,
			stdio: 'ignore',
			windowsHide: true,
		})
	} catch (error) {
		host.onError(error instanceof Error ? error : new Error(String(error)))
		throw new ExpectedHostAnswer(
			'Windows could not be restarted from here. Restart it yourself from the Start menu.',
		)
	}
	// A command that cannot start must not crash the app; the person restarts from the Start menu.
	child.once('error', host.onError)
	child.unref()
}
