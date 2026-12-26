import { type ComponentProps, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import { Composer } from './composer.js'
import { PalChatTranscript } from './pal-chat-transcript.js'
import { pendingMessages } from './pending-messages.js'
import { type PendingActions, PendingTail } from './pending-tail.js'
import { Transcript } from './transcript.js'

beforeEach(() => {
	vi.spyOn(Date, 'now').mockReturnValue(100000)
})
afterEach(() => {
	vi.restoreAllMocks()
})

const actions: PendingActions = {
	onSendNow: vi.fn(),
	onSave: vi.fn(async () => {}),
	onRemove: vi.fn(),
	canSendNow: true,
}

/** A first message is being answered: the reply has begun and nothing else has been said. */
function working(): ThreadState {
	return applyEvent(
		applyEvent(emptyThread(), {
			kind: 'prompt',
			sessionId: 's',
			prompt: 'First message',
			at: 53000,
		}),
		{ kind: 'state', sessionId: 's', running: true, queued: [], liveInputSupported: true },
	)
}

const steer = (
	thread: ThreadState,
	id: string,
	prompt: string,
	status: 'pending' | 'delivered' = 'pending',
) => applyEvent(thread, { kind: 'live-input', sessionId: 's', inputId: id, prompt, status })

const queue = (thread: ThreadState, items: { id: string; prompt: string }[]) =>
	applyEvent(thread, {
		kind: 'state',
		sessionId: 's',
		running: thread.running,
		liveInputSupported: true,
		queued: items.map((item) => item.prompt),
		queuedItems: items,
	})

/** The conversation itself, which draws nothing that still waits. */
const transcript = (thread: ThreadState): string =>
	renderToStaticMarkup(createElement(Transcript, { thread }))

/** The waiting rows as the message box draws them. */
const tail = (thread: ThreadState, over: { editing?: string | null } = {}): string =>
	renderToStaticMarkup(
		createElement(PendingTail, {
			pending: pendingMessages(thread),
			actions,
			editing: over.editing ?? null,
			onEditingChange: () => {},
		}),
	)

/** The whole message box, with the waiting messages of this conversation on it. */
function box(thread: ThreadState, over: Partial<ComponentProps<typeof Composer>> = {}): string {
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
			running: thread.running,
			liveInputSupported: true,
			sending: false,
			pending: pendingMessages(thread),
			pendingActions: actions,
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

/** What is drawn for the eye: without the headings a screen reader meets at each message. */
const seen = (html: string): string =>
	html.replace(/<h2 [^>]*data-turn-heading[^>]*>.*?<\/h2>/g, '')

const at = (html: string, needle: string) => html.indexOf(needle)

describe('waiting messages on the message box', () => {
	it('draws one waiting message as a row above the box and not in the conversation, with Send now', () => {
		const thread = queue(working(), [{ id: 'q', prompt: 'Selam' }])
		const html = box(thread)
		expect(html).toContain('data-pending-tail')
		expect(html).toContain('1 message waiting')
		expect(html).toContain('Selam')
		expect(html).toContain('aria-label="Send now: Selam"')
		expect(at(html, 'data-pending-tail')).toBeLessThan(at(html, 'normal-composer-shell'))
		expect(transcript(thread)).toContain('First message')
		expect(transcript(thread)).not.toContain('Selam')
	})

	it('keeps a waiting message out of the history until the model takes it in', () => {
		const thread = steer(working(), 'a', 'Selam')
		expect(thread.messages.map((message) => message.text)).toEqual(['First message'])
		expect(thread.timeline.filter((entry) => entry.kind === 'message')).toHaveLength(1)
	})

	it('stacks several waiting messages in the order they will be used: into the reply first, then after it', () => {
		let thread = steer(working(), 'a', 'ONE-into')
		thread = steer(thread, 'b', 'TWO-into')
		thread = queue(thread, [
			{ id: 'q1', prompt: 'THREE-after' },
			{ id: 'q2', prompt: 'FOUR-after' },
		])
		const html = tail(thread)
		const order = ['ONE-into', 'TWO-into', 'THREE-after', 'FOUR-after'].map((text) =>
			at(html, text),
		)
		expect(order.every((index) => index > 0)).toBe(true)
		expect([...order].sort((x, y) => x - y)).toEqual(order)
		expect(html.match(/data-pending-message-id=/g)).toHaveLength(4)
		// Send now, Edit and Remove only where the message still waits: one already going into the
		// reply has nothing to press.
		expect(html.match(/aria-label="Send now: /g)).toHaveLength(2)
		expect(html.match(/aria-label="Edit: /g)).toHaveLength(2)
		expect(html.match(/aria-label="Remove: /g)).toHaveLength(2)
	})

	it('turns a message into an ordinary bubble in place once the model has it, and the tail empties', () => {
		let thread = steer(working(), 'a', 'Selam')
		thread = steer(thread, 'a', 'Selam', 'delivered')
		expect(tail(thread)).toBe('')
		const html = box(thread)
		expect(html).not.toContain('data-pending-tail')
		expect(html).not.toContain('Send now')
		expect(transcript(thread)).toContain('Selam')
		expect(thread.messages.map((message) => message.text)).toEqual(['First message', 'Selam'])
	})

	it('removes a queued message from the tail when it leaves the queue', () => {
		let thread = queue(working(), [{ id: 'q', prompt: 'Later one' }])
		expect(tail(thread)).toContain('Later one')
		thread = queue(thread, [])
		expect(tail(thread)).not.toContain('Later one')
	})

	it('draws a queued message that the turn ending starts as a normal bubble with its reply after it', () => {
		let thread = queue(working(), [{ id: 'q', prompt: 'Next up' }])
		thread = applyEvent(thread, {
			kind: 'state',
			sessionId: 's',
			running: false,
			queued: ['Next up'],
			queuedItems: [{ id: 'q', prompt: 'Next up' }],
		})
		thread = applyEvent(thread, { kind: 'prompt', sessionId: 's', prompt: 'Next up', at: 60000 })
		thread = queue(
			applyEvent(thread, { kind: 'state', sessionId: 's', running: true, queued: [] }),
			[],
		)
		expect(tail(thread)).toBe('')
		const html = transcript(thread)
		expect(thread.messages.map((message) => message.text)).toEqual(['First message', 'Next up'])
		// Once to the eye; the heading a screen reader jumps to says it too.
		expect(seen(html).match(/Next up/g)).toHaveLength(1)
	})

	it('shows the waiting message again after a restart that left it in the queue, with the hold line', () => {
		// The window restarted: the engine's queue is replayed into a settled conversation.
		const restored = applyEvent(
			applyEvent(emptyThread(), {
				kind: 'prompt',
				sessionId: 's',
				prompt: 'First message',
				at: 53000,
			}),
			{
				kind: 'state',
				sessionId: 's',
				running: false,
				queued: ['Kept'],
				queuedItems: [{ id: 'q', prompt: 'Kept', paused: true }],
			},
		)
		const html = tail({ ...restored, stopReason: 'cancelled' })
		expect(html).toContain('Kept')
		// The one row waiting is parked, so the line above says so once; the row still reads "Paused".
		expect(html).toContain('<span class="sr-only">Paused</span>')
		expect(html).toContain('Paused because the reply was stopped')
	})

	it('opens the editor for the message being edited, in place', () => {
		const thread = queue(working(), [{ id: 'q', prompt: 'Change me' }])
		const html = tail(thread, { editing: 'q' })
		expect(html).toContain('aria-label="Edit waiting message"')
		expect(html).toContain('Change me')
		expect(html).not.toContain('aria-label="Remove: ')
	})

	it('draws nothing extra when nothing waits, and without the tail actions', () => {
		expect(box(working())).not.toContain('data-pending-tail')
		const thread = queue(working(), [{ id: 'q', prompt: 'X-hidden' }])
		expect(box(thread, { pendingActions: undefined })).not.toContain('X-hidden')
		expect(transcript(thread)).not.toContain('X-hidden')
	})
})

describe('waiting messages in a Pal conversation', () => {
	it('draws them on the Pal’s message box with Send now, like any conversation', () => {
		let thread = steer(working(), 'a', 'Selam')
		thread = queue(thread, [{ id: 'q', prompt: 'Later one' }])
		const html = box(thread, { variant: 'pal' })
		expect(html).toContain('data-pending-tail')
		expect(html.match(/data-pending-message-id=/g)).toHaveLength(2)
		expect(html.match(/aria-label="Send now: /g)).toHaveLength(1)
		expect(at(html, 'Selam')).toBeLessThan(at(html, 'Later one'))
		expect(at(html, 'Later one')).toBeLessThan(at(html, 'pal-composer-shell'))
		const chat = renderToStaticMarkup(createElement(PalChatTranscript, { thread, name: 'Pal' }))
		expect(chat).toContain('First message')
		expect(chat).not.toContain('Selam')
		expect(chat).not.toContain('Later one')
	})

	it('draws a message already going into the reply as a row with nothing to press', () => {
		const html = tail(steer(working(), 'a', 'Selam'))
		expect(html).toContain('data-pending-message-id="a"')
		expect(html).not.toContain('<button')
		expect(html).not.toContain('Send now')
		expect(html).toContain('pending-spinner')
		// The note is still there for a screen reader.
		expect(html).toMatch(/<span class="sr-only">[^<]+<\/span>/)
	})

	it('draws an editor for the waiting message being edited', () => {
		const thread = queue(working(), [{ id: 'q', prompt: 'Later one' }])
		const html = box(thread, { variant: 'pal', pendingEditing: 'q' })
		expect(html).toContain('data-editing')
		expect(html).toContain('aria-label="Edit waiting message"')
	})
})
