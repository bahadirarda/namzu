import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { ControlBarApi, ControlBarState } from '../shared/control-bar.js'
import { ControlBarView, watchControlBar } from './control-bar.js'

function bridge(): ControlBarApi {
	return {
		state: vi.fn(),
		onState: vi.fn(),
		send: vi.fn(),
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
	expect(active).toMatch(/<textarea[^>]*disabled/)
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

it('keeps short replies visible and offers expansion for long, multiline, plain text', () => {
	expect(render({ running: false, result: 'All done.' })).toContain('All done.')
	expect(render({ running: false, result: 'All done.' })).not.toContain('Show full reply')
	for (const result of ['<img src=x>\n2\n3\n4', 'word '.repeat(40)]) {
		const html = render({ running: false, result })
		expect(html).toContain('aria-expanded="false"')
		expect(html).toContain('Show full reply')
		expect(html).not.toContain('<img')
	}
	expect(render({ running: false, error: 'Task stopped.' })).toContain('role="alert">Task stopped.')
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
