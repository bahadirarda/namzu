/**
 * Who the person at this machine is, to the journal: a random id minted once
 * per installation, and a display name when one was written beside it.
 *
 * A decision taken from an approval card is the person's, and the journal is
 * where an organisation reads who allowed a command. There are no accounts on
 * a single-user machine, so the id is not derived from anything about the
 * person (no user name, no machine name): it is random, lives in the
 * application home next to `identity.json`, and means "the person who uses
 * this installation". The name is optional and only ever read from the same
 * file; nothing here asks for one.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { type ActorRef, type TenantId, asUserId, generateUserId } from '@namzu/sdk'

import { publishPrivateJsonIfAbsent } from './immutable-json.js'

const FILE = 'user.json'

interface UserFile {
	readonly userId: string
	readonly displayName?: string
}

function readUserFile(path: string): UserFile | null {
	try {
		const raw = JSON.parse(readFileSync(path, 'utf8')) as {
			userId?: unknown
			displayName?: unknown
		}
		if (raw && !Array.isArray(raw) && typeof raw.userId === 'string') {
			asUserId(raw.userId)
			const name = typeof raw.displayName === 'string' ? raw.displayName.trim() : ''
			return { userId: raw.userId, ...(name !== '' ? { displayName: name.slice(0, 80) } : {}) }
		}
	} catch {
		// Absent or unreadable: a new one is minted below, or the answer stays the system's.
	}
	return null
}

/**
 * The person's actor for `tenantId`, minting the id the first time. Returns
 * `undefined` when the home cannot be written: the decision is then recorded
 * as before rather than the answer being lost.
 */
export function localUserActor(
	home: string,
	tenantId: TenantId,
): Extract<ActorRef, { kind: 'user' }> | undefined {
	const path = join(home, FILE)
	try {
		let file = readUserFile(path)
		if (file === null) {
			publishPrivateJsonIfAbsent(path, { userId: generateUserId() })
			file = readUserFile(path)
		}
		if (file === null) return undefined
		return {
			kind: 'user',
			userId: asUserId(file.userId),
			tenantId,
			...(file.displayName !== undefined ? { displayName: file.displayName } : {}),
		}
	} catch {
		return undefined
	}
}
