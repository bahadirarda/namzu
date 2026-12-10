import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateSessionId } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import type { ThreadEntry } from './scheduler.js'
import { fileThreadStore, readThreadEntry, threadsFileFor } from './store.js'

let root: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-threads-store-'))
})
afterEach(() => removeTempDir(root))

const entry = (name: string, extra: Partial<ThreadEntry> = {}): ThreadEntry => ({
	name,
	title: name,
	projectId: 'p1',
	startedAt: 5,
	prompt: 'do it',
	followsHelper: true,
	after: ['x'],
	paths: ['src'],
	worktree: true,
	status: 'running',
	waitingOn: [],
	usage: { tokens: 10, costUsd: 0.5, turns: 2 },
	updatedAt: 9,
	...extra,
})

describe('thread records on disk', () => {
	it('live under the project’s folder in the Namzu home', () => {
		const file = threadsFileFor('/work/site', root)
		expect(file.startsWith(join(root, 'projects'))).toBe(true)
		expect(file.endsWith('threads.json')).toBe(true)
		expect(threadsFileFor('/work/site', root)).toBe(file)
		expect(threadsFileFor('/work/other', root)).not.toBe(file)
	})

	it('are written whole and read back the same', () => {
		const store = fileThreadStore(join(root, 'p', 'threads.json'))
		const rows = [entry('a'), entry('b', { status: 'waiting-limit', resumeAt: 77, result: 'r' })]
		store.save(rows)
		expect(store.load()).toEqual(rows)
	})

	it('are empty before anything was saved', () => {
		expect(fileThreadStore(join(root, 'none.json')).load()).toEqual([])
	})

	it('move a damaged file aside instead of losing or overwriting it', () => {
		const file = join(root, 'threads.json')
		writeFileSync(file, '{ not json')
		const moved: string[] = []
		expect(fileThreadStore(file, (to) => moved.push(to)).load()).toEqual([])
		expect(moved).toEqual([`${file}.bad`])
		expect(readFileSync(`${file}.bad`, 'utf8')).toBe('{ not json')
	})

	it('keep the conversation a thread works in, and read an older record that has none', () => {
		const sessionId = generateSessionId()
		const store = fileThreadStore(join(root, 'p', 'threads.json'))
		store.save([entry('a', { sessionId }), entry('b')])
		const [a, b] = store.load()
		expect(a?.sessionId).toBe(sessionId)
		expect(b).not.toHaveProperty('sessionId')
		// A value that is not a conversation id is dropped, never trusted.
		expect(readThreadEntry({ ...entry('c'), sessionId: '../../etc' })).not.toHaveProperty(
			'sessionId',
		)
		expect(readThreadEntry({ ...entry('d'), sessionId: 7 })).not.toHaveProperty('sessionId')
	})

	it('skip a record that is not one', () => {
		expect(readThreadEntry({ name: 'a' })).toBeUndefined()
		expect(readThreadEntry({ ...entry('a'), status: 'flying' })).toBeUndefined()
		expect(readThreadEntry(null)).toBeUndefined()
	})
})
