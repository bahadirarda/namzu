import { execFile } from 'node:child_process'
import { lstat } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** Only query session status. There is no target name or script input from the user. */
export async function activeDesktop(signal: AbortSignal): Promise<boolean> {
	const query = [
		'ObjC.import("CoreGraphics")',
		'const session = ObjC.castRefToObject($.CGSessionCopyCurrentDictionary())',
		'const flag = key => ObjC.unwrap(session.objectForKey($(key)))',
		'flag("kCGSSessionOnConsoleKey") === true && flag("kCGSessionLoginDoneKey") === true && !flag("CGSSessionScreenIsLocked")',
	].join(';')
	const status = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', query], {
		signal,
		timeout: 1500,
		maxBuffer: 1024,
	}).catch(() => undefined)
	return status?.stdout.trim() === 'true' && !signal.aborted
}

// Read the path from the frontmost application in one observation. There is no
// user input to the script and no need for window titles, AX or screen capture.
const frontmostQuery = [
	'ObjC.import("AppKit")',
	'const app = $.NSWorkspace.sharedWorkspace.frontmostApplication',
	'const url = app.bundleURL',
	'JSON.stringify(app.active && !app.hidden && !app.terminated && url.isFileURL ? {path: ObjC.unwrap(url.path), ready: app.finishedLaunching} : null)',
].join(';')

interface Observation {
	path: string
	ready: boolean
}

async function activeBundle(signal: AbortSignal): Promise<Observation | undefined> {
	try {
		const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', frontmostQuery], {
			signal,
			timeout: 600,
			maxBuffer: 8192,
		})
		const observation: Partial<Observation> | null = JSON.parse(stdout)
		if (typeof observation?.path === 'string' && typeof observation.ready === 'boolean')
			return { path: observation.path, ready: observation.ready }
		return
	} catch (error) {
		// A slow query or a gap between active applications can leave this
		// sample empty. A missing or inaccessible executable won't recover.
		const code = (error as NodeJS.ErrnoException).code
		if (code === 'ENOENT' || code === 'EACCES') throw error
		return
	}
}

// The Data volume and its public path can address the same directory. A
// spelling match only permits an identity check, never an activation receipt.
function spelling(path: string) {
	return path
		.normalize('NFC')
		.toLowerCase()
		.replace(/^\/system\/volumes\/data(?=\/)/u, '')
}

async function sameDirectory(expected: string, actual: string) {
	if (spelling(expected) !== spelling(actual)) return false
	try {
		const [a, b] = await Promise.all([
			lstat(expected, { bigint: true }),
			lstat(actual, { bigint: true }),
		])
		return a.isDirectory() && b.isDirectory() && a.dev === b.dev && a.ino === b.ino
	} catch {
		return false
	}
}

export async function verifyFrontmost(
	bundle: string,
	signal: AbortSignal,
	read = activeBundle,
): Promise<boolean> {
	// Sample immediately for a running app and allow a cold launch to settle.
	// Use offsets from the press so slow reads don't pile up or extend the wait.
	const start = performance.now()
	const grace = 5200
	let launching = false
	for (const offset of [0, 40, 120, 280, 520, 840, 1400, 2000, 2800, 3600, 4400, grace]) {
		signal.throwIfAborted()
		// One more observation only for the target actually starting in front.
		if (offset === grace && !launching) break
		if (offset) {
			const wait = start + offset - performance.now()
			if (wait < 0) continue
			if (wait > 0) await delay(wait, undefined, { signal })
		}
		const current = await read(signal)
		signal.throwIfAborted()
		launching = false
		if (!current) continue
		if (current.path !== bundle) {
			const same = await sameDirectory(bundle, current.path)
			signal.throwIfAborted()
			if (!same) continue
		}
		if (current.ready) return true
		launching = true
	}
	return false
}
