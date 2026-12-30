/**
 * The holder as a process of its own (`launch.ts` starts it). It reads what to hold from its
 * standard input, answers one line on its standard output and lives until the program it holds ends.
 */
import { text } from 'node:stream/consumers'

import { CLI_VERSION } from '../version.js'
import { AlreadyHeld, type KeptSpec, startHolder } from './holder.js'

const answer = (value: unknown): Promise<void> =>
	new Promise((resolve) => {
		process.stdout.on('error', () => resolve())
		process.stdout.end(`${JSON.stringify(value)}\n`, () => resolve())
	})

// The terminal it was started from may close: that is what it is here to outlive.
process.on('SIGHUP', () => {})
process.on('SIGINT', () => {})

try {
	const spec = JSON.parse(await text(process.stdin)) as KeptSpec
	const holder = await startHolder(spec, process.env, CLI_VERSION)
	process.on('SIGTERM', () => holder.stop())
	await answer({ ok: true, id: holder.record.id })
	await holder.done
	process.exit(0)
} catch (error) {
	await answer({
		ok: false,
		message: error instanceof Error ? error.message : String(error),
		...(error instanceof AlreadyHeld ? { held: true } : {}),
	})
	process.exit(1)
}
