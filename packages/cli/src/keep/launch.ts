/** Starts a holder that outlives the process and the terminal that asked for it. */
import { type ChildProcess, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import type { KeptSpec } from './holder.js'
import { ensurePrivateDir } from './paths.js'
import { type KeptRecord, readKeptRecord } from './records.js'

export interface StartKeptOptions extends KeptSpec {
	/** The environment the holder, and so the program in it, starts with. */
	readonly env: NodeJS.ProcessEnv
	/** How Node runs the holder; the built entry by default. */
	readonly holder?: readonly string[]
}

export interface StartedKept {
	readonly record: KeptRecord
	/** The holder process, already let go of. */
	readonly holder: ChildProcess
}

/** The conversation asked for is held already, by a holder that answers. */
export class HeldElsewhere extends Error {
	constructor(
		message: string | undefined,
		/** The one that holds it, when it was found by its conversation rather than by its id. */
		readonly record?: KeptRecord,
	) {
		super(message)
	}
}

export async function startKept(options: StartKeptOptions): Promise<StartedKept> {
	const { env, holder: command, ...spec } = options
	ensurePrivateDir(spec.namzuHome)
	const holder = spawn(
		process.execPath,
		[...(command ?? [fileURLToPath(new URL('../keep-holder.js', import.meta.url))])],
		// A session of its own, so closing this terminal sends it nothing.
		{ detached: true, stdio: ['pipe', 'pipe', 'ignore'], env, cwd: spec.namzuHome },
	)
	const answer = await new Promise<string>((resolve, reject) => {
		let out = ''
		holder.once('error', reject)
		holder.stdout?.setEncoding('utf8')
		holder.stdout?.on('data', (chunk: string) => {
			out += chunk
			if (out.includes('\n')) resolve(out.slice(0, out.indexOf('\n')))
		})
		holder.stdout?.once('end', () => resolve(out))
		holder.stdin?.on('error', () => {})
		holder.stdin?.end(JSON.stringify(spec))
	})
	holder.stdout?.destroy()
	holder.unref()
	let told: { ok?: boolean; id?: string; message?: string; held?: boolean } = {}
	try {
		told = JSON.parse(answer) as typeof told
	} catch {
		/* It ended without saying anything. */
	}
	if (told.held === true) throw new HeldElsewhere(told.message)
	if (told.ok !== true || told.id === undefined)
		throw new Error(told.message ?? 'The process that keeps a conversation did not start.')
	const record = readKeptRecord(spec.namzuHome, told.id)
	if (!record) throw new Error('The conversation ended as it started.')
	return { record, holder }
}
