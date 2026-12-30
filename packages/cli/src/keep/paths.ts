/**
 * Where a kept conversation's files are: its record in `<namzu home>/running` and its socket in a
 * folder only this user can enter.
 */
import { chmodSync, lstatSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const PRIVATE_DIR_MODE = 0o700

export function keptRecordsDir(namzuHome: string): string {
	return join(namzuHome, 'running')
}

/** Make `path` a folder of this user's alone, or throw when it cannot be one. */
export function ensurePrivateDir(path: string): void {
	mkdirSync(path, { recursive: true, mode: PRIVATE_DIR_MODE })
	const entry = lstatSync(path)
	if (!entry.isDirectory()) throw new Error(`${path} is not a folder.`)
	const uid = process.getuid?.()
	if (uid !== undefined && entry.uid !== uid) throw new Error(`${path} belongs to another user.`)
	chmodSync(path, PRIVATE_DIR_MODE)
}

/** Whether the folder a socket is in is still this user's alone, so it is safe to talk to. */
export function privateSocket(address: string): boolean {
	try {
		const entry = lstatSync(dirname(address))
		const uid = process.getuid?.()
		return (
			entry.isDirectory() && (uid === undefined || entry.uid === uid) && (entry.mode & 0o077) === 0
		)
	} catch {
		return false
	}
}

/** Whether a socket address fits what the system can bind, its closing byte included. */
export function socketAddressFits(
	address: string,
	platform: NodeJS.Platform = process.platform,
): boolean {
	return Buffer.byteLength(address) < (platform === 'darwin' ? 104 : 108)
}

/**
 * The addresses to try for a socket, best first. The Namzu home comes first because the system
 * does not clear it when a person signs out; the last one is short enough for any machine.
 */
export function socketAddresses(
	namzuHome: string,
	id: string,
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform = process.platform,
): string[] {
	const user = `namzu-${process.getuid?.() ?? 'user'}`
	const folders = [
		join(namzuHome, 'run'),
		...(env.XDG_RUNTIME_DIR ? [join(env.XDG_RUNTIME_DIR, 'namzu')] : []),
		join(env.TMPDIR || tmpdir(), user),
		join('/tmp', user),
	]
	return folders
		.map((folder) => join(folder, `keep-${id}.sock`))
		.filter((address) => socketAddressFits(address, platform))
}

/**
 * Remove the socket a gone holder left. A record is only a file: what it names is removed only
 * when it is a socket where the holder of that id would have put one.
 */
export function removeStaleSocket(
	namzuHome: string,
	id: string,
	address: string,
	env: NodeJS.ProcessEnv,
): void {
	if (!socketAddresses(namzuHome, id, env).includes(address)) return
	try {
		if (lstatSync(address).isSocket()) rmSync(address, { force: true })
	} catch {
		/* Not there. */
	}
}
