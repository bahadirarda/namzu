import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { generateMachineName } from '@namzu/sdk'

/**
 * The made-up name this machine goes by on your Namzu network until the person types their own,
 * for example `quiet-harbor`. It is made once, on first use, and kept in the Namzu home, so it
 * never changes by itself and says nothing about the computer or its owner: the host name often
 * carries a person's name, so it is not used.
 */
export const MACHINE_NAME_FILE = 'machine-name.json'

const MAX_NAME_LENGTH = 40

function pathFor(home: string): string {
	return join(home, 'network', MACHINE_NAME_FILE)
}

function readName(path: string): string | undefined {
	try {
		const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
		if (typeof parsed !== 'object' || parsed === null) return undefined
		const record = parsed as { v?: unknown; name?: unknown }
		if (record.v !== 1 || typeof record.name !== 'string') return undefined
		const name = record.name.trim()
		return name.length > 0 && Array.from(name).length <= MAX_NAME_LENGTH ? name : undefined
	} catch {
		return undefined
	}
}

/**
 * The generated name kept in `home`, made and saved when there is none. Two terminals starting
 * together end up with the same name: the file is created exclusively and the loser reads it.
 * `random` is for tests.
 */
export function ensureMachineName(home: string, random?: () => string): string {
	const path = pathFor(home)
	const existing = readName(path)
	if (existing) return existing
	const name = (random ?? generateMachineName)()
	try {
		mkdirSync(join(home, 'network'), { recursive: true, mode: 0o700 })
		writeFileSync(path, `${JSON.stringify({ v: 1, name }, null, 2)}\n`, {
			flag: 'wx',
			mode: 0o600,
		})
		return name
	} catch {
		// Another terminal made it first, or the home cannot be written: use theirs, else this one for now.
		return readName(path) ?? name
	}
}
