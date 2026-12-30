/**
 * What opening a kept conversation does with each way the showing of it can end, and what the list
 * does with a record beside it. The holder is stood in for; its own side is in `kept.test.ts`.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AttachDeps } from '../attach.js'
import { type KeptRecord, readKeptRecord, writeKeptRecord } from '../records.js'
import type { ViewOutcome } from '../viewer.js'

const holder = vi.hoisted(() => ({
	/** What showing it comes to, in turn. */
	outcomes: [] as ViewOutcome[],
	shown: 0,
	started: 0,
	probe: 'alive' as 'alive' | 'gone' | 'silent',
	stop: 'stopped' as 'stopped' | 'silent' | 'gone',
	/** Run as a record is asked about. */
	onProbe: undefined as (() => void) | undefined,
}))

vi.mock('../viewer.js', () => ({
	viewKept: async () => {
		holder.shown++
		return holder.outcomes.shift() ?? { kind: 'detached' }
	},
}))
vi.mock('../start.js', () => ({
	keep: async (request: { id: string }) => {
		holder.started++
		return { ...record(), id: request.id }
	},
}))
vi.mock('../client.js', () => ({
	probeKept: async () => {
		holder.onProbe?.()
		return holder.probe
	},
	stopKept: async () => holder.stop,
	sayToKept: async () => true,
}))

const { attachKept } = await import('../attach.js')
const { listKept, resolveKept, runningKeptFor } = await import('../list.js')
const { keptSource } = await import('../rows.js')

let home = ''
let out = ''

function record(over: Partial<KeptRecord> = {}): KeptRecord {
	return {
		v: 1,
		kind: 'kept',
		id: 'ab12cd34',
		cliVersion: '1.0.0',
		conversationId: 'c1',
		folder: home,
		address: join(home, 'run', 'keep-ab12cd34.sock'),
		token: '0'.repeat(64),
		holderPid: 1,
		startedAt: new Date().toISOString(),
		state: 'idle',
		...over,
	}
}

const deps = (): AttachDeps => {
	const stream = {
		isTTY: true,
		columns: 80,
		rows: 24,
		write: (text: string) => {
			out += text
			return true
		},
	}
	return {
		stdin: stream as unknown as NodeJS.ReadStream,
		stdout: stream as unknown as NodeJS.WriteStream,
		stderr: stream,
		env: {},
		namzuHome: home,
		entry: 'bin.js',
	}
}

const live = (over: Partial<KeptRecord> = {}) => {
	const written = record(over)
	writeKeptRecord(home, written)
	return { record: written, live: true }
}

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'nk-attach-'))
	out = ''
	Object.assign(holder, {
		outcomes: [],
		shown: 0,
		started: 0,
		probe: 'alive',
		stop: 'stopped',
		onProbe: undefined,
	})
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

describe('opening a kept conversation', () => {
	it('starts it again when it was ended for being idle as the terminal arrived', async () => {
		holder.outcomes = [{ kind: 'ended', code: 0, signal: 0, stopped: false, retired: true }]

		expect(await attachKept(live(), deps())).toBe(0)

		expect(holder.started).toBe(1)
		expect(holder.shown).toBe(2)
	})

	it('restarts an idle one of another version, and says so', async () => {
		holder.outcomes = [{ kind: 'other-version', cliVersion: '9.9.9' }]

		expect(await attachKept(live(), deps())).toBe(0)

		expect(out).toContain('on this version of Namzu so you can attach')
		expect(holder.started).toBe(1)
	})

	it('leaves a busy one of another version alone', async () => {
		holder.outcomes = [{ kind: 'other-version', cliVersion: '9.9.9' }]

		expect(await attachKept(live({ state: 'working' }), deps())).toBe(1)

		expect(out).toContain('namzu stop ab12cd34')
		expect(holder.started).toBe(0)
	})

	it('opens a broken connection again while the program goes on, a few times', async () => {
		holder.outcomes = [{ kind: 'lost' }, { kind: 'lost' }, { kind: 'lost' }, { kind: 'lost' }]

		expect(await attachKept(live(), deps())).toBe(1)

		expect(holder.shown).toBe(4)
		expect(out).toContain('Lost the connection to ab12cd34.')
	})
})

describe('the list beside it', () => {
	it('keeps what a holder that took the id meanwhile wrote', async () => {
		writeKeptRecord(home, record())
		holder.probe = 'gone'
		holder.onProbe = () => writeKeptRecord(home, record({ token: '1'.repeat(64) }))

		const found = await listKept(home)

		expect(found).toMatchObject([{ live: true, record: { token: '1'.repeat(64) } }])
		expect(readKeptRecord(home, 'ab12cd34')?.state).toBe('idle')
	})

	it('drops what an ended holder left once its conversation is opened from elsewhere', async () => {
		writeKeptRecord(home, record({ state: 'done' }))

		expect(await runningKeptFor(home, 'c1')).toBeUndefined()

		expect(readKeptRecord(home, 'ab12cd34')).toBeUndefined()
	})

	it('reads a whole id that is gone as no other conversation', () => {
		const named = { record: record({ name: 'deadbeef work' }), live: true }

		expect(resolveKept([named], 'deadbeef')).toHaveProperty('problem')
		expect(resolveKept([named], 'deadbee')).toEqual({ kept: named })
	})

	it('does not report a stop that the holder did not make', async () => {
		writeKeptRecord(home, record({ state: 'working' }))
		holder.stop = 'silent'

		await expect(keptSource(home).stop('ab12cd34')).rejects.toThrow('was not stopped')
		await expect(keptSource(home).forget('ab12cd34')).rejects.toThrow()

		expect(readKeptRecord(home, 'ab12cd34')).toBeDefined()
	})
})
