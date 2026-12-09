import { randomUUID } from 'node:crypto'
import {
	closeSync,
	fsyncSync,
	linkSync,
	mkdirSync,
	openSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs'
import { platform } from 'node:os'
import { basename, dirname, join } from 'node:path'

import {
	assertRealCredentialFolder,
	credentialWorkFolder,
	restrictToOwner,
} from '../providers/credential-store.js'

/**
 * Publish a complete private JSON record only if its canonical name is absent.
 * Concurrent creators must read that name afterwards to obtain the winner.
 *
 * Exclusive creation of the canonical file would expose an empty/partial JSON
 * record to readers. Rename would overwrite another creator's identity. A
 * same-directory hard link provides both complete publication and one winner.
 */
export function publishPrivateJsonIfAbsent(path: string, value: unknown): void {
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
	// Windows hands a new file the creator token's default list, which can name the
	// Administrators group, when its folder has nothing to inherit. So the candidate is made in the
	// small private `secrets` folder, which is proved, and linked to its name in the home: the
	// file keeps its own private list. Never prove the home itself: Windows would rewrite the
	// access list of everything below it, which can outlast the time the proof is given.
	let workFolder = dirname(path)
	if (platform() === 'win32') {
		workFolder = credentialWorkFolder(path)
		mkdirSync(workFolder, { recursive: true, mode: 0o700 })
		// A link in place of the folder would send the candidate, and the proof, elsewhere.
		assertRealCredentialFolder(workFolder)
		restrictToOwner(workFolder)
	}
	const candidate = join(workFolder, `${basename(path)}.candidate.${randomUUID()}`)
	const descriptor = openSync(candidate, 'wx', 0o600)
	try {
		try {
			writeFileSync(descriptor, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
			fsyncSync(descriptor)
		} finally {
			closeSync(descriptor)
		}
		restrictToOwner(candidate)
		try {
			linkSync(candidate, path)
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
		}
	} finally {
		unlinkSync(candidate)
	}
}
