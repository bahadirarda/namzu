import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FirstRunStore, firstRunShows, profileInUse } from './first-run.js'

describe('first run', () => {
	let dir: string
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'namzu-first-run-'))
	})
	afterEach(() => rmSync(dir, { recursive: true, force: true }))
	const store = () => new FirstRunStore(join(dir, 'first-run.json'))

	it('shows for an empty profile and not again once it was finished', () => {
		const first = store()
		expect(firstRunShows(first, dir)).toBe(true)
		first.finish('started')
		expect(firstRunShows(store(), dir)).toBe(false)
		expect(store().get()?.outcome).toBe('started')
	})
	it('saves skipped and refuses an outcome it does not know', () => {
		const first = store()
		first.finish('skipped')
		expect(store().get()?.outcome).toBe('skipped')
		expect(() => first.finish('nope')).toThrow()
	})
	it('marks a profile that is already in use as finished, without a page', () => {
		writeFileSync(
			join(dir, 'project-records.json'),
			JSON.stringify({ version: 1, projects: [{ id: 'a' }] }),
		)
		const first = store()
		expect(firstRunShows(first, dir)).toBe(false)
		expect(store().get()?.outcome).toBe('existing')
	})
	it('does not count empty files or settings as use', () => {
		writeFileSync(join(dir, 'projects.json'), '[]')
		writeFileSync(join(dir, 'trusted-folders.json'), JSON.stringify({ version: 1, folders: {} }))
		writeFileSync(
			join(dir, 'desktop-settings.json'),
			JSON.stringify({ version: 1, attentionSignals: false }),
		)
		expect(profileInUse(dir)).toBe(false)
		expect(firstRunShows(store(), dir)).toBe(true)
	})
	it('does not count the record of a migration with no projects', () => {
		writeFileSync(
			join(dir, 'project-records.json'),
			JSON.stringify({
				version: 2,
				projects: [],
				migrated: { at: '2026-12-07T00:00:00Z', from: ['projects.json'] },
			}),
		)
		expect(profileInUse(dir)).toBe(false)
	})
	it('counts a trusted folder', () => {
		writeFileSync(
			join(dir, 'trusted-folders.json'),
			JSON.stringify({ version: 1, folders: { '/a': { at: 'x' } } }),
		)
		expect(profileInUse(dir)).toBe(true)
	})
	it('counts a conversation kept on disk, so an update never greets a person who has used the app', () => {
		writeFileSync(
			join(dir, 'transcript-snapshot.json'),
			JSON.stringify({
				v: 1,
				sessionId: 's',
				projectId: 'p',
				savedAt: 1,
				messages: [{ role: 'user', text: 'hello' }],
			}),
		)
		expect(profileInUse(dir)).toBe(true)
		expect(firstRunShows(store(), dir)).toBe(false)
		expect(store().get()?.outcome).toBe('existing')
	})
	it('reads a damaged or foreign first-run file as not finished', () => {
		writeFileSync(join(dir, 'first-run.json'), '{not json')
		expect(store().get()).toBeUndefined()
		writeFileSync(
			join(dir, 'first-run.json'),
			JSON.stringify({ finishedAt: 'never', outcome: 'started' }),
		)
		expect(store().get()).toBeUndefined()
		writeFileSync(
			join(dir, 'first-run.json'),
			JSON.stringify({ finishedAt: '2026-01-01T00:00:00Z', outcome: 'x' }),
		)
		expect(store().get()).toBeUndefined()
	})
	it('keeps the page open when the file cannot be written', () => {
		mkdirSync(join(dir, 'first-run.json'))
		expect(() => store().finish('started')).toThrow()
	})
})
