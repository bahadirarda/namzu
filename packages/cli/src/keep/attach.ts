/** Shows a kept conversation in this terminal, starting it again first when it had ended. */
import { statSync } from 'node:fs'

import { probeKept, stopKept } from './client.js'
import { HeldElsewhere } from './launch.js'
import { type Kept, keptName } from './list.js'
import { type KeptRecord, readKeptRecord, removeKeptRecord } from './records.js'
import { detachedLine, endedLine, otherVersionLine, restartingLine } from './said.js'
import { keep } from './start.js'
import { type ViewerTerminal, viewKept } from './viewer.js'

export interface AttachDeps extends ViewerTerminal {
	readonly stderr: { write(text: string): unknown }
	readonly env: NodeJS.ProcessEnv
	readonly namzuHome: string
	readonly entry: string
}

/** The exit code of `namzu attach`. */
export async function attachKept(kept: Kept, deps: AttachDeps): Promise<number> {
	if (!deps.stdin.isTTY || !deps.stdout.isTTY) {
		deps.stderr.write('namzu attach needs an interactive terminal.\n')
		return 1
	}
	let { record, live } = kept
	let restarted = false
	let dropped = 0
	for (;;) {
		if (!live) {
			const started = await startAgain(record, deps)
			if (!started) return 1
			record = started
			live = true
		}
		const outcome = await viewKept(record, deps)
		switch (outcome.kind) {
			case 'ended':
				// Ended for being idle just as this terminal came: it is started again.
				if (outcome.retired) {
					record = readKeptRecord(deps.namzuHome, record.id) ?? record
					live = false
					continue
				}
				// A leave of its own (`/exit`) says nothing more than it did.
				if (outcome.stopped || outcome.signal || outcome.code)
					deps.stderr.write(
						endedLine(
							record.id,
							outcome.stopped,
							readKeptRecord(deps.namzuHome, record.id)?.conversationId !== undefined,
						),
					)
				return outcome.signal ? 1 : outcome.code
			case 'detached':
				deps.stdout.write(detachedLine(record.id))
				return 0
			case 'signal':
				return 0
			case 'other-version': {
				// One with nothing to do is ended and resumed here; a busy one is left alone.
				const now = readKeptRecord(deps.namzuHome, record.id) ?? record
				if (!restarted && now.state === 'idle' && (await stopKept(now)) === 'stopped') {
					deps.stdout.write(restartingLine(keptName(now)))
					record = readKeptRecord(deps.namzuHome, record.id) ?? {
						...now,
						conversationId: undefined,
					}
					live = false
					restarted = true
					continue
				}
				deps.stderr.write(otherVersionLine(record.id, outcome.cliVersion, record.conversationId))
				return 1
			}
			default:
				// A connection that broke while the program goes on is opened again.
				if (outcome.kind === 'lost' && ++dropped <= 3 && (await probeKept(record)) === 'alive')
					continue
				deps.stderr.write(
					`Lost the connection to ${record.id}. namzu agents shows whether it is still running.\n`,
				)
				return 1
		}
	}
}

/** Starts an ended one again under its own id, or says why it cannot be. */
async function startAgain(record: KeptRecord, deps: AttachDeps): Promise<KeptRecord | undefined> {
	const { conversationId } = record
	if (!conversationId) {
		deps.stderr.write(`${record.id} ended before anything was saved.\n`)
		removeKeptRecord(deps.namzuHome, record.id)
		return undefined
	}
	let folder = false
	try {
		folder = statSync(record.folder).isDirectory()
	} catch {
		// Said below.
	}
	if (!folder) {
		deps.stderr.write(`Could not resume ${record.id}: its folder ${record.folder} is not there.\n`)
		return undefined
	}
	deps.stdout.write(`Resuming ${keptName(record)}\n`)
	try {
		return await keep({
			namzuHome: deps.namzuHome,
			entry: deps.entry,
			options: record.args ?? [],
			conversationId,
			cwd: record.folder,
			env: deps.env,
			cols: deps.stdout.columns || 80,
			rows: deps.stdout.rows || 24,
			id: record.id,
		})
	} catch (error) {
		// Another attach started it first: that one is shown.
		if (!(error instanceof HeldElsewhere)) throw error
		const running = error.record ?? readKeptRecord(deps.namzuHome, record.id)
		if (!running) throw error
		return running
	}
}
