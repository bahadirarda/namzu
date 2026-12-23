/**
 * Which conversations a running Namzu has background work for. A command left running belongs to
 * a conversation long after its reply ended and its writer lease was let go, so another Namzu has
 * no other way to know the conversation is still in use. One file per process.
 */

import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { uptime } from 'node:os'
import { join } from 'node:path'

import { pidAlive } from '../extensions/proc-start.js'
import { atomicWrite } from '../extensions/store.js'

const folder = (home: string): string => join(home, 'working')

/** Say which conversations this process has work running for; none takes the record away. */
export function sayWorkingOn(home: string, conversations: readonly string[]): void {
	const file = join(folder(home), `${process.pid}.json`)
	if (conversations.length === 0) {
		rmSync(file, { force: true })
		return
	}
	mkdirSync(folder(home), { recursive: true, mode: 0o700 })
	atomicWrite(file, `${JSON.stringify({ conversations })}\n`)
}

/** Conversations other live processes have work running for. */
export function workingElsewhere(home: string): Set<string> {
	const found = new Set<string>()
	let names: string[]
	try {
		names = readdirSync(folder(home))
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return found
		throw error
	}
	// A record from before the computer started is of a process that is gone, whoever has its id now.
	const started = Date.now() - uptime() * 1000
	for (const name of names) {
		const pid = Number(/^(\d+)\.json$/.exec(name)?.[1])
		if (!pid || pid === process.pid || !pidAlive(pid)) continue
		const file = join(folder(home), name)
		try {
			if (statSync(file).mtimeMs < started) continue
			const { conversations } = JSON.parse(readFileSync(file, 'utf8')) as {
				conversations?: unknown
			}
			if (Array.isArray(conversations))
				for (const id of conversations) if (typeof id === 'string') found.add(id)
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
		}
	}
	return found
}
