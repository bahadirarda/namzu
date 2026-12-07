import { describe, expect, it } from 'vitest'
import { InMemoryMemoryStore } from '../../../store/memory/memory.js'
import { buildMemoryTools } from '../index.js'

describe('save_memory call row', () => {
	const save = () => {
		const found = buildMemoryTools(new InMemoryMemoryStore()).find((t) => t.name === 'save_memory')
		if (!found?.presentCall) throw new Error('save_memory has no call presentation')
		return found.presentCall
	}

	it('shows the note title as an activity label, never the content', () => {
		const view = save()({ title: '  Budget\nlimit ', summary: 's', content: 'secret body' })
		expect(view).toEqual({
			kind: 'generic',
			presentation: 'activity',
			label: 'Save a note: "Budget limit"',
		})
	})

	it('cuts a long title at 80 characters', () => {
		const view = save()({ title: 'x'.repeat(200), summary: 's', content: 'c' })
		expect(view?.kind === 'generic' && view.label.length).toBe('Save a note: ""'.length + 80)
	})
})
