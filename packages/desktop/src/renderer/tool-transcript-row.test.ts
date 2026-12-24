import { type ComponentProps, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { applyEvent, emptyThread } from '../shared/projection.js'
import { ToolTranscriptRow } from './tool-transcript-row.js'

/** Set to draw what a closed row holds, as a click on it would. */
const folds = vi.hoisted(() => ({ opened: false }))
vi.mock('./ui/collapsible.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./ui/collapsible.js')>()
	return {
		...actual,
		CollapsiblePanel: (props: ComponentProps<typeof actual.CollapsiblePanel>) =>
			folds.opened
				? createElement('div', {}, props.children)
				: createElement(actual.CollapsiblePanel, props),
	}
})

function opened(draw: () => string): string {
	folds.opened = true
	try {
		return draw()
	} finally {
		folds.opened = false
	}
}

function row(durationMs: number | undefined, detailUnavailable = false): string {
	let thread = applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'Go' })
	thread = applyEvent(thread, {
		kind: 'update',
		sessionId: 's',
		projectId: 'p',
		update: {
			kind: 'tool_call',
			toolCallId: 'c',
			title: 'agent',
			status: 'completed',
			view: { kind: 'generic', label: 'Ran agent explore', presentation: 'activity' },
			...(durationMs === undefined ? {} : { durationMs }),
		},
	})
	if (detailUnavailable) thread.tools['1:c'] = { ...thread.tools['1:c']!, detailUnavailable: true }
	return renderToStaticMarkup(createElement(ToolTranscriptRow, { thread, id: '1:c' }))
}

it('never draws a duration beside a row; a second or more goes in the hover text', () => {
	const slow = row(6000)
	expect(slow).not.toContain('tool-duration')
	expect(slow).not.toContain(' ms')
	expect(slow).toContain('Took 6s')
	const quick = row(11)
	expect(quick).not.toContain('tool-duration')
	expect(quick).not.toContain('Took')
})

it('does not open a row that has no saved details', () => {
	const html = row(undefined, true)
	expect(html).toContain('Details were not saved')
	expect(html).not.toContain('disclosure-chevron')
	expect(html).not.toContain('data-slot="collapsible-panel"')
})

it('puts the duration in the tooltip of a row that has one', () => {
	let thread = applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'Go' })
	thread = applyEvent(thread, {
		kind: 'update',
		sessionId: 's',
		projectId: 'p',
		update: {
			kind: 'tool_call',
			toolCallId: 'c',
			title: 'bash',
			status: 'completed',
			view: { kind: 'terminal', command: 'sleep 6', output: 'x' },
			durationMs: 6000,
		},
	})
	const html = renderToStaticMarkup(createElement(ToolTranscriptRow, { thread, id: '1:c' }))
	expect(html).toContain('Took 6s')
})

function commandRun(
	status: 'completed' | 'failed',
	facts: Record<string, unknown>,
	description?: string,
): string {
	const call = {
		kind: 'generic' as const,
		label: 'python -c "..."',
		facts: {
			kind: 'command' as const,
			command: 'python -c "..."',
			...(description ? { description } : {}),
		},
	}
	let thread = applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'Go' })
	for (const state of ['pending', status] as const)
		thread = applyEvent(thread, {
			kind: 'update',
			sessionId: 's',
			projectId: 'p',
			update: {
				kind: 'tool_call',
				toolCallId: 'c',
				title: 'bash',
				status: state,
				view: state === 'pending' ? call : { kind: 'terminal', output: 'x' },
				...(state === 'pending'
					? {}
					: { facts: { kind: 'command', command: 'python -c "..."', ...facts } }),
			},
		} as never)
	return renderToStaticMarkup(createElement(ToolTranscriptRow, { thread, id: '1:c' }))
}

// .changeset/a-reply-line-says-what-it-does.md: a failed command stays closed until it is opened.
it('keeps a failed command closed; opened, it is the command, its exit code, then its output', () => {
	const run = () =>
		commandRun(
			'failed',
			{
				exitCode: 1,
				stderr: { head: 'Traceback\nUnicodeEncodeError', totalLines: 2, totalBytes: 30 },
			},
			'Create text and Word files',
		)
	const closed = run()
	expect(closed).toContain('aria-expanded="false"')
	expect(closed).toMatch(/class="tool-status">Failed</)
	expect(closed).not.toContain('data-command-input')
	expect(closed).not.toContain('UnicodeEncodeError')

	const html = opened(run)
	expect(html.replace(/<[^>]+>/g, '')).toContain('Create text and Word files')
	expect(html).toContain('data-command-input')
	expect(html).toContain('data-exit-code="1"')
	expect(html).toContain('UnicodeEncodeError')
	// The traceback is plain output text: the exit code says it failed, not a red wall.
	expect(html).not.toContain('shell-cell-err')
	expect(html).toMatch(/class="tool-status">Failed</)
})

it('keeps a finished command that succeeded closed, with no exit code line', () => {
	const html = commandRun('completed', {
		exitCode: 0,
		stdout: { head: 'fine', totalLines: 1, totalBytes: 4 },
	})
	expect(html).not.toContain('Exit code')
	expect(html).not.toContain('data-command-input')
	expect(html).toContain('disclosure-chevron')
})
