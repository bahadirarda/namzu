import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ScreenVoice } from './screen-voice.js'
import { parseLiveIntent, parseVoiceIntent } from './voice-intent.js'

const draft = { kind: 'draft', app: 'Terminal', text: '  Selam İstanbul!  ', at: '410,716' }
function setup(direct = true) {
	const grant = {
		insert: vi.fn(async (_signal: AbortSignal) => true),
		close: vi.fn(async () => {}),
	}
	const host = {
		direct,
		available: vi.fn(() => true),
		working: vi.fn(() => false),
		dispatch: vi.fn(),
		steer: vi.fn(),
		completed: vi.fn(),
		refresh: vi.fn(),
		failed: vi.fn(),
		targetIssue: vi.fn<() => string | undefined>(() => undefined),
		locate: vi.fn((at: { x: number; y: number }, expiresAt: number) => ({
			...at,
			expiresAt,
			screenId: 'peer',
			current: () => true,
		})),
		prepareDraft: vi.fn(async (_text: string, _point: unknown, _signal: AbortSignal) => grant),
	}
	const voice = new ScreenVoice(host)
	voice.attach('peer')
	voice.receive({ type: 'session.created', session: { id: 'peer' } })
	let n = 0
	function push(turn: number, value: unknown = draft, age = 40, picture = true) {
		const shared = {
			command_id: `draft-${++n}`,
			input_video_capture_ntp_ms: Date.now() + 2_208_988_800_000 - age,
		}
		voice.receive(
			{
				type: 'computer.commands',
				batch_seq: n,
				updates: [
					{ ...shared, op: 'begin', command_type: 'computer.text' },
					{
						...shared,
						op: 'ready',
						command: { type: 'computer.text', text: JSON.stringify(value) },
					},
				],
			},
			turn,
			picture ? { width: 1408, height: 914 } : undefined,
		)
	}
	return { voice, grant, host, push }
}
describe('Terminal drafts in a live speech session', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())
	it.each(['TextEdit', 'Notes', 'Yazı Editörü'])(
		'keeps a focused %s field on the private desktop path',
		(app) => {
			const { host, push, voice } = setup()
			const text = '  Hello "world"! '
			push(1, { ...draft, app, text })
			expect(host.prepareDraft).not.toHaveBeenCalled()
			expect(host.dispatch).toHaveBeenCalledExactlyOnceWith(
				'Type the draft in the focused text field without sending.',
				expect.objectContaining({ x: 410, y: 716, draft: { app, text } }),
			)
			push(1, { ...draft, app, text })
			expect(host.dispatch).toHaveBeenCalledTimes(1)
			voice.close()
		},
	)
	it('shows the exact literal before a reviewed field edit without making it a task instruction', () => {
		const { voice, host, push } = setup(false)
		const literal = 'Meet at 5'
		push(1, { ...draft, app: 'TextEdit', text: literal })
		const card = voice.view?.approval
		expect(card?.detail).toBe(JSON.stringify(literal))
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(voice.takeProposal(card!.id, true)).toMatchObject({
			point: { draft: { app: 'TextEdit', text: literal } },
			task: 'Type the draft in the focused text field without sending.',
		})
		voice.close()
	})
	it('treats the literal as data only, preserving intended spaces', () => {
		expect(parseLiveIntent(JSON.stringify(draft))).toEqual({
			kind: 'draft',
			app: 'Terminal',
			text: draft.text,
			at: { x: 410, y: 716 },
		})
		expect(parseVoiceIntent(JSON.stringify(draft))).toBeUndefined()
		for (const override of [
			{ app: '../Other' },
			{ send: true },
			{ at: '9999,1' },
			{ at: undefined },
			{ app: undefined },
			...[
				'',
				'   ',
				'a\r',
				'\n',
				'a\tb',
				'x\0',
				'x\u001b',
				'x\u2066',
				'a\u2029b',
				'x\uf700',
				'a'.repeat(241),
				'  /send',
				'!run',
				'$ cmd',
				' # title',
				' @all',
				'  > data',
				'-val',
			].map((text) => ({ text })),
		])
			expect(parseLiveIntent(JSON.stringify({ ...draft, ...override }))).toBeUndefined()
	})
	it.each([true, false])(
		'requires explicit review even with direct access = %s',
		async (direct) => {
			const { voice, host, grant, push } = setup(direct)
			push(1)
			await vi.advanceTimersByTimeAsync(1)
			const card = voice.view?.approval
			expect(card?.detail).toBe(JSON.stringify(draft.text))
			expect(host.prepareDraft).toHaveBeenCalledExactlyOnceWith(
				draft.text,
				expect.objectContaining({ x: 410, y: 716 }),
				expect.any(AbortSignal),
			)
			expect(grant.insert).not.toHaveBeenCalled()
			voice.takeProposal('other', true)
			expect(grant.insert).not.toHaveBeenCalled()
			expect(voice.takeProposal(card!.id, true)).toBeUndefined()
			voice.takeProposal(card!.id, true)
			await vi.advanceTimersByTimeAsync(1)
			expect(grant.insert).toHaveBeenCalledOnce()
			expect(grant.close).toHaveBeenCalledOnce()
			expect(voice.view?.result).toMatch(/Nothing was sent/)
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.steer).not.toHaveBeenCalled()
			expect(host.completed).not.toHaveBeenCalled()
			push(1)
			await vi.advanceTimersByTimeAsync(2)
			expect(host.prepareDraft).toHaveBeenCalledOnce()
			voice.close()
		},
	)
	it.each([
		'expiry',
		'display',
		'denied',
		'gap',
		'cancel',
		'interruption',
		'busy',
		'stop',
		'prompt',
	] as const)('invalidates the grant on %s', async (cause) => {
		const { voice, host, grant, push } = setup()
		push(1)
		await vi.advanceTimersByTimeAsync(1)
		const saved = voice.view!.approval!.id
		switch (cause) {
			case 'expiry':
				await vi.advanceTimersByTimeAsync(20000)
				break
			case 'display':
				host.targetIssue.mockReturnValue('moved')
				break
			case 'denied':
				voice.takeProposal(saved, false)
				break
			case 'gap':
				voice.pictureGap('peer')
				break
			case 'cancel':
				voice.close()
				break
			case 'interruption':
				push(2, { kind: 'reply', text: 'Hi' })
				break
			case 'busy':
				host.working.mockReturnValue(true)
				break
			case 'stop':
				push(2, { kind: 'stop', text: '' })
				break
			case 'prompt':
				voice.skip()
				break
		}
		voice.takeProposal(saved, true)
		await vi.advanceTimersByTimeAsync(10)
		expect(grant.insert).not.toHaveBeenCalled()
		expect(grant.close).toHaveBeenCalledOnce()
		voice.close()
	})
	it('rejects typed input, old pictures, missing pictures and missing microphone turns', () => {
		for (const mode of ['question', 'late', 'no frame', 'no speech']) {
			const { voice, host, push } = setup()
			if (mode === 'question') {
				const q = voice.ask('What is visible?')
				voice.receive({
					type: 'input.accepted',
					client_event_id: q!.eventId,
					delivery: 'inference_transport',
				})
			}
			push(mode === 'no speech' ? 0 : 1, draft, mode === 'late' ? 5100 : 100, mode !== 'no frame')
			expect(host.prepareDraft).not.toHaveBeenCalled()
			expect(host.dispatch).not.toHaveBeenCalled()
			voice.close()
		}
	})
	it('closes late native responses after a stop', async () => {
		const { host, push, grant, voice } = setup()
		let release!: () => void
		host.prepareDraft.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					release = () => resolve(grant)
				}),
		)
		push(1)
		voice.close()
		release()
		await vi.advanceTimersByTimeAsync(1)
		expect(grant.close).toHaveBeenCalledOnce()
		expect(grant.insert).not.toHaveBeenCalled()
		expect(voice.view).toBeUndefined()
	})
	it('never confirms or replays uncertain delivery', async () => {
		const { push, grant, voice } = setup()
		grant.insert.mockResolvedValue(false)
		push(1)
		await vi.advanceTimersByTimeAsync(1)
		const id = voice.view!.approval!.id
		voice.takeProposal(id, true)
		await vi.advanceTimersByTimeAsync(1)
		voice.takeProposal(id, true)
		expect(voice.view?.result).toBeUndefined()
		expect(voice.view?.error).toMatch(/verify/)
		expect(grant.insert).toHaveBeenCalledOnce()
		voice.close()
	})
})
