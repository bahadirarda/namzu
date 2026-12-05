import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SnapshotFileStore } from '../main/snapshot-file-store.js'
import { readProviderSnapshot } from './provider-snapshot.js'
import {
	TRANSCRIPT_SNAPSHOT_MESSAGES,
	TRANSCRIPT_SNAPSHOT_MESSAGE_CHARS,
	readTranscriptSnapshot,
} from './transcript-snapshot.js'

it('keeps the last messages of a transcript snapshot, clamped, and refuses a shape that is not one', () => {
	const messages = Array.from({ length: 50 }, (_, index) => ({
		role: index % 2 ? ('assistant' as const) : ('user' as const),
		text: `${index}`.padEnd(TRANSCRIPT_SNAPSHOT_MESSAGE_CHARS + 10, 'x'),
	}))
	const read = readTranscriptSnapshot({
		v: 1,
		sessionId: 's',
		projectId: 'p',
		savedAt: 5,
		messages,
	})
	expect(read?.messages).toHaveLength(TRANSCRIPT_SNAPSHOT_MESSAGES)
	expect(read?.messages[0]?.text).toHaveLength(TRANSCRIPT_SNAPSHOT_MESSAGE_CHARS)
	expect(read?.messages.at(-1)?.text.startsWith('49')).toBe(true)
	expect(readTranscriptSnapshot({ v: 2 })).toBeUndefined()
	expect(
		readTranscriptSnapshot({
			v: 1,
			sessionId: 's',
			projectId: 'p',
			savedAt: 1,
			messages: [{ role: 'tool', text: 'x' }],
		}),
	).toBeUndefined()
})

it('rebuilds a provider snapshot field by field and drops anything it does not know', () => {
	const read = readProviderSnapshot({
		v: 1,
		savedAt: 1,
		view: {
			available: [{ id: 'a', label: 'A', defaultModel: 'm', via: 'sign-in', token: 'sk-secret' }],
			selected: { id: 'a', model: 'm', secret: 'x' },
			checking: true,
		},
	})
	expect(read).toEqual({
		v: 1,
		savedAt: 1,
		view: {
			available: [{ id: 'a', label: 'A', defaultModel: 'm', via: 'sign-in' }],
			selected: { id: 'a', model: 'm' },
		},
	})
	expect(JSON.stringify(read)).not.toContain('secret')
	expect(
		readProviderSnapshot({ v: 1, savedAt: 1, view: { available: [{ id: 1 }] } }),
	).toBeUndefined()
})

it('writes a snapshot file readable only by its owner and reads it back at the next start', () => {
	const folder = mkdtempSync(join(tmpdir(), 'namzu-snapshot-'))
	try {
		const file = join(folder, 'transcript-snapshot.json')
		const store = new SnapshotFileStore(file, readTranscriptSnapshot)
		const value = {
			v: 1,
			sessionId: 's',
			projectId: 'p',
			savedAt: 1,
			messages: [{ role: 'user', text: 'hello' }],
		}
		expect(store.set(value)).toBe(true)
		expect(store.set({ v: 9 })).toBe(false)
		store.flush(true)
		expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(value)
		if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0)
		expect(new SnapshotFileStore(file, readTranscriptSnapshot).get()).toEqual(value)
	} finally {
		rmSync(folder, { recursive: true, force: true })
	}
})
