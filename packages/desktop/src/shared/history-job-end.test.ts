/** A background command's row, after the conversation is opened again from saved history. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ToolTranscriptRow } from '../renderer/tool-transcript-row.js'
import { type HistoryWorkSnapshot, restoreHistoryWork } from './history-work.js'
import { emptyThread } from './projection.js'
import type { ChatMessage } from './protocol.js'

const messages: ChatMessage[] = [
	{ role: 'user', text: 'Run it.' },
	{ role: 'assistant', text: 'Done.' },
]

type Saved = HistoryWorkSnapshot['tools'][number]

/** The words of one restored command row, opened from a snapshot with `end` recorded for its job. */
function reopened(end?: unknown, tool = 'bash'): string {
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
				toolUseId: 'call',
				name: tool,
				order: 2,
				status: 'completed',
				presentation: { kind: 'terminal', command: 'make all', output: '' },
				facts: { kind: 'command', command: 'make all', background: true, jobId: 'b1' },
				...(end ? { jobEnd: end } : {}),
			} as Saved,
		],
	}
	const thread = restoreHistoryWork(emptyThread(), messages, snapshot)
	const key = thread.timeline.find((entry) => entry.kind === 'tool')?.id as string
	return renderToStaticMarkup(createElement(ToolTranscriptRow, { thread, id: key, quiet: false }))
}

describe('a reopened background command', () => {
	it('says it failed when a failing end was recorded', () => {
		const html = reopened({ status: 'exited', exitCode: 2 })
		expect(html).toContain('Failed in background')
		expect(html).not.toContain('Started in background')
	})

	it('says it finished, and counts an answering code as finished', () => {
		expect(reopened({ status: 'exited', exitCode: 0 })).toContain('Finished in background')
		expect(reopened({ status: 'exited', exitCode: 1, exitNote: 'No matches found' })).toContain(
			'Finished in background',
		)
	})

	it('says it was stopped, and a monitor that ran out of time says that', () => {
		expect(reopened({ status: 'killed' })).toContain('Stopped in background')
		expect(reopened({ status: 'killed', stopReason: 'expired' }, 'monitor')).toContain(
			'Ran out of time in background',
		)
	})

	it('claims no end where none was recorded, or the record does not read', () => {
		expect(reopened()).toContain('Started in background')
		expect(reopened({ status: 'running' })).toContain('Started in background')
	})
})
