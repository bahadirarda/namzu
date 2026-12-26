/**
 * What the computer says about movement, read once after the screen is up and
 * only when the person has not chosen (`tui.reducedMotion`):
 *
 * - its "reduce motion" setting, every launch; it is followed for that run and
 *   never saved;
 * - whether a screen reader is running, until that has been answered once; a
 *   yes is saved as `tui.reducedMotion: true`.
 *
 * Each question is one of the system's own tools. A computer that cannot answer
 * changes nothing.
 */

import { execFile } from 'node:child_process'
import { editUserConfigDocument } from '../config/user-config.js'
import { readHintCount, writeHintCount } from './hint-counts.js'
import { motionChosen, setReducedMotion } from './motion.js'

/** Kept beside the one-time hints: the screen reader question has had its answer. */
const PROBED = 'screenReaderProbe'
/** Nothing waits for these; the limit only keeps a stuck tool from being left behind. */
const TOOL_TIMEOUT_MS = 5_000

export interface SystemAnswer {
	/** `undefined` where the computer did not say. */
	readonly reducedMotion?: boolean | undefined
	readonly screenReader?: boolean | undefined
}

export interface SystemHost {
	readonly platform?: NodeJS.Platform
	/** Run a tool with these arguments; its output, or `undefined` when it failed. */
	readonly run?: (command: string, args: readonly string[]) => Promise<string | undefined>
	/** False once the screen reader has been answered for: where it is its own query, it is left out. */
	readonly reader?: boolean
}

const MAC_SCRIPT = `ObjC.import('AppKit')
const workspace = $.NSWorkspace.sharedWorkspace
JSON.stringify([!!workspace.accessibilityDisplayShouldReduceMotion, !!workspace.voiceOverEnabled])`

// SPI_GETCLIENTAREAANIMATION and SPI_GETSCREENREADER.
const WINDOWS_SCRIPT = [
	"$ErrorActionPreference = 'Stop'",
	`$native = Add-Type -PassThru -Namespace Namzu -Name Motion -MemberDefinition '[DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint action, uint param, ref int value, uint flags);'`,
	'$animation = 1; $reader = 0',
	'$a = $native::SystemParametersInfo(0x1042, 0, [ref]$animation, 0)',
	'$r = $native::SystemParametersInfo(0x46, 0, [ref]$reader, 0)',
	'ConvertTo-Json -Compress @($(if ($a) { $animation -eq 0 } else { $null }), $(if ($r) { $reader -ne 0 } else { $null }))',
].join('; ')

const PORTAL = [
	'call',
	'--session',
	'--dest',
	'org.freedesktop.portal.Desktop',
	'--object-path',
	'/org/freedesktop/portal/desktop',
	'--method',
	'org.freedesktop.portal.Settings.ReadOne',
	'org.freedesktop.appearance',
	'reduced-motion',
]

const a11yStatus = (property: string): string[] => [
	'call',
	'--session',
	'--dest',
	'org.a11y.Bus',
	'--object-path',
	'/org/a11y/bus',
	'--method',
	'org.freedesktop.DBus.Properties.Get',
	'org.a11y.Status',
	property,
]

function runTool(command: string, args: readonly string[]): Promise<string | undefined> {
	return new Promise((resolve) => {
		try {
			const child = execFile(
				command,
				[...args],
				{ timeout: TOOL_TIMEOUT_MS, windowsHide: true },
				(error, stdout) => resolve(error ? undefined : String(stdout)),
			)
			child.unref()
		} catch {
			resolve(undefined)
		}
	})
}

/** A pair of answers printed as a JSON array. */
function pair(output: string | undefined): SystemAnswer {
	try {
		const [motion, reader] = JSON.parse(output?.trim() ?? '') as unknown[]
		return {
			reducedMotion: typeof motion === 'boolean' ? motion : undefined,
			screenReader: typeof reader === 'boolean' ? reader : undefined,
		}
	} catch {
		return {}
	}
}

export async function askSystem(host: SystemHost = {}): Promise<SystemAnswer> {
	const platform = host.platform ?? process.platform
	const run = host.run ?? runTool
	if (platform === 'darwin')
		return pair(await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_SCRIPT]))
	if (platform === 'win32')
		return pair(
			await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_SCRIPT]),
		)
	if (platform !== 'linux') return {}
	const [motion, reader] = await Promise.all([
		run('gdbus', PORTAL),
		host.reader === false
			? undefined
			: run('gdbus', a11yStatus('ScreenReaderEnabled')).then(
					// Older buses know only whether assistive tools are on.
					(output) => output ?? run('gdbus', a11yStatus('IsEnabled')),
				),
	])
	return {
		// The portal answers 1 for "reduce"; any other number is no preference.
		reducedMotion: motion === undefined ? undefined : /uint32 1\b/.test(motion),
		screenReader: reader === undefined ? undefined : /<true>/.test(reader),
	}
}

/** Follow the computer's answer, for a person who has not chosen. */
export async function followSystemMotion(
	chosen: boolean | undefined,
	host: SystemHost & { readonly home?: string } = {},
): Promise<void> {
	if (chosen !== undefined) return
	// The screen reader is asked about until it has answered once, and never after.
	const probed = readHintCount(PROBED, host.home) > 0
	const answer = await askSystem({ ...host, reader: !probed })
	// `/config motion` while the computer was answering is the later word.
	if (motionChosen()) return
	if (answer.reducedMotion === true) setReducedMotion(true)
	if (probed || answer.screenReader === undefined) return
	if (answer.screenReader) {
		setReducedMotion(true)
		try {
			editUserConfigDocument(
				(doc) => {
					if (!doc.hasIn(['tui', 'reducedMotion'])) doc.setIn(['tui', 'reducedMotion'], true)
				},
				host.home === undefined ? {} : { home: host.home },
			)
		} catch {
			// Not saved: this run stays still, and the next launch asks again.
			return
		}
	}
	writeHintCount(PROBED, 1, host.home)
}
