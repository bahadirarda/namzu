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

/** Ask LaunchServices for just the active bundle. No titles, AX tree, screen or Apple Events. */
async function activeBundle(signal: AbortSignal) {
	const options = { signal, timeout: 400, maxBuffer: 8192, encoding: 'utf8' as const }
	const { stdout } = await run('/usr/bin/lsappinfo', ['front'], options)
	const asn = stdout.trim()
	if (!/^ASN:0x[\da-f]+-0x[\da-f]+:$/iu.test(asn)) return
	const info = await run('/usr/bin/lsappinfo', ['info', '-only', 'bundlepath', asn], options)
	return /^"LSBundlePath"="([^"\r\n]+)"$/u.exec(info.stdout.trim())?.[1]
}

export async function verifyFrontmost(
	bundle: string,
	signal: AbortSignal,
	read = activeBundle,
): Promise<boolean> {
	for (const wait of [0, 40, 80, 160, 240, 320]) {
		signal.throwIfAborted()
		if (wait) await delay(wait, undefined, { signal })
		const current = await read(signal)
		signal.throwIfAborted()
		// LaunchServices can briefly have no active bundle during activation.
		if (current === bundle) return true
	}
	return false
}
