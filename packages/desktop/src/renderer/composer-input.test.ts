import { type ComponentProps, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
	DRAFT_LIMIT,
	UNSUPPORTED_ATTACHMENTS_HINT,
	composerBoxDescription,
	composerPlaceholder,
	composerPlaceholderTitle,
	decidePaste,
	pasteOverflow,
	pasteOverflowNotice,
	stopTooltip,
} from './composer-input.js'
import { Composer } from './composer.js'

const base = { text: '', fileCount: 0, importDisabled: false, attachmentsSupported: true }

it('lets a plain text paste through untouched', () => {
	expect(decidePaste({ ...base, text: 'hello' })).toEqual({ action: 'default' })
})

it('keeps the pasted text when the clipboard also carries an image rendering of it', () => {
	expect(decidePaste({ ...base, text: 'table cells', fileCount: 1 })).toEqual({ action: 'default' })
	expect(decidePaste({ ...base, text: 'table cells', fileCount: 1, importDisabled: true })).toEqual(
		{
			action: 'default',
		},
	)
})

it('imports files when the clipboard has no text', () => {
	expect(decidePaste({ ...base, fileCount: 2 })).toEqual({ action: 'import' })
})

it('says why files were refused instead of swallowing them', () => {
	expect(decidePaste({ ...base, fileCount: 1, importDisabled: true })).toEqual({
		action: 'notice',
		notice: 'Files can’t be attached here.',
	})
	expect(
		decidePaste({ ...base, fileCount: 1, importDisabled: true, attachmentsSupported: false }),
	).toEqual({ action: 'notice', notice: 'This engine doesn’t take attachments yet.' })
})

it('says in the Stop tooltip what Stop costs, and nothing about queueing', () => {
	const open = { waitingOnPerson: false, liveInputSupported: true }
	expect(stopTooltip(open)).toBe('Stop · Esc')
	expect(stopTooltip({ ...open, liveInputSupported: false })).toContain('can’t take a new message')
	for (const liveInputSupported of [true, false])
		expect(stopTooltip({ waitingOnPerson: true, liveInputSupported })).toContain(
			'action waiting for you will not run',
		)
})

/** The message box while a reply runs that takes messages. */
function runningBox(over: Partial<ComponentProps<typeof Composer>> = {}): string {
	return renderToStaticMarkup(
		createElement(Composer, {
			inputRef: { current: null },
			draft: '',
			onDraftChange: () => {},
			providers: {
				available: [{ id: 'zen', label: 'Zen', defaultModel: 'm' }],
				selected: { id: 'zen', model: 'm' },
			},
			connected: true,
			choice: { provider: 'zen', model: 'm' },
			onChoiceChange: () => {},
			running: true,
			liveInputSupported: true,
			onQueue: () => {},
			sending: false,
			pending: { rows: [] },
			onEditPending: () => {},
			onSend: () => {},
			onStop: () => {},
			projectName: 'demo',
			projectId: 'p',
			projectPath: '/demo',
			onOpenProject: () => {},
			empty: false,
			permissions: [],
			onApproval: () => {},
			attachments: [],
			attachmentsBusy: false,
			onAttach: () => {},
			onAddFiles: () => {},
			onRemoveAttachment: () => {},
			settings: { permissionMode: 'prompt' },
			capabilities: null,
			onSettingsChange: () => {},
			pluginsLoading: false,
			onOpenPlugins: () => {},
			onSetPluginEnabled: async () => {},
			...over,
		}),
	)
}

it('offers no way to hold a message until there is one to send', () => {
	const empty = runningBox()
	expect(empty).toContain('aria-label="Stop reply"')
	expect(empty).not.toContain('class="composer-send"')
	expect(empty).not.toContain('Other ways to send')
	expect(empty).not.toContain('Queue message')
	expect(runningBox({ draft: 'and then' })).toContain('class="composer-send"')
})

it('says to remove the attachments an engine cannot take, and sends nothing until then', () => {
	const stranded = {
		attachmentsSupported: false,
		attachments: [
			{ id: 'a', name: 'notes.md', kind: 'text' as const, mediaType: 'text/markdown', size: 1 },
		],
	}
	const running = runningBox({ ...stranded, draft: 'and then' })
	expect(running).toContain(UNSUPPORTED_ATTACHMENTS_HINT)
	expect(running).toContain('aria-label="Stop reply"')
	expect(running).not.toContain('class="composer-send"')
	const idle = runningBox({ ...stranded, running: false, draft: 'and then' })
	expect(idle).toContain(UNSUPPORTED_ATTACHMENTS_HINT)
	expect(idle.match(/<button\b[^>]*class="composer-send"[^>]*>/)?.[0]).toMatch(/\bdisabled=/)
})

describe('a paste longer than the box', () => {
	const at = (current: string, pasted: string, from = current.length, to = from) =>
		pasteOverflow({ current, selectionStart: from, selectionEnd: to, pasted })

	it('counts what the limit cuts off', () => {
		expect(at('', 'a'.repeat(DRAFT_LIMIT))).toBe(0)
		expect(at('', 'a'.repeat(DRAFT_LIMIT + 7))).toBe(7)
		expect(at('b'.repeat(DRAFT_LIMIT - 10), 'a'.repeat(25))).toBe(15)
	})

	it('gives back the room a selection frees', () => {
		const full = 'b'.repeat(DRAFT_LIMIT)
		expect(at(full, 'a'.repeat(100), 0, 100)).toBe(0)
		expect(at(full, 'a'.repeat(100), 0, 40)).toBe(60)
	})

	it('says it in plain words with the numbers written for people', () => {
		expect(pasteOverflowNotice(1234)).toBe(
			'The box holds 50,000 characters, so the last 1,234 of that paste were left out.',
		)
		expect(pasteOverflowNotice(1)).toContain('the last 1 of that paste was left out')
	})
})

describe('the empty box hint', () => {
	const base = {
		compact: false,
		cliMode: false,
		cliLabel: 'Codex',
		editableQueued: false,
		hasDraft: false,
		running: false,
		liveInputSupported: false,
		mac: false,
	}

	// One short invitation; what a message does is said on the send button and to screen readers
	// (.changeset/desktop-box-and-cards.md).
	it('names the slash list in an open conversation, a running one included', () => {
		expect(composerPlaceholder({ ...base, slashMenu: true })).toBe('Type / for commands')
		expect(composerPlaceholder({ ...base, slashMenu: true, running: true })).toBe(
			'Type / for commands',
		)
		expect(
			composerPlaceholder({ ...base, slashMenu: true, running: true, liveInputSupported: true }),
		).toBe('Ctrl+Enter to queue')
	})

	it('says that voice input is listening before any other hint', () => {
		for (const state of [{}, { running: true, liveInputSupported: true }, { cliMode: true }])
			expect(composerPlaceholder({ ...base, ...state, listening: true })).toBe('Listening…')
		expect(composerPlaceholder({ ...base, listening: false })).toBe('Ask Namzu anything')
	})

	it('keeps the plain prompts while nothing runs', () => {
		expect(composerPlaceholder(base)).toBe('Ask Namzu anything')
		expect(composerPlaceholder({ ...base, compact: true })).toBe('Send a message')
		expect(composerPlaceholder({ ...base, cliMode: true })).toBe(
			'Optional first message for Codex in a terminal',
		)
	})

	it('teaches the send and queue keys while a reply runs and takes a message', () => {
		expect(composerPlaceholder({ ...base, running: true, liveInputSupported: true })).toBe(
			'Ctrl+Enter to queue',
		)
		expect(
			composerPlaceholder({ ...base, running: true, liveInputSupported: true, mac: true }),
		).toBe('Cmd+Enter to queue')
		expect(composerPlaceholderTitle({ ...base, running: true, liveInputSupported: true })).toBe(
			'Enter sends now · Ctrl+Enter or Tab sends after this reply',
		)
		expect(composerPlaceholderTitle({ ...base, running: false, liveInputSupported: true })).toBe(
			undefined,
		)
	})

	it('does not promise a queue chord on an engine that cannot take a message mid-reply', () => {
		expect(composerPlaceholder({ ...base, running: true })).toBe('Ask Namzu anything')
		expect(composerPlaceholder({ ...base, running: true, compact: true })).toBe('Send a message')
		expect(composerBoxDescription({ ...base, running: true })).toBe('Enter sends after this reply.')
	})

	it('offers no queue key while a request waits, and tells a screen reader what a message does', () => {
		const waiting = { ...base, running: true, waitingOnPerson: true }
		expect(composerPlaceholder({ ...waiting, liveInputSupported: true })).toBe('Ask Namzu anything')
		expect(composerBoxDescription({ ...waiting, liveInputSupported: true })).toBe(
			'A message here closes the request.',
		)
		// A send that cannot reach the reply is queued behind it, and the card stays: never promise it closes.
		expect(composerBoxDescription(waiting)).toBe('A message here queues; the request stays open.')
	})

	it('says how a waiting message is taken back, only while nothing is typed', () => {
		const queued = { ...base, running: true, liveInputSupported: true, editableQueued: true }
		expect(composerBoxDescription(queued)).toBe('Press ↑ to edit queued messages.')
		expect(composerBoxDescription({ ...queued, hasDraft: true })).toBeUndefined()
		// A key the person changed is named, and one they removed is not offered.
		expect(composerBoxDescription({ ...queued, recallKey: 'Alt+Up' })).toBe(
			'Press Alt+Up to edit queued messages.',
		)
		expect(composerBoxDescription({ ...queued, recallKey: null })).toBeUndefined()
		expect(composerBoxDescription({ ...base, cliMode: true, running: true })).toBeUndefined()
	})
})
