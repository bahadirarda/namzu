import { expect, it } from 'vitest'
import type { SavedMemory } from '../shared/memory-protocol.js'
import {
	counterText,
	createSaveOnce,
	cutToLimit,
	formatProjectModel,
	memoryAssistState,
	parseProjectModel,
	projectMemoryRows,
	updatedText,
} from './project-settings-model.js'
import { onProjectSettingsRequest, openProjectSettings } from './project-settings-open.js'
import { PROJECT_SETTINGS_SECTIONS, sectionById } from './project-settings-sections.js'

const memory = (id: string, state: SavedMemory['state'], updatedAt: number): SavedMemory => ({
	id,
	title: id,
	origin: 'namzu',
	state,
	createdAt: 0,
	updatedAt,
	revision: 'r',
	excerpt: '',
})

it('cuts a paste over the limit and writes the counter', () => {
	expect(cutToLimit('abcdef', 4)).toBe('abcd')
	expect(counterText(4, 8000)).toBe('4 / 8,000')
	expect(counterText(0, 16000)).toBe('0 / 16,000')
})
it('keeps slashes inside a model id', () => {
	expect(parseProjectModel(formatProjectModel('openrouter', 'a/b'))).toEqual({
		provider: 'openrouter',
		model: 'a/b',
	})
	expect(parseProjectModel('nope')).toBeUndefined()
	expect(parseProjectModel(undefined)).toBeUndefined()
})
it('words the update time', () => {
	expect(updatedText(1000, 1000 + 5000)).toBe('Updated just now')
	expect(updatedText(0, 5)).toBe('')
	expect(updatedText(0 + 1, 1 + 3 * 86_400_000)).toBe('Updated 3 days ago')
})
it('lists the files newest first, leaves retired out and counts the active index', () => {
	const rows = projectMemoryRows([
		memory('a', 'active', 10),
		memory('b', 'set-aside', 30),
		memory('c', 'retired', 40),
		memory('d', 'active', 20),
	])
	expect(rows.files.map((item) => item.id)).toEqual(['b', 'd', 'a'])
	expect(rows.index).toEqual({ count: 2, updatedAt: 20 })
	expect(projectMemoryRows([]).index.count).toBe(0)
})
it('turns the assist box off for a paused or archived project, an empty text or a busy send', () => {
	const base = { text: 'x', paused: false, archived: false, busy: false }
	expect(memoryAssistState(base).canSend).toBe(true)
	expect(memoryAssistState({ ...base, paused: true })).toMatchObject({ canSend: false })
	expect(memoryAssistState({ ...base, archived: true }).reason).toContain('archived')
	expect(memoryAssistState({ ...base, text: '  ' }).canSend).toBe(false)
	expect(memoryAssistState({ ...base, busy: true }).canSend).toBe(false)
})
it('registers the six sections in order and falls back to General for an unknown id', () => {
	expect(PROJECT_SETTINGS_SECTIONS.map((item) => item.id)).toEqual([
		'general',
		'memory',
		'environment',
		'schedules',
		'usage',
		'advanced',
	])
	expect(sectionById('nope').id).toBe('general')
	expect(sectionById('usage').id).toBe('usage')
})
it('tells a listener which project and section to open', () => {
	const seen: unknown[] = []
	const off = onProjectSettingsRequest((request) => seen.push(request))
	openProjectSettings('p1')
	openProjectSettings('p1', 'memory')
	off()
	openProjectSettings('p2')
	expect(seen).toEqual([{ projectId: 'p1' }, { projectId: 'p1', section: 'memory' }])
})

it('saves once when a value is asked for again while it is being saved', async () => {
	const once = createSaveOnce()
	let take: (kept: boolean) => void = () => {}
	const taken = new Promise<boolean>((resolve) => {
		take = resolve
	})
	let writes = 0
	const save = () => {
		writes += 1
		return taken
	}
	// Enter in the field, then the field is left as the dialog closes.
	const entered = once('Trip', save)
	const left = once('Trip', save)
	expect(writes).toBe(1)
	take(false)
	expect(await Promise.all([entered, left])).toEqual([false, false])
	// Once it has ended, asking again is a new save.
	await once('Trip', save)
	expect(writes).toBe(2)
})
