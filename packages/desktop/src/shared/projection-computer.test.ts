import { expect, it } from 'vitest'
import {
	type ComputerFrameView,
	MAX_COMPUTER_FRAMES,
	MAX_COMPUTER_STEPS,
	readComputerBackend,
	readComputerPointer,
	readComputerStep,
} from './computer-protocol.js'
import { applyEvent, emptyThread } from './projection.js'

it('only accepts delivered pointer events with a session and finite desktop coordinates', () => {
	const point = { kind: 'click', x: -251.5, y: 452 }
	const wire = { sessionId: 's', ...point, text: 'private' }
	expect(readComputerPointer(wire)).toEqual({ sessionId: 's', point })
	for (const bad of [
		{ sessionId: '' },
		{ x: null },
		{ y: Number.POSITIVE_INFINITY },
		{ kind: 'unknown' },
	])
		expect(readComputerPointer({ ...wire, ...bad })).toBeUndefined()
})

const frame = (n: number): ComputerFrameView => ({
	sessionId: 's',
	toolCallId: `call-${n}`,
	frameId: `s${n}`,
	action: 'Click',
	mimeType: 'image/png',
	data: 'AAAA',
	width: 4,
	height: 4,
	point: { x: 0.5, y: 0.5 },
})

it('keeps what the model saw after its newest computer actions, and no more than a few', () => {
	let thread = emptyThread()
	for (let n = 0; n < MAX_COMPUTER_FRAMES + 4; n++)
		thread = applyEvent(thread, { kind: 'computer-frame', sessionId: 's', frame: frame(n) })
	expect(thread.computerFrames).toHaveLength(MAX_COMPUTER_FRAMES)
	expect(thread.computerFrames?.[0]?.toolCallId).toBe('call-4')
	expect(thread.computerFrames?.at(-1)?.toolCallId).toBe(`call-${MAX_COMPUTER_FRAMES + 3}`)
})

it('holds the applications a conversation allowed and used', () => {
	const thread = applyEvent(emptyThread(), {
		kind: 'computer-apps',
		sessionId: 's',
		granted: ['Notepad'],
		used: ['Notepad', 'Edge'],
	})
	expect(thread.computerApps).toEqual({ granted: ['Notepad'], used: ['Notepad', 'Edge'] })
})

it('keeps validated backend details for the session panel', () => {
	const backend = readComputerBackend({
		sessionId: 's',
		backend: 'powershell',
		version: '5.1',
		fallbackReason: 'Pinned build unavailable',
		capabilities: { windowInput: false, uiTree: false, regionCapture: false },
	})
	expect(backend?.fallbackReason).toBe('Pinned build unavailable')
	if (!backend) throw new Error('backend notice did not parse')
	const thread = applyEvent(emptyThread(), { kind: 'computer-backend', sessionId: 's', backend })
	expect(thread.computerBackend).toEqual(backend)
	expect(readComputerBackend({ ...backend, capabilities: {} })).toBeUndefined()
})

it('reads a step only when it has a conversation, an action and a known verdict', () => {
	const ok = {
		sessionId: 's',
		at: '2026-12-06T10:00:00.000Z',
		action: 'typed 12 characters',
		verdict: 'sent',
		app: 'Notes',
		control: 'Body',
		note: 'x\u0000y',
		extra: 'ignored',
	}
	expect(readComputerStep(ok)).toEqual({
		sessionId: 's',
		at: '2026-12-06T10:00:00.000Z',
		action: 'typed 12 characters',
		verdict: 'sent',
		app: 'Notes',
		control: 'Body',
		note: 'x y',
	})
	expect(readComputerStep({ ...ok, verdict: 'great' })).toBeUndefined()
	expect(readComputerStep({ ...ok, action: '' })).toBeUndefined()
	expect(readComputerStep(null)).toBeUndefined()
})

it('lists the newest steps of a conversation, no more than the cap', () => {
	let thread = emptyThread()
	for (let n = 0; n < MAX_COMPUTER_STEPS + 5; n++)
		thread = applyEvent(thread, {
			kind: 'computer-step',
			sessionId: 's',
			step: { sessionId: 's', at: `t${n}`, action: `step ${n}`, verdict: 'sent' },
		})
	expect(thread.computerSteps).toHaveLength(MAX_COMPUTER_STEPS)
	expect(thread.computerSteps?.[0]?.action).toBe('step 5')
})
