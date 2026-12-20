import { type ReactNode, createElement, isValidElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ControlBarApi, ControlBarState } from '../shared/control-bar.js'
import * as voice from './control-bar-voice.js'
import { ControlBarView, watchControlBar } from './control-bar.js'
import * as questions from './control-screen-question.js'

function bridge(): ControlBarApi {
	return {
		state: vi.fn(),
		onState: vi.fn(),
		send: vi.fn(),
		draftPresence: vi.fn(),
		close: vi.fn(),
		stop: vi.fn(),
		resize: vi.fn(),
		answer: vi.fn(),
		settings: vi.fn(),
		voiceStart: vi.fn(),
		voiceAudio: vi.fn(),
		voiceStop: vi.fn(),
		voiceCancel: vi.fn(),
		onVoiceFailed: vi.fn(),
	}
}

function render(state?: ControlBarState, api = bridge()) {
	return renderToStaticMarkup(createElement(ControlBarView, { api, state }))
}

it('opens as a single empty prompt without listening, sending, or asking for permissions', () => {
	const api = bridge()
	const html = render({ running: false }, api)
	expect(html).toContain('aria-label="Close Computer Use"')
	expect(html).toContain('placeholder="Control computer"')
	expect(html).toMatch(/maxLength="4000"/i)
	expect(html).toContain('Dictate a request. Press again to send.')
	expect(html).not.toContain('Send request')
	expect(html).not.toContain('Mac permissions')
	expect(api.voiceStart).not.toHaveBeenCalled()
	expect(api.send).not.toHaveBeenCalled()
	expect(api.answer).not.toHaveBeenCalled()
	expect(api.settings).not.toHaveBeenCalled()
})

it('waits for a snapshot and replaces dictation with Stop while a task owns the screen', () => {
	expect(render()).toMatch(/<textarea[^>]*disabled/)
	const active = render({ running: true })
	expect(active).toContain('aria-label="Stop task"')
	expect(active).toContain('Working…')
	expect(active).not.toContain('Dictate')
	expect(active).not.toContain('Control computer')
	expect(active).toMatch(/<textarea[^>]*data-over-status="true"/)
	expect(active).not.toMatch(/<textarea[^>]*(?:disabled|hidden|placeholder)/)
	expect(render({ running: true, step: '  ' })).toContain('>Working…</span>')
	for (const step of ['Preparing…', 'Starting the computer helper']) {
		const view = render({ running: true, step })
		expect(view).toContain('>Working…</span>')
		expect(view).toContain(`title="${step}"`)
	}
})

it.each([28, 38, 56])('renders split notch controls at a %spx safe-area height', (height) => {
	const idle = render({ running: false, docked: true, notch: { width: 221, height } })
	expect(idle).toContain('data-notch="true"')
	expect(idle).toContain(`--notch-width:221px;--notch-height:${height}px`)
	expect(idle).toContain('class="control-primary"')
	expect(idle).toContain('class="control-actions"')
	expect(idle).toContain('aria-label="Control computer"')
	const busy = render({
		running: true,
		docked: true,
		notch: { width: 221, height },
		step: 'Reading a long document',
		fullAccess: true,
	})
	expect(busy).toContain('title="Reading a long document"')
	expect(busy).toContain('>Working…</span>')
	expect(busy).not.toContain('>Reading a long document</span>')
	expect(busy).not.toContain('Control computer')
	expect(busy).toContain('data-over-status="true"')
	expect(busy).toContain('aria-label="Stop task"')
	expect(busy).toContain('aria-label="Full access is on"')
})

it('shows the Full access warning only when active and keeps the same controls', () => {
	expect(render()).not.toContain('Full access')
	for (const running of [false, true]) {
		const state = { running, continuous: true }
		const normal = render(state)
		expect(normal).not.toContain('Full access')
		expect(render({ ...state, fullAccess: false })).toBe(normal)
		const active = render({ ...state, fullAccess: true })
		expect(active).toContain('role="img" aria-label="Full access is on" title="Full access is on"')
		expect(active.match(/<(?:button|textarea)\b[^>]*>/g)).toEqual(
			normal.match(/<(?:button|textarea)\b[^>]*>/g),
		)
	}
})

it('offers an empty queue only during work and gives approval controls priority', () => {
	expect(render({ running: true })).toContain('aria-label="Queue a task"')
	expect(render({ running: false })).not.toContain('Queue a task')
	expect(
		render({ running: true, approval: { id: 'p1', title: 'Allow?', once: false } }),
	).not.toContain('Queue a task')
	expect(render({ running: true })).not.toContain('aria-label="Next task"')
})

it('marks only active work for the status shimmer', () => {
	expect(render({ running: true, step: 'Opening app' })).toContain('data-working="true"')
	expect(render({ running: true })).toContain('class="control-mark" data-working="true"')
	expect(render({ running: true, paused: true })).toContain(
		'class="control-mark" data-working="false"',
	)
	expect(render({ running: false })).not.toContain('data-working="true"')
	expect(render({ running: false, result: 'Done.' })).not.toContain('data-working="true"')
	expect(render({ running: true, error: 'Stopped.' })).not.toContain('data-working="true"')
	expect(render({ running: true, paused: true })).not.toContain('data-working="true"')
	expect(
		render({ running: true, approval: { id: 'one', title: 'Allow?', once: true } }),
	).not.toContain('data-working="true"')
	vi.spyOn(voice, 'useControlBarVoice').mockReturnValue({
		phase: 'listening',
		sharingScreen: false,
		ask: vi.fn(),
		toggle: vi.fn(),
		cancel: vi.fn(),
	})
	const workingWithMic = render({ running: true, continuous: true })
	expect(workingWithMic).toContain('data-working="true"')
	expect(workingWithMic).toContain('data-listening="false"')
	const notchListening = render({
		running: false,
		continuous: true,
		notch: { width: 221, height: 28 },
	})
	expect(notchListening).not.toContain('<span>Listening</span>')
	expect(notchListening).toContain('class="sr-only">Microphone listening</span>')
	expect(notchListening).toMatch(/control-notch-wave[^>]*data-audio="false"/)
	expect(notchListening).toMatch(/<textarea[^>]*data-over-status="true"/)
	expect(notchListening).toContain('aria-pressed="true"')
	const notchWorking = render({
		running: true,
		continuous: true,
		step: 'Opening the application',
		notch: { width: 221, height: 28 },
	})
	expect(notchWorking).toContain('>Working…</span>')
	expect(notchWorking).toContain('title="Opening the application"')
	expect(notchWorking).toContain('aria-pressed="true"')
	expect(notchWorking).not.toContain('control-notch-wave')
	const listening = render({ running: false, continuous: true })
	expect(listening).toContain('data-listening="true"')
	expect(listening).toContain('>Listening</span>')
	expect(listening).not.toContain('Control computer')
	expect(listening).toContain('data-over-status="true"')
	expect(listening).not.toContain('Listening ·')
	expect(listening).not.toContain('data-working="true"')
	vi.restoreAllMocks()
})

it('keeps the active task and separates a voice answer from approvals and errors', () => {
	const state = { running: true, voiceNote: { id: 'speech', text: 'Four.' } }
	const html = render(state)
	expect(html).toContain('data-working="true"')
	expect(html).toContain('Four.')
	expect(render({ ...state, approval: { id: 'one', title: 'Allow?', once: true } })).not.toContain(
		'Four.',
	)
	expect(render({ ...state, error: 'Stopped.' })).not.toContain('Four.')
})

it.each([
	['waiting', 'Waiting for reply…'],
	['sent', 'Audio packets sent'],
] as const)('keeps routine %s feedback out of the listening bar', (_activity, noisyLabel) => {
	const api = {
		...bridge(),
		planVoiceStart: vi.fn(),
		screenVoicePrepare: vi.fn(),
		screenVoiceStart: vi.fn(),
		screenVoiceEvent: vi.fn(),
	}
	let firstRender = true
	vi.spyOn(voice, 'useControlBarVoice').mockImplementation((_api, callbacks) => {
		if (firstRender) {
			firstRender = false
			callbacks.onActivity?.(_activity)
		}
		return {
			phase: 'listening',
			sharingScreen: true,
			ask: vi.fn(),
			toggle: vi.fn(),
			cancel: vi.fn(),
		}
	})
	try {
		const html = render({ running: false, continuous: true, shareScreenAvailable: true }, api)
		expect(html).not.toContain(noisyLabel)
		expect(html).toContain('Listening')
		expect(html).toContain('aria-label="Mute microphone and stop screen sharing"')
		expect(html).toContain('aria-pressed="true"')
		firstRender = true
		const notch = render(
			{
				running: false,
				continuous: true,
				shareScreenAvailable: true,
				notch: { width: 221, height: 28 },
			},
			api,
		)
		expect(notch).not.toContain(noisyLabel)
		expect(notch).toMatch(/control-notch-wave[^>]*data-audio="false"/)
	} finally {
		vi.restoreAllMocks()
	}
})

it.each([
	['stalled', 'Voice connection stalled. Restart listening.'],
	['screenStalled', 'Waiting for screen…'],
	['unanswered', 'No reply yet'],
	['low', 'No reply yet'],
] as const)('retains useful %s feedback', (_activity, usefulLabel) => {
	const api = {
		...bridge(),
		planVoiceStart: vi.fn(),
		screenVoicePrepare: vi.fn(),
		screenVoiceStart: vi.fn(),
		screenVoiceEvent: vi.fn(),
	}
	let firstRender = true
	vi.spyOn(voice, 'useControlBarVoice').mockImplementation((_api, callbacks) => {
		if (firstRender) {
			firstRender = false
			callbacks.onActivity?.(_activity)
		}
		return {
			phase: 'listening',
			sharingScreen: true,
			ask: vi.fn(),
			toggle: vi.fn(),
			cancel: vi.fn(),
		}
	})
	try {
		const html = render({ running: false, continuous: true, shareScreenAvailable: true }, api)
		expect(html).toContain(usefulLabel)
		expect(html).toContain('aria-label="Mute microphone and stop screen sharing"')
		firstRender = true
		const notch = render(
			{
				running: false,
				continuous: true,
				shareScreenAvailable: true,
				notch: { width: 221, height: 28 },
			},
			api,
		)
		expect(notch).toContain(usefulLabel)
		if (_activity === 'screenStalled') expect(notch).toContain('>Screen paused</span>')
		if (_activity === 'stalled') expect(notch).toContain('>Restart voice</span>')
		expect(notch).toContain('aria-label="Mute microphone and stop screen sharing"')
		expect(notch).not.toContain('control-notch-wave')
	} finally {
		vi.restoreAllMocks()
	}
})

it('renders only the approval choices offered by the host, with inert details and no default action', () => {
	const api = bridge()
	const approval = {
		id: 'one',
		title: 'Control an app?',
		detail: '<button>Continue</button>',
		once: false,
	}
	const html = render({ running: true, approval }, api)
	expect(html).toContain('Waiting for permission')
	expect(html).not.toContain('Control computer')
	expect(html).toMatch(/<textarea[^>]*hidden[^>]*disabled/)
	expect(html).toContain('Control an app?')
	expect(html).toContain('&lt;button&gt;Continue&lt;/button&gt;')
	expect(html).toContain('>Deny<')
	expect(html).toContain('>Allow<')
	expect(html).not.toContain('Allow once')
	expect(render({ running: true, approval: { ...approval, once: true } }, api)).toContain(
		'>Allow once<',
	)
	expect(api.answer).not.toHaveBeenCalled()
})

it('shows natural reply text without formatting, navigation, markup, or reply controls', () => {
	const result = '## **Selam Codex!**\n\n[All done](https://invalid.example).\n\n<img src=x>'
	const html = render({ running: false, result })
	expect(html).toContain('class="control-note control-reply" aria-label="Reply">Selam Codex!')
	expect(html).toContain('All done.')
	expect(html).not.toMatch(/\*\*|<h2|<a\s|invalid\.example|<img|Show full reply/)
	const blocks = render({
		running: false,
		result: 'First paragraph.\n\nSecond paragraph.\n\n```js\nconst x = 1 < 2\n```',
	})
	expect(blocks).toContain('First paragraph.\nSecond paragraph.\nconst x = 1 &lt; 2')
	const long = 'A full sentence. '.repeat(40).trim()
	expect(render({ running: false, result: long })).toContain(long)
	expect(render({ running: false, error: 'Task stopped.' })).toContain('role="alert">Task stopped.')
})

it('renews the reply timer for a new delivery of the same words, never for a status update', () => {
	// React keys are consumed by reconciliation and do not appear in static HTML.
	function noteKey(state: ControlBarState) {
		let key: string | null | undefined
		function visit(node: ReactNode) {
			if (Array.isArray(node)) return node.forEach(visit)
			if (!isValidElement<{ label?: string; children?: ReactNode }>(node)) return
			if (node.props.label === 'Task result') key = node.key
			else visit(node.props.children)
		}
		function Capture() {
			visit(ControlBarView({ state, api: bridge() }))
			return null
		}
		renderToStaticMarkup(createElement(Capture))
		return key
	}
	const delivery = { running: false, result: 'TextEdit', replyId: 'first' }
	const first = noteKey(delivery)
	expect(first).toBe('first')
	expect(noteKey({ ...delivery, docked: true })).toBe(first)
	expect(noteKey({ ...delivery, replyId: 'next' })).toBe('next')
	expect(noteKey({ running: false, result: delivery.result })).toBe(delivery.result)
})

it('lets the error of a finished task go away, and keeps one about a running task', () => {
	function note(state: ControlBarState) {
		let found: { durationMs?: number; paused?: boolean } | undefined
		function visit(node: ReactNode) {
			if (Array.isArray(node)) return node.forEach(visit)
			if (
				!isValidElement<{
					label?: string
					durationMs?: number
					paused?: boolean
					children?: ReactNode
				}>(node)
			)
				return
			if (node.props.label === 'Task notice') found = node.props
			else visit(node.props.children)
		}
		function Capture() {
			visit(ControlBarView({ state, api: bridge() }))
			return null
		}
		renderToStaticMarkup(createElement(Capture))
		return found
	}
	const error = 'I couldn’t verify the click. Check the control before trying again.'
	expect(note({ running: false, error })).toMatchObject({ durationMs: 12000, paused: false })
	expect(note({ running: true, error })).toMatchObject({ paused: true })
	expect(note({ running: false })).toBeUndefined()
})

it('does not replace a new approval with a late snapshot or apply a snapshot after teardown', async () => {
	for (const publish of [true, false]) {
		const snapshot = Promise.resolve({ running: false })
		let notify!: (state: ControlBarState) => void
		const off = vi.fn()
		const show = vi.fn()
		const disconnect = watchControlBar(
			{
				state: () => snapshot,
				onState(listener) {
					notify = listener
					return off
				},
			},
			show,
		)
		if (publish) notify({ running: true, approval: { id: 'abc', title: 'Allow?', once: true } })
		else disconnect()
		await snapshot
		expect(show).toHaveBeenCalledTimes(publish ? 1 : 0)
		if (publish) {
			expect(show.mock.calls[0]?.[0].approval.id).toBe('abc')
			disconnect()
		}
		expect(off).toHaveBeenCalledOnce()
	}
})
it('offers mute alongside stop during continuous tasks and does not open the mic on mount', () => {
	const api = { ...bridge(), planVoiceStart: vi.fn() }
	const html = render({ running: true, continuous: true }, api)
	expect(html).toContain('aria-label="Unmute microphone"')
	expect(html).toContain('aria-label="Stop task"')
	expect(render({ running: false, continuous: true }, api)).toContain('Send after a pause.')
	expect(api.voiceStart).not.toHaveBeenCalled()
	expect(api.planVoiceStart).not.toHaveBeenCalled()
})

it('shows the active screen share and lets the user stop it alongside a busy task', () => {
	vi.spyOn(voice, 'useControlBarVoice').mockReturnValue({
		phase: 'listening',
		sharingScreen: true,
		ask: vi.fn(),
		toggle: vi.fn(),
		cancel: vi.fn(),
	})
	try {
		const api = {
			...bridge(),
			planVoiceStart: vi.fn(),
			screenVoicePrepare: vi.fn(),
			screenVoiceStart: vi.fn(),
			screenVoiceEvent: vi.fn(),
		}
		const html = render(
			{
				running: true,
				continuous: true,
				shareScreenAvailable: true,
				step: 'Clicking',
				app: 'Microsoft Teams',
			},
			api,
		)
		const [pill, notes] = html.split('<div class="control-notes"')
		expect(pill).toContain('>Clicking</span>')
		expect(pill).toContain('title="Microsoft Teams · Clicking"')
		expect(pill).toContain('aria-label="Sharing your entire display and microphone with ChatGPT"')
		expect(pill).toContain('title="Sharing your entire display and microphone with ChatGPT"')
		expect(notes).not.toContain('control-screen-sharing')
		expect(html).not.toContain('Control computer')
		expect(html).toContain('aria-label="Mute microphone and stop screen sharing"')
		expect(html).toContain('aria-label="Stop task"')
		expect(api.screenVoiceStart).not.toHaveBeenCalled()
	} finally {
		vi.restoreAllMocks()
	}
})

it('labels display sharing pending capture and requires a choice when idle', () => {
	const api = {
		...bridge(),
		planVoiceStart: vi.fn(),
		screenVoicePrepare: vi.fn(),
		screenVoiceStart: vi.fn(),
		screenVoiceEvent: vi.fn(),
	}
	const state = { running: false, continuous: true, shareScreenAvailable: true }
	const idle = render(state, api)
	expect(idle).toContain('aria-label="Choose voice input"')
	expect(api.screenVoicePrepare).not.toHaveBeenCalled()
	vi.spyOn(voice, 'useControlBarVoice').mockReturnValue({
		phase: 'starting',
		sharingScreen: true,
		ask: vi.fn(),
		toggle: vi.fn(),
		cancel: vi.fn(),
	})
	try {
		const pending = render(state, api)
		expect(pending).toContain('Starting display and microphone sharing with ChatGPT')
		expect(pending).toContain('aria-label="Mute microphone and stop screen sharing"')
		const notch = render({ ...state, notch: { width: 221, height: 28 } }, api)
		expect(notch).toContain('title="Starting voice…"')
		expect(notch).toContain('<span>Starting…</span>')
		expect(notch).not.toContain('Microphone listening')
		expect(notch).not.toContain('control-notch-wave')
		expect(notch).toContain('class="control-action control-mic" data-active="false"')
		expect(
			render(
				{
					...state,
					running: true,
					step: 'Listening',
					notch: { width: 221, height: 28 },
				},
				api,
			),
		).not.toContain('control-notch-wave')
	} finally {
		vi.restoreAllMocks()
	}
})

it('shows measured audio in the notch status and keeps a separate mute button', () => {
	let firstRender = true
	vi.spyOn(voice, 'useControlBarVoice').mockImplementation((_api, callbacks) => {
		if (firstRender) {
			firstRender = false
			callbacks.onActivity?.('audio')
		}
		return {
			phase: 'listening',
			sharingScreen: true,
			ask: vi.fn(),
			toggle: vi.fn(),
			cancel: vi.fn(),
		}
	})
	try {
		const html = render({
			running: false,
			continuous: true,
			notch: { width: 221, height: 28 },
		})
		const [left, right] = html.split('<div class="control-actions"')
		expect(left).toMatch(/control-notch-wave[^>]*data-audio="true"/)
		expect(right).toContain('aria-label="Mute microphone and stop screen sharing"')
		expect(right).not.toContain('control-wave')
	} finally {
		vi.restoreAllMocks()
	}
})

describe('typed screen questions', () => {
	afterEach(() => {
		vi.restoreAllMocks()
		vi.unstubAllGlobals()
	})

	const state = { running: false, continuous: true, shareScreenAvailable: true }
	function screenApi() {
		return {
			...bridge(),
			screenVoicePrepare: vi.fn(),
			screenQuestionStart: vi.fn(),
			screenQuestionEvent: vi.fn(),
			onScreenQuestionEnded: vi.fn(),
		}
	}

	it('offers a separate display action beside Send for an idle draft, without auto-sharing', () => {
		const api = screenApi()
		expect(render(state, api)).not.toContain('Ask about screen')
		vi.stubGlobal('document', { hidden: false })
		const hook = vi.spyOn(voice, 'useControlBarVoice')
		function withDraft(snapshot: ControlBarState, phase: 'listening' | 'off' = 'off') {
			const session = {
				phase,
				sharingScreen: false,
				toggle: vi.fn(),
				cancel: vi.fn(),
				ask: vi.fn(),
			}
			hook.mockReturnValue(session).mockImplementationOnce((_bridge, callbacks) => {
				callbacks.onTranscript('No, not that window', -1)
				return session
			})
			return render(snapshot, api)
		}
		const draft = withDraft(state)
		expect(draft).toMatch(/aria-label="Ask about screen".*aria-label="Send request"/)
		expect(draft).toContain('Shares your entire display with ChatGPT for this question')
		expect(withDraft(state, 'listening')).not.toContain('Ask about screen')
		expect(withDraft({ ...state, running: true })).not.toContain('Ask about screen')
		expect(withDraft({ ...state, shareScreenAvailable: false })).not.toContain('Ask about screen')
		expect(api.screenVoicePrepare).not.toHaveBeenCalled()
		expect(api.send).not.toHaveBeenCalled()
	})

	// Exercise the real editor and button callbacks in the server renderer, without a DOM.
	function typed(snapshot: ControlBarState, api: ControlBarApi, submit = false) {
		const buttons = new Map<string, () => void>()
		let entered = false
		function visit(node: ReactNode) {
			if (Array.isArray(node)) return node.forEach(visit)
			if (!isValidElement<Record<string, unknown>>(node)) return
			if (node.type === 'textarea' && !entered) {
				entered = true
				const change = node.props.onChange as (event: { target: { value: string } }) => void
				change({ target: { value: 'What is on screen?' } })
			}
			if (node.type === 'button' && typeof node.props['aria-label'] === 'string')
				buttons.set(node.props['aria-label'], node.props.onClick as () => void)
			visit(node.props.children as ReactNode)
		}
		function Editor() {
			const view = ControlBarView({ state: snapshot, api })
			buttons.clear()
			visit(view)
			if (submit) buttons.get('Ask about screen')?.()
			return view
		}
		const html = renderToStaticMarkup(createElement(Editor))
		return { html, buttons }
	}

	function live() {
		vi.stubGlobal('document', { hidden: false })
		const api = {
			...screenApi(),
			planVoiceStart: vi.fn(),
			screenVoiceStart: vi.fn(),
			screenVoiceEvent: vi.fn(),
			screenVoiceAsk: vi.fn(),
			onScreenVoiceAnswer: vi.fn(),
		}
		const session = {
			phase: 'listening',
			sharingScreen: true,
			toggle: vi.fn(),
			cancel: vi.fn(),
			ask: vi.fn(),
		} as const
		const hook = vi.spyOn(voice, 'useControlBarVoice').mockReturnValue(session)
		const oneShot = vi.fn()
		vi.spyOn(questions, 'useScreenQuestion').mockReturnValue({
			phase: undefined,
			ask: oneShot,
			cancel: vi.fn(),
		})
		return { api, session, hook, oneShot }
	}

	it('uses only the listening peer after a typed draft and an explicit Ask click', async () => {
		const { api, session, oneShot } = live()
		expect(render(state, api)).not.toContain('Ask about screen')
		const { html, buttons } = typed(state, api)
		expect(html).toContain(
			'Ask in this live session · Uses the display already shared. Microphone stays on.',
		)
		expect(html).toContain('Mute microphone and stop screen sharing')
		expect(html).toContain('Send request')
		expect(session.ask).not.toHaveBeenCalled()
		session.ask.mockResolvedValueOnce(false)
		buttons.get('Ask about screen')?.()
		buttons.get('Ask about screen')?.()
		buttons.get('Send request')?.()
		expect(session.ask).toHaveBeenCalledExactlyOnceWith('What is on screen?')
		expect(api.send).not.toHaveBeenCalled()
		await Promise.resolve()
		expect(oneShot).not.toHaveBeenCalled()
		expect(session.toggle).not.toHaveBeenCalled()
		expect(api.screenVoicePrepare).not.toHaveBeenCalled()
		expect(api.send).not.toHaveBeenCalled()
		buttons.get('Send request')?.()
		expect(api.send).toHaveBeenCalledExactlyOnceWith('What is on screen?', undefined)
	})

	it('never substitutes an idle screen share when the live path is unavailable', () => {
		const { api, session, hook, oneShot } = live()
		const { buttons } = typed(state, api)
		vi.stubGlobal('document', { hidden: true })
		buttons.get('Ask about screen')?.()
		expect(session.ask).not.toHaveBeenCalled()
		expect(oneShot).not.toHaveBeenCalled()
		vi.stubGlobal('document', { hidden: false })
		expect(typed({ ...state, running: true }, api).html).not.toContain('Ask about screen')
		expect(typed({ ...state, shareScreenAvailable: false }, api).html).not.toContain(
			'Ask about screen',
		)
		expect(typed(state, { ...api, screenVoiceAsk: undefined }).html).not.toContain(
			'Ask about screen',
		)
		expect(typed(state, { ...api, onScreenVoiceAnswer: undefined }).html).not.toContain(
			'Ask about screen',
		)
		hook.mockReturnValue({ ...session, phase: 'starting' })
		expect(typed(state, api).html).not.toContain('Ask about screen')
		hook.mockReturnValue({ ...session, sharingScreen: false })
		expect(typed(state, api).html).not.toContain('Ask about screen')
	})

	it('locks the draft and cancels the live share instead of stopping a desktop task while awaiting a reply', () => {
		const { api, session, oneShot } = live()
		const release = new Promise<boolean>((resolve) => {
			session.cancel.mockImplementation(() => resolve(false))
		})
		session.ask.mockReturnValue(release)
		const { html, buttons } = typed(state, api, true)
		expect(session.ask).toHaveBeenCalledExactlyOnceWith('What is on screen?')
		expect(html).toContain('Sharing your entire display and microphone with ChatGPT')
		expect(html).toContain('Working…')
		expect(html).not.toContain('Reading screen…')
		expect(html).toMatch(/<textarea[^>]*disabled[^>]*>What is on screen\?<\/textarea>/)
		expect(html).not.toMatch(/Stop task|Send request|Ask about screen|Queue a task/)
		buttons.get('Cancel question and stop sharing')?.()
		expect(session.cancel).toHaveBeenCalledOnce()
		expect(api.stop).not.toHaveBeenCalled()
		expect(oneShot).not.toHaveBeenCalled()
	})

	it('never offers an interrupted spoken correction as a typed live question', () => {
		const { api, session, hook } = live()
		hook.mockImplementationOnce((_bridge, callbacks) => {
			callbacks.onTranscript('No, not that window', -1)
			return session
		})
		const html = render(state, api)
		expect(html).toContain('No, not that window')
		expect(html).not.toContain('Ask about screen')
		expect(session.ask).not.toHaveBeenCalled()
	})

	it.each(['starting', 'sharing'] as const)(
		'shows share status and cancel during %s with no microphone control',
		(phase) => {
			vi.spyOn(questions, 'useScreenQuestion').mockReturnValue({
				phase,
				ask: vi.fn(),
				cancel: vi.fn(),
			})
			const html = render(state, screenApi())
			expect(html).toContain('Working…')
			expect(html).not.toMatch(/Reading screen|Starting screen share/)
			expect(html).toContain('class="control-screen-sharing"')
			expect(html).toContain('aria-label="Cancel screen question"')
			expect(html).toContain('with ChatGPT')
			expect(html).not.toMatch(/microphone|control-mic|Send request|Stop task/i)
		},
	)
})

describe('private dictation', () => {
	afterEach(() => {
		vi.restoreAllMocks()
		vi.unstubAllGlobals()
	})

	function spoken(state: ControlBarState, token?: number, hidden = false, api = bridge()) {
		vi.stubGlobal('document', { hidden })
		const listening = {
			phase: 'listening',
			sharingScreen: false,
			ask: vi.fn(),
			toggle: vi.fn(),
			cancel: vi.fn(),
		} as const
		vi.spyOn(voice, 'useControlBarVoice')
			.mockReturnValue(listening)
			.mockImplementationOnce((_bridge, callbacks) => {
				callbacks.onTranscript('private spoken words', token)
				return listening
			})
		const html = render(state, api)
		expect(html).not.toContain('private spoken words')
		expect(html).not.toContain('Speech preview')
		expect(html).not.toContain('Review your follow-up')
		return { api, html }
	}

	it.each([
		[false, 0],
		[false, undefined],
		[false, -1],
		[true, 24],
	] as const)(
		'asks to repeat blocked speech without sending or filling a draft (running %s, token %s)',
		(running, token) => {
			const { api, html } = spoken({ running, continuous: true }, token)
			expect(api.send).not.toHaveBeenCalled()
			expect(html).toContain('Could you repeat that?')
		},
	)

	it('keeps an interrupted correction as an editable draft without sending it', () => {
		vi.stubGlobal('document', { hidden: false })
		const api = bridge()
		const listening = {
			phase: 'listening',
			sharingScreen: false,
			ask: vi.fn(),
			toggle: vi.fn(),
			cancel: vi.fn(),
		} as const
		vi.spyOn(voice, 'useControlBarVoice')
			.mockReturnValue(listening)
			.mockImplementationOnce((_bridge, callbacks) => {
				callbacks.onTranscript('No, not that window', -1)
				return listening
			})
		const html = render({ running: true, continuous: true }, api)
		expect(html).toContain('No, not that window')
		expect(html).not.toContain('control-status')
		expect(html).not.toContain('Control computer')
		expect(html).not.toMatch(/<textarea[^>]*(?:hidden|disabled|data-over-status)/)
		expect(api.send).not.toHaveBeenCalled()
	})

	it('does not turn a failed spoken request into an editable draft', () => {
		const api = bridge()
		api.send = vi.fn(() => {
			throw new Error('private error')
		})
		const { html } = spoken({ running: false, continuous: true }, 12, false, api)
		expect(html).toContain('Couldn’t send the request.')
		expect(html).not.toContain('private error')
	})

	it('keeps the task error outside the expiring repeat notice', () => {
		const { html } = spoken({ running: false, continuous: true, error: 'Task stopped.' }, 0)
		expect(html).toContain('role="alert">Task stopped.')
		expect(html).toContain('role="alert">Could you repeat that?')
		expect(html.indexOf('role="alert">Task stopped.')).toBeLessThan(
			html.indexOf('aria-label="Notice"'),
		)
	})

	it('shows a matching task error only once', () => {
		const { html } = spoken(
			{ running: false, continuous: true, error: 'Could you repeat that?' },
			0,
		)
		expect(html.match(/Could you repeat that\?/g)).toHaveLength(1)
		expect(html).not.toContain('aria-label="Notice"')
	})

	it('drops late speech silently after hiding', () => {
		const { api, html } = spoken({ running: false, continuous: true }, 12, true)
		expect(api.send).not.toHaveBeenCalled()
		expect(html).not.toContain('Could you repeat that?')
	})

	it.each([
		[true, 12],
		[false, undefined],
	] as const)(
		'sends an eligible utterance once without rendering it (continuous %s)',
		(continuous, token) => {
			const { api, html } = spoken({ running: false, continuous }, token)
			expect(api.send).toHaveBeenCalledExactlyOnceWith('private spoken words', token)
			expect(html).not.toContain('Could you repeat that?')
		},
	)
})
