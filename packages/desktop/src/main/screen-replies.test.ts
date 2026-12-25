import { describe, expect, it, vi } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import { ScreenReplies, screenReply } from './screen-replies.js'
import { actionReplyPlacement, replyPage, replyPlacement } from './screen-reply-window.js'

vi.mock('electron', () => ({}))

const prompt = { kind: 'prompt', sessionId: 's', prompt: 'Use the calculator' } as const
const turn = (
	update: Extract<DesktopEvent, { kind: 'update' }>['update'],
	sessionId = 's',
): DesktopEvent => ({
	kind: 'update',
	sessionId,
	projectId: 'p',
	update,
})
const use = (title = 'computer_task', id = 's') =>
	turn(
		{
			kind: 'tool_call',
			title,
			toolCallId: 'call',
			status: 'pending',
			view: { kind: 'generic', label: 'private task' },
		},
		id,
	)
const end = turn({ kind: 'turn_ended', stopReason: 'end_turn', result: '**3.973**' })

function setup() {
	const hide = vi.fn()
	const host = { enabled: vi.fn(() => true), canShow: vi.fn(() => true), show: vi.fn(() => hide) }
	const replies = new ScreenReplies(host)
	const send = (...events: DesktopEvent[]) => {
		for (const event of events) replies.observe(event)
	}
	return { ...host, hide, replies, send }
}

describe('screen task replies', () => {
	it.each(['computer_use', 'computer_task'])('uses the settled answer once after %s', (tool) => {
		const { send, show, hide } = setup()
		send(prompt, use(tool), turn({ kind: 'agent_message_chunk', text: 'commentary' }))
		expect(show).not.toHaveBeenCalled()
		send(end, end)
		expect(show).toHaveBeenCalledExactlyOnceWith('3.973')
		send(prompt)
		expect(hide).toHaveBeenCalledTimes(1)
	})

	it('does not reveal replies from history, another session, ordinary chat, or a workflow wake', () => {
		const { send, show } = setup()
		send(
			use(),
			end,
			prompt,
			use('computer_use', 'other'),
			end,
			prompt,
			use('read'),
			end,
			{ ...prompt, wake: true },
			use(),
			end,
		)
		expect(show).not.toHaveBeenCalled()
	})

	it('needs opt-in for the whole turn and an eligible window at completion', () => {
		const { enabled, send, show, canShow } = setup()
		enabled.mockReturnValueOnce(false)
		send(prompt, use(), end, prompt, use())
		enabled.mockReturnValueOnce(false)
		send(end)
		canShow.mockReturnValueOnce(false)
		send(prompt, use(), end)
		expect(show).not.toHaveBeenCalled()
	})

	it('drops cancelled, failed, empty and retired results and dismisses a visible note on close', () => {
		const { send, show, hide, replies } = setup()
		for (const stopReason of ['cancelled', 'error'] as const)
			send(prompt, use(), turn({ kind: 'turn_ended', stopReason, result: 'pending' }), end)
		send(prompt, use(), turn({ kind: 'turn_ended', stopReason: 'end_turn', result: '' }), end)
		send(prompt, use(), { kind: 'turn-closed', sessionId: 's' }, end)
		expect(show).not.toHaveBeenCalled()
		send(prompt, use(), end)
		replies.close()
		replies.close()
		expect(hide).toHaveBeenCalledTimes(1)
	})

	it.each([
		' ',
		'a'.repeat(141),
		'hello\nworld',
		'<button>',
		'[go](file)',
		'https://host',
		'\u202ehello',
	])('leaves unsuitable text in chat', (text) => {
		expect(screenReply(text)).toBeUndefined()
	})
})

describe('screen note layout', () => {
	const area = { x: -1620, y: 24, width: 1620, height: 1000 }
	it('anchors short replies above or below the action, clear of the target and floating controls', () => {
		const bar = { x: -1020, y: 24, width: 460, height: 78 }
		expect(actionReplyPlacement(area, { x: -1600, y: 110 }, bar)).toMatchObject({
			below: true,
			left: false,
		})
		expect(actionReplyPlacement(area, { x: -40, y: 990 }, bar)).toMatchObject({
			below: false,
			left: true,
		})
		expect(actionReplyPlacement(area, { x: -1040, y: 40 }, bar)).toBeUndefined()
		expect(actionReplyPlacement(area, { x: 220, y: 600 }, bar)).toBeUndefined()
	})

	it('switches sides without covering the pointer and stays inside a secondary display', () => {
		expect(replyPlacement(area, { x: -8, y: 25 })).toEqual({
			left: true,
			bounds: { x: -438, y: 24, width: 410, height: 204 },
		})
		expect(replyPlacement(area, { x: -1610, y: 1010 })).toEqual({
			left: false,
			bounds: { x: -1590, y: 820, width: 410, height: 204 },
		})
		expect(replyPlacement({ ...area, width: 250 }, { x: -1450, y: 50 })).toBeUndefined()
	})
	it('has no script or reply data in the URL and supports reduced motion', () => {
		const page = replyPage(true, false, 'reduce')
		expect(page).toContain("default-src 'none'")
		expect(page).toContain('<output dir="auto"></output>')
		expect(page).not.toContain('animation:')
		expect(replyPage(false, true, 'system')).toContain('prefers-reduced-motion')
	})
})
