/** A provider's web search, opened: where its sources are, live and after reopening. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { type HistoryWorkSnapshot, restoreHistoryWork } from '../shared/history-work.js'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import { ToolBodyView } from './tool-output-view.js'
import { toolTranscriptPresentation } from './tool-transcript-presentation.js'

const sources = [
	{ url: 'https://www.example.org/tides', title: 'Tide tables' },
	{ url: 'https://example.net/moon' },
]
const label = 'Web search: tides · 2 sources'
const id = 'provider-hosted-web-search:0:s1'

function live(status: 'pending' | 'completed', extra: object = {}): ThreadState {
	let thread = applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'Tides?' })
	thread = applyEvent(thread, { kind: 'state', sessionId: 's', running: true, queued: [] })
	return applyEvent(thread, {
		kind: 'update',
		sessionId: 's',
		projectId: 'p',
		update: {
			kind: 'tool_call',
			toolCallId: id,
			title: 'Web search',
			status,
			view: { kind: 'generic', label, presentation: 'activity' },
			...extra,
		},
	})
}

function reopened(saved: object): ThreadState {
	const snapshot: HistoryWorkSnapshot = {
		v: 1,
		partial: false,
		messages: [
			{ index: 0, messageId: 'u1', turnId: 't1', order: 1 },
			{ index: 1, messageId: 'a1', turnId: 't1', order: 4 },
		],
		turns: [{ turnId: 't1', userMessageId: 'u1', order: 0, status: 'completed' }],
		tools: [
			{
				turnId: 't1',
				toolUseId: id,
				name: 'Web search',
				order: 2,
				status: 'completed',
				hosted: true,
				presentation: { kind: 'generic', label, presentation: 'activity' },
				...saved,
			},
		],
	}
	return restoreHistoryWork(
		emptyThread(),
		[
			{ role: 'user', text: 'Tides?' },
			{ role: 'assistant', text: 'At nine.' },
		],
		snapshot,
	)
}

const row = (thread: ThreadState) => {
	const key = thread.timeline.find((entry) => entry.kind === 'tool')?.id as string
	return toolTranscriptPresentation(thread, key)
}

describe('a finished web search', () => {
	it('opens to its sources, live and after reopening', () => {
		for (const thread of [live('completed', { sources }), reopened({ sources })]) {
			const shown = row(thread)
			expect(shown?.body).toEqual({ kind: 'sources', sources })
			expect(shown?.detailView).toBeUndefined()
		}
	})

	it('draws each source as a link of a reply, its domain beside a title', () => {
		const html = renderToStaticMarkup(
			createElement(ToolBodyView, { body: { kind: 'sources', sources } }),
		)
		expect(html.match(/class="message-link"/g)).toHaveLength(2)
		expect(html).toContain('>Tide tables</span><span class="tool-source-domain">example.org</span>')
		// Without a title the address is the link, and nothing repeats it.
		expect(html).toContain('>https://example.net/moon</span></li>')
	})

	it('reads as before where no address came: an older history, or a search still running', () => {
		expect(row(reopened({}))?.body).toBeUndefined()
		expect(row(reopened({ sources: [{ url: 'file:///etc/hosts' }] }))?.body).toBeUndefined()
		expect(row(live('pending', { sources }))?.body).toBeUndefined()
	})
})

describe('a finished search of the app’s own tool', () => {
	const facts = { kind: 'search_sources', sources } as const
	const view = { kind: 'terminal', output: 'Title: Tide tables\nURL: https://example.org' } as const

	it('opens to its sources, live and after reopening', () => {
		let thread = applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'Tides?' })
		for (const status of ['pending', 'completed'] as const)
			thread = applyEvent(thread, {
				kind: 'update',
				sessionId: 's',
				projectId: 'p',
				update: {
					kind: 'tool_call',
					toolCallId: 'w1',
					title: 'web_search',
					status,
					view: status === 'pending' ? { kind: 'generic', label: 'tides' } : view,
					...(status === 'completed' ? { facts } : {}),
				},
			})
		const saved = reopened({
			toolUseId: 'w1',
			name: 'web_search',
			hosted: undefined,
			presentation: { kind: 'generic', label: 'tides' },
			facts,
		})
		for (const shown of [row(thread), row(saved)]) {
			expect(shown?.body).toEqual({ kind: 'sources', sources })
			expect(shown?.detailView).toBeUndefined()
		}
	})
})
