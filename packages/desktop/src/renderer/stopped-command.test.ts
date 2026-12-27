import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import {
	STOPPED_WHILE_RUNNING,
	toolTranscriptPresentation,
} from './tool-transcript-presentation.js'
import { ToolTranscriptRow } from './tool-transcript-row.js'
import { attentionFlags, turnAttention } from './turn-attention.js'

const key = '1:call'
const view = { kind: 'terminal', command: 'python make.py', output: '' } as const

function running(): ThreadState {
	let thread = applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'make it' })
	thread = applyEvent(thread, { kind: 'state', sessionId: 's', running: true, queued: [] })
	return applyEvent(thread, {
		kind: 'update',
		sessionId: 's',
		projectId: 'p',
		update: { kind: 'tool_call', toolCallId: 'call', title: 'bash', status: 'pending', view },
	})
}

function failed(thread: ThreadState, stopAsked: boolean): ThreadState {
	return applyEvent(thread, {
		kind: 'update',
		sessionId: 's',
		projectId: 'p',
		...(stopAsked ? { stopAsked: true as const } : {}),
		update: { kind: 'tool_call', toolCallId: 'call', title: 'bash', status: 'failed', view },
	})
}

describe('a command stopped while it ran', () => {
	it('is not a failed command, and says it may have finished', () => {
		const thread = failed(running(), true)
		const row = toolTranscriptPresentation(thread, key)
		expect(row?.state).toBe('interrupted')
		expect(row?.reason).toBe(STOPPED_WHILE_RUNNING)
		expect(row?.reason).toBe('Stopped while running. It may have finished.')
		const attention = turnAttention(thread, thread.timeline)
		expect(attention.failedCommands).toBe(0)
		expect(attentionFlags(attention)).toEqual([])
	})

	it('keeps the warning under a closed row, not inside it', () => {
		const thread = failed(running(), true)
		// A server render leaves a closed panel out, so what is drawn here is what is seen.
		const html = renderToStaticMarkup(createElement(ToolTranscriptRow, { thread, id: key }))
		expect(html).toContain('aria-expanded="false"')
		expect(html).toContain(STOPPED_WHILE_RUNNING)
		expect(html.match(/may have finished/g)).toHaveLength(1)
	})

	it('still counts a command that failed before anyone asked to stop', () => {
		const thread = failed(running(), false)
		expect(toolTranscriptPresentation(thread, key)?.state).toBe('failed')
		expect(turnAttention(thread, thread.timeline).failedCommands).toBe(1)
	})
})
