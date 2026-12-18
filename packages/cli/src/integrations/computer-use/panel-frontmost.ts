import { execFile } from 'node:child_process'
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
	'JSON.stringify(ObjC.unwrap(app.bundleURL.path) || null)',
].join(';')

async function activeBundle(signal: AbortSignal): Promise<string | undefined> {
	try {
		const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', frontmostQuery], {
			signal,
			timeout: 600,
			maxBuffer: 8192,
		})
		const path: unknown = JSON.parse(stdout)
		return typeof path === 'string' ? path : undefined
	} catch (error) {
		// A slow query or a gap between active applications can leave this
		// sample empty. A missing or inaccessible executable won't recover.
		const code = (error as NodeJS.ErrnoException).code
		if (code === 'ENOENT' || code === 'EACCES') throw error
		return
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
	for (const offset of [0, 40, 120, 280, 520, 840, 1400, 2000, 2800, 3600, 4400]) {
		signal.throwIfAborted()
		if (offset) {
			const wait = start + offset - performance.now()
			if (wait < 0) continue
			if (wait > 0) await delay(wait, undefined, { signal })
		}
		const current = await read(signal)
		signal.throwIfAborted()
		if (current === bundle) return true
	}
	return false
}
