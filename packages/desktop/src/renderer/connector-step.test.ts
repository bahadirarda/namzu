import type { AcpSessionUpdate, ToolCallView } from '@namzu/sdk'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { restoreHistoryWork } from '../shared/history-work.js'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import { ConnectorStep, argumentName, connectorCopyText, structured } from './tool-input-view.js'
import { toolTranscriptPresentation } from './tool-transcript-presentation.js'
import { ToolTranscriptRow } from './tool-transcript-row.js'

const TITLE = 'mcp__design_docs__read_page'
const INPUT = { pageId: 'intro', limit: 3 }

function begin(): ThreadState {
	return applyEvent(
		applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'Go', at: 1000 }),
		{ kind: 'state', sessionId: 's', running: true, queued: [] },
	)
}
function update(thread: ThreadState, value: AcpSessionUpdate): ThreadState {
	return applyEvent(thread, { kind: 'update', sessionId: 's', projectId: 'p', update: value })
}
const label: ToolCallView = { kind: 'generic', label: 'intro' }
function called(status?: 'completed' | 'failed', output = 'The page.'): ThreadState {
	const thread = update(begin(), {
		kind: 'tool_call',
		toolCallId: 'c',
		title: TITLE,
		status: 'pending',
		view: label,
		input: INPUT,
	})
	return status
		? update(thread, {
				kind: 'tool_call',
				toolCallId: 'c',
				title: TITLE,
				status,
				view: { kind: 'terminal', output },
			})
		: thread
}
const read = (thread: ThreadState) => toolTranscriptPresentation(thread, '1:c')
const draw = (thread: ThreadState) => {
	const found = read(thread)
	if (!found?.connector) throw new Error('no connector detail')
	return renderToStaticMarkup(
		createElement(ConnectorStep, { detail: found.connector, state: found.state }),
	)
}

describe('a connected server’s step', () => {
	it('is named for the server and the tool, then for what it acted on', () => {
		expect(read(called())?.label).toBe('Using design docs: read page · intro')
		expect(read(called('completed'))).toMatchObject({
			label: 'Used design docs: read page · intro',
			kind: 'other',
		})
		const row = renderToStaticMarkup(
			createElement(ToolTranscriptRow, { thread: called('completed'), id: '1:c' }),
		)
		// The line carries its main argument only; the rest of the call and its answer wait inside.
		expect(row).toContain('design docs: read page · intro')
		expect(row).not.toContain('Limit')
		expect(row).not.toContain('The page.')
		expect(row).toContain('disclosure-chevron')
	})

	it('keeps the arguments from the first update and shows them above the answer', () => {
		const done = called('completed')
		expect(done.tools['1:c']?.input).toEqual(INPUT)
		const html = draw(done)
		expect(html.indexOf('>Input<')).toBeLessThan(html.indexOf('>Output<'))
		expect(html).toContain('>Page ID<')
		expect(html).toContain('<code>3</code>')
		expect(html).toContain('The page.')
		expect(html).toContain('aria-label="Tool call input"')
		expect(html).toContain('aria-label="Tool output"')
		expect(html).toContain('aria-label="Copy"')
		const detail = read(done)?.connector
		expect(detail && connectorCopyText(detail)).toBe('Page ID: intro\nLimit: 3\n\nThe page.')
	})

	it('says it waits while it runs, and that nothing came back', () => {
		expect(draw(called())).toContain('No output yet.')
		expect(draw(called('completed', ''))).toContain('No output returned.')
	})

	it('says how a failed call failed before what it was asked', () => {
		const html = draw(called('failed', 'Error: No such page.'))
		expect(html).toContain('data-failed="true"')
		expect(html).not.toContain('>Output<')
		expect(html.indexOf('No such page.')).toBeLessThan(html.indexOf('>Input<'))
		expect(html).not.toContain('Error:')
	})

	it('draws a structured answer laid out and a written one as Markdown', () => {
		expect(draw(called('completed', '{"a":1}'))).toContain('{\n  &quot;a&quot;: 1\n}')
		expect(draw(called('completed', '## Title\n\n**bold**'))).toContain('<strong>bold</strong>')
	})

	it('keeps what a stopped call had already answered', () => {
		const stopped = applyEvent(called(), {
			kind: 'update',
			sessionId: 's',
			projectId: 'p',
			stopAsked: true,
			update: {
				kind: 'tool_call',
				toolCallId: 'c',
				title: TITLE,
				status: 'failed',
				view: { kind: 'terminal', output: 'Error: Published draft, index failed' },
			},
		})
		expect(read(stopped)?.state).toBe('interrupted')
		const html = draw(stopped)
		expect(html).toContain('Published draft, index failed')
		expect(html).not.toContain('No output was returned')
		expect(html).not.toContain('Error:')
		const detail = read(stopped)?.connector
		expect(detail && connectorCopyText(detail)).toContain('Published draft, index failed')
	})

	it('keeps its name and card when the engine says why it failed', () => {
		const failed = update(called(), {
			kind: 'tool_call',
			toolCallId: 'c',
			title: TITLE,
			status: 'failed',
			view: { kind: 'terminal', output: 'Error: format must be "md" or "html"' },
			facts: { kind: 'failure', reason: 'invalid_arguments', note: 'format is wrong' },
		} as AcpSessionUpdate)
		expect(read(failed)).toMatchObject({
			label: 'Using design docs: read page · intro',
			state: 'failed',
			statusLabel: 'Failed',
		})
		const html = draw(failed)
		expect(html).toContain('format must be')
		expect(html).toContain('>Input<')
	})

	it('keeps what was asked under a refusal, in the words for a refusal', () => {
		const refused = update(called(), {
			kind: 'tool_call',
			toolCallId: 'c',
			title: TITLE,
			status: 'failed',
			view: { kind: 'terminal', output: 'Error: denied by rule' },
			facts: { kind: 'failure', reason: 'blocked', note: 'No writes here.' },
		} as AcpSessionUpdate)
		expect(read(refused)).toMatchObject({
			state: 'declined',
			label: 'Blocked: this action isn’t allowed',
			connector: { input: INPUT },
		})
		expect(draw(refused)).toContain('This action was not executed.')
	})

	it('shows markup written in an answer', () => {
		expect(draw(called('completed', '## Header\n\n<div>Exact answer</div>'))).toContain(
			'Exact answer',
		)
	})

	it('lays a structured answer out without rounding its numbers', () => {
		const text = '{"id":1234567890123456789,"at":1.50,"none":{},"list":[1,"a,b: {c}"]}'
		expect(structured(text)).toBe(
			'{\n  "id": 1234567890123456789,\n  "at": 1.50,\n  "none": {},\n  "list": [\n    1,\n    "a,b: {c}"\n  ]\n}',
		)
	})

	it('has no card where an older engine sent no arguments and nothing came back', () => {
		const thread = update(begin(), {
			kind: 'tool_call',
			toolCallId: 'c',
			title: TITLE,
			status: 'pending',
			view: label,
		})
		expect(read(thread)?.connector).toBeUndefined()
	})

	it('reads its arguments back from a saved conversation', () => {
		const restored = restoreHistoryWork(emptyThread(), [{ role: 'user', text: 'Go' }], {
			v: 1,
			partial: false,
			messages: [{ index: 0, messageId: 'u', turnId: 't', order: 2 }],
			turns: [{ turnId: 't', userMessageId: 'u', order: 1, status: 'completed' }],
			tools: [
				{
					turnId: 't',
					toolUseId: 'c',
					name: TITLE,
					order: 3,
					status: 'completed',
					input: INPUT,
				},
			],
		})
		const [id] = Object.keys(restored.tools)
		const found = toolTranscriptPresentation(restored, id as string)
		expect(found?.connector).toEqual({ input: INPUT, unsaved: true })
		expect(found?.tooltip).toBeUndefined()
	})

	it('names an argument in words, and leaves an odd key as written', () => {
		expect(argumentName('base_url')).toEqual({ text: 'Base URL', raw: false })
		expect(argumentName('maxResults').text).toBe('Max results')
		expect(argumentName('$ref')).toEqual({ text: '$ref', raw: true })
		expect(argumentName('a'.repeat(50)).text).toHaveLength(32)
	})
})
