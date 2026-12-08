import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import { OpenMemoryContext } from './activity-actions.js'
import { memoryRowLabel, toolTranscriptPresentation } from './tool-transcript-presentation.js'
import { ToolTranscriptRow } from './tool-transcript-row.js'
import { actionRunLabel, runActionOf } from './transcript-layout.js'

function thread(title: string, label: string, status: 'pending' | 'completed' | 'failed') {
	let t: ThreadState = applyEvent(emptyThread(), {
		kind: 'prompt',
		sessionId: 's',
		prompt: 'note it',
	})
	t = applyEvent(t, { kind: 'state', sessionId: 's', running: true, queued: [] })
	return applyEvent(t, {
		kind: 'update',
		sessionId: 's',
		projectId: 'p',
		update: { kind: 'tool_call', toolCallId: 'm', title, status, view: { kind: 'generic', label } },
	})
}

describe('a memory write', () => {
	const saved = thread('save_memory', 'Memory saved: m1 — "Budget limit"', 'completed')

	it('reads as a saved note, never as a command', () => {
		const row = toolTranscriptPresentation(saved, '1:m')
		expect(row?.kind).toBe('memory')
		expect(row?.label).toBe('Saved a note: Budget limit')
	})

	it('folds into the summary as "saved a note"', () => {
		const row = toolTranscriptPresentation(saved, '1:m')
		if (!row) throw new Error('no row')
		expect(actionRunLabel([runActionOf(row)], false)).toBe('Saved a note')
		expect(actionRunLabel([runActionOf(row), runActionOf(row)], false)).toBe('Saved 2 notes')
	})

	it('words an update, a removal and a failure', () => {
		expect(memoryRowLabel('update_memory', 'completed', 'Budget limit')).toBe(
			'Updated a note: Budget limit',
		)
		expect(memoryRowLabel('delete_memory', 'completed', undefined)).toBe('Removed a note')
		expect(memoryRowLabel('save_memory', 'failed', undefined)).toBe('Couldn’t save a note')
	})

	it('offers Open to the Memory page when the page can be opened', () => {
		const props = { thread: saved, id: '1:m' } as never
		const withPage = renderToStaticMarkup(
			createElement(
				OpenMemoryContext.Provider,
				{ value: () => undefined },
				createElement(ToolTranscriptRow, props),
			),
		)
		expect(withPage.replace(/<[^>]+>/g, '')).toContain('Saved a note: Budget limit')
		expect(withPage).toContain('>Open<')
		expect(renderToStaticMarkup(createElement(ToolTranscriptRow, props))).not.toContain('>Open<')
	})
})
