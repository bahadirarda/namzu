import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { uptime } from 'node:os'
import { join } from 'node:path'

import type { BackgroundJobRegistry } from '@namzu/sdk'

import { pidAlive } from '../extensions/proc-start.js'
import { atomicWrite } from '../extensions/store.js'

const folder = (home: string): string => join(home, 'working')

/** For each home, the conversations of this process and how many pieces of work each has. */
const held = new Map<string, Map<string, number>>()

function say(home: string): void {
	const file = join(folder(home), `${process.pid}.json`)
	const conversations = [...(held.get(home)?.keys() ?? [])]
	try {
		if (conversations.length === 0) {
			rmSync(file, { force: true })
			return
		}
		mkdirSync(folder(home), { recursive: true, mode: 0o700 })
		atomicWrite(file, `${JSON.stringify({ conversations })}\n`)
	} catch {
		// A record that cannot be written does not stop the work; the next change tries again.
	}
}

/** Say that this process has work running for a conversation, until the returned call is made. */
export function holdWorking(home: string, conversation: string): () => void {
	let counts = held.get(home)
	if (!counts) {
		counts = new Map()
		held.set(home, counts)
		process.once('exit', () => {
			held.delete(home)
			say(home)
		})
	}
	counts.set(conversation, (counts.get(conversation) ?? 0) + 1)
	say(home)
	let released = false
	return () => {
		if (released) return
		released = true
		const left = (counts.get(conversation) ?? 1) - 1
		if (left > 0) counts.set(conversation, left)
		else counts.delete(conversation)
		say(home)
	}
}

/** Whether this process has work running for a conversation. */
export function workingHere(home: string, conversation: string): boolean {
	return held.get(home)?.has(conversation) === true
}

/** Every job of this registry, whoever started it, is work of the conversation open then. */
export function holdWhileJobsRun(
	registry: BackgroundJobRegistry,
	home: string,
	conversation: () => string,
): void {
	const start = registry.start.bind(registry)
	registry.start = (params) => {
		const of = conversation()
		const job = start(params)
		const release = holdWorking(home, of)
		void registry.waitForExit(job.id).then(release, release)
		return job
	}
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
