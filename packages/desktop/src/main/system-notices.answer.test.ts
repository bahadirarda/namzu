import { describe, expect, it } from 'vitest'
import type { PermissionView } from '../shared/protocol.js'
import { type NoticePayload, SystemNotices } from './system-notices.js'

type Call = PermissionView['calls'][number]

const command = (value: string, more: Partial<Call> = {}): Call => ({
	id: 'call-1',
	name: 'bash',
	input: { command: value },
	isDestructive: false,
	...more,
})

function setup(call: Call = command('pnpm test')) {
	const state = { locked: false, computer: false }
	const waiting: PermissionView[] = [
		{ id: 'request-1', sessionId: 'a', projectId: 'p', calls: [call] },
	]
	const answered: [string, string, string][] = []
	const opened: string[] = []
	const shown: {
		payload: NoticePayload
		action?: (index: number, left: boolean) => void
	}[] = []
	const timers: (() => void)[] = []
	const notices = new SystemNotices({
		supported: () => true,
		windowFocused: () => false,
		locked: () => state.locked,
		computerInUse: () => state.computer,
		show: (payload, _click, action) => {
			shown.push({ payload, ...(action ? { action } : {}) })
			return { close: () => {} }
		},
		requests: () => waiting,
		answer: (conversation, request, outcome) => answered.push([conversation, request, outcome]),
		now: () => 0,
		schedule: (_ms, run) => {
			timers.push(run)
			return () => {}
		},
		settings: () => ({
			permission: 'banner',
			question: 'banner',
			failed: 'banner',
			finished: 'banner',
			sound: false,
		}),
		projectName: () => 'Alpha',
		open: (id) => opened.push(id),
	})
	const raise = () => {
		notices.needsYou(['a'])
		for (const run of timers.splice(0)) run()
		const last = shown.at(-1)
		if (!last) throw new Error('Nothing was shown')
		return last
	}
	const press = (index: number, left = false) => shown.at(-1)?.action?.(index, left)
	return { notices, state, waiting, answered, opened, shown, raise, press }
}

const ALLOW = 0
const DENY = 1

describe('answering a request from its notification', () => {
	it('allows or denies the request it names', () => {
		for (const [index, outcome] of [
			[ALLOW, 'approve'],
			[DENY, 'reject'],
		] as const) {
			const { raise, press, answered } = setup()
			expect(raise().payload.body).toContain('pnpm test')
			press(index)
			expect(answered).toEqual([['a', 'request-1', outcome]])
		}
	})

	it('changes nothing once that request no longer waits, also when another does', () => {
		const { raise, press, answered, opened, waiting } = setup()
		raise()
		waiting.splice(0, 1, {
			id: 'request-2',
			sessionId: 'a',
			projectId: 'p',
			calls: [command('pnpm publish')],
		})
		press(ALLOW)
		press(DENY)
		expect(answered).toEqual([])
		expect(opened).toEqual([])
	})

	it.each([
		['the notification had left the screen', { left: true }],
		['the screen is locked', { locked: true }],
		['the agent is driving the computer', { computer: true }],
	])('opens the card instead of allowing when %s, and still denies', (_name, when) => {
		const { raise, press, answered, opened, state } = setup()
		raise()
		state.locked = 'locked' in when
		state.computer = 'computer' in when
		press(ALLOW, 'left' in when)
		expect(answered).toEqual([])
		expect(opened).toEqual(['a'])
		press(DENY, 'left' in when)
		expect(answered).toEqual([['a', 'request-1', 'reject']])
	})

	it('counts a yes that arrives after the app took the notification back as late', () => {
		const { notices, raise, answered, opened, shown, state } = setup()
		raise()
		const first = shown[0]
		state.locked = true
		notices.screenLocked()
		state.locked = false
		first?.action?.(ALLOW, false)
		expect(answered).toEqual([])
		expect(opened).toEqual(['a'])
	})

	it('offers no buttons and no words from the conversation on a locked screen', () => {
		const { raise, state } = setup()
		state.locked = true
		const { payload } = raise()
		expect(payload.actions).toBeUndefined()
		expect(payload.body).not.toContain('pnpm test')
	})

	it.each([
		['deletes', command('rm -rf build')],
		['is marked destructive', command('pnpm clean', { isDestructive: true })],
		['is asked about every time', command('pnpm test', { alwaysAsk: true })],
		['only the person can judge', command('pnpm test', { personOnly: true })],
		['does not fit on the line', command(`echo ${'x'.repeat(200)}`)],
		['runs in another folder', command('pnpm test', { input: { command: 'pnpm test', cwd: '/' } })],
		['hides a character', command('echo a\u202eb')],
		['is for a tool that may send', command('x', { name: 'send_message' })],
	])('offers no button for a command that %s', (_name, call) => {
		expect(setup(call).raise().payload.actions).toBeUndefined()
	})
})
