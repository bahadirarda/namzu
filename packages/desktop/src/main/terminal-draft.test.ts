import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type DraftBoundary, ScreenVoice, joinDictation } from './screen-voice.js'
import { parseLiveIntent, parseVoiceIntent } from './voice-intent.js'

const draft = { kind: 'draft', app: 'Terminal', text: '  Selam İstanbul!  ', at: '410,716' }
const clearDraft = { kind: 'clearDraft', app: 'Messages', at: '410,716' }
const end: DraftBoundary = { atEnd: true, stamp: 'a'.repeat(64), boundary: 'word' }
const prose = { ...draft, kind: 'prose', app: 'OpenCode', text: 'Selam' }
function setup(direct = true) {
	const grant = {
		insert: vi.fn(async (_signal: AbortSignal) => true),
		close: vi.fn(async () => {}),
	}
	const clearGrant = {
		characters: 17,
		clear: vi.fn(async (_signal: AbortSignal) => true),
		close: vi.fn(async () => {}),
	}
	const host = {
		direct,
		turnIssue: vi.fn(),
		draftStage: vi.fn(),
		boundary: vi.fn(async (): Promise<DraftBoundary> => end),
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
		prepareClear: vi.fn(async (_app: string, _point: unknown, _signal: AbortSignal) => clearGrant),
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
	return { voice, grant, clearGrant, host, push }
}

describe('Clearing an unsent draft in a live speech session', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())

	function expectNoOtherInput({ host, grant }: ReturnType<typeof setup>) {
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(host.steer).not.toHaveBeenCalled()
		expect(host.prepareDraft).not.toHaveBeenCalled()
		expect(grant.insert).not.toHaveBeenCalled()
		expect(host.boundary).not.toHaveBeenCalled()
	}

	it.each([true, false])(
		'requires approval of this exact field with direct access = %s',
		async (direct) => {
			const session = setup(direct)
			const { voice, host, clearGrant, push } = session
			push(1, clearDraft)
			await vi.advanceTimersByTimeAsync(1)
			expect(host.prepareClear).toHaveBeenCalledExactlyOnceWith(
				clearDraft.app,
				expect.objectContaining({ x: 410, y: 716, screenId: 'peer' }),
				expect.any(AbortSignal),
			)
			const card = voice.view!.approval!
			expect(card.title).toContain(clearDraft.app)
			expect(card.detail).toMatch(/all 17 characters.*Nothing will be sent/)
			expect(card.provider).toEqual({ allow: 'Clear draft', keep: 'Keep draft' })
			expect(clearGrant.clear).not.toHaveBeenCalled()
			expect(voice.takeProposal('wrong-id', true)).toBeUndefined()
			expect(voice.view?.approval?.id).toBe(card.id)
			expect(clearGrant.clear).not.toHaveBeenCalled()
			expect(voice.takeProposal(card.id, true)).toBeUndefined()
			voice.takeProposal(card.id, true)
			await vi.advanceTimersByTimeAsync(1)
			expect(clearGrant.clear).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal))
			expect(clearGrant.close).toHaveBeenCalledOnce()
			expect(voice.view?.result).toBe('Draft cleared. Nothing was sent.')
			expect(host.completed).not.toHaveBeenCalled()
			push(1, clearDraft)
			await vi.advanceTimersByTimeAsync(1)
			expect(host.prepareClear).toHaveBeenCalledOnce()
			expectNoOtherInput(session)
			voice.close()
		},
	)

	it.each(['unverified', 'lost reply'])(
		'does not replay or claim a clear after %s',
		async (cause) => {
			const session = setup()
			const { voice, clearGrant, push } = session
			if (cause === 'unverified') clearGrant.clear.mockResolvedValueOnce(false)
			else clearGrant.clear.mockRejectedValueOnce(new Error())
			push(1, clearDraft)
			await vi.advanceTimersByTimeAsync(1)
			const id = voice.view!.approval!.id
			voice.takeProposal(id, true)
			await vi.advanceTimersByTimeAsync(1)
			voice.takeProposal(id, true)
			expect(voice.view?.result).toBeUndefined()
			expect(voice.view?.error).toMatch(/confirm the clear/)
			expect(clearGrant.clear).toHaveBeenCalledOnce()
			expect(clearGrant.close).toHaveBeenCalledOnce()
			expectNoOtherInput(session)
			voice.close()
		},
	)

	it.each(['expired', 'declined', 'display changed', 'picture gap', 'busy', 'closed'])(
		'discards a clear approval when %s',
		async (cause) => {
			const session = setup()
			const { voice, host, clearGrant, push } = session
			push(1, clearDraft)
			await vi.advanceTimersByTimeAsync(1)
			const id = voice.view!.approval!.id
			if (cause === 'expired') await vi.advanceTimersByTimeAsync(20_000)
			if (cause === 'declined') voice.takeProposal(id, false)
			if (cause === 'display changed') host.targetIssue.mockReturnValue('moved')
			if (cause === 'picture gap') voice.pictureGap('peer')
			if (cause === 'busy') host.working.mockReturnValue(true)
			if (cause === 'closed') voice.close()
			voice.takeProposal(id, true)
			await vi.advanceTimersByTimeAsync(1)
			expect(clearGrant.clear).not.toHaveBeenCalled()
			expect(clearGrant.close).toHaveBeenCalledOnce()
			expectNoOtherInput(session)
			voice.close()
		},
	)

	it.each([{ key: 'Enter' }, { keys: ['cmd+a', 'delete'] }, { text: '' }, { send: true }])(
		'rejects extra input on a clear request %j',
		async (extra) => {
			const session = setup()
			const { voice, host, clearGrant, push } = session
			push(1, { ...clearDraft, ...extra })
			await vi.advanceTimersByTimeAsync(1)
			expect(host.prepareClear).not.toHaveBeenCalled()
			expect(voice.view?.approval).toBeUndefined()
			expect(clearGrant.clear).not.toHaveBeenCalled()
			expectNoOtherInput(session)
			voice.close()
		},
	)
})

describe('Dictation in focused editors', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())
	it.each([
		['draft', 'Editor', 'middle'],
		['prose', 'Editor', 'middle'],
		['prose', 'Terminal', 'middle'],
		['draft', 'Editor', 'invalid stamp'],
		['draft', 'Terminal', 'invalid stamp'],
		['prose', 'Terminal', 'refused'],
		['draft', 'Editor', 'refused'],
		['draft', 'Terminal', 'gap'],
		['prose', 'Editor', 'interrupted'],
	])('does not retry or fall back when %s focus in %s is %s', async (kind, app, reason) => {
		const { host, push, grant, voice } = setup()
		const focusDraft = vi.fn(async (_app: string, _point: unknown, _signal: AbortSignal) => {
			if (reason === 'refused') throw new Error('private input')
			return {
				...end,
				pressed: true,
				atEnd: reason !== 'middle',
				stamp: reason === 'invalid stamp' ? '' : end.stamp,
			}
		})
		Object.assign(host, { focusDraft })
		push(1, { ...draft, kind, app })
		if (reason === 'gap') voice.pictureGap('peer')
		if (reason === 'interrupted') push(2, { kind: 'reply', text: 'OK' })
		await vi.advanceTimersByTimeAsync(1)
		expect(focusDraft).toHaveBeenCalledOnce()
		expect(focusDraft.mock.calls[0][2].aborted).toBe(true)
		expect(host.boundary).not.toHaveBeenCalled()
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(host.prepareDraft).not.toHaveBeenCalled()
		expect(grant.insert).not.toHaveBeenCalled()
		expect(voice.view?.approval).toBeUndefined()
		if (reason === 'refused') {
			// With actions of its own the model has the result and the cause is recorded: the bar says
			// nothing of it.
			expect(host.turnIssue).toHaveBeenCalledExactlyOnceWith('voiceDraftUnavailable')
			expect(voice.view?.error).toBeUndefined()
		}
		if (reason === 'interrupted') expect(voice.view?.result).toBe('OK')
		voice.close()
	})
	it.each([
		['draft', { boundary: 'word', atEnd: false }, '  Selam İstanbul!  ', true],
		['prose', { boundary: 'word', atEnd: true }, ' Selam', undefined],
		['prose', { boundary: 'empty', atEnd: false }, 'Selam', true],
		['draft', { boundary: 'space', atEnd: false }, '  Selam İstanbul!  ', true],
	] as const)(
		'puts a %s once into a drawn editor with %j, with no card under direct access',
		async (kind, edge, text, literal) => {
			const { host, push, grant, voice } = setup()
			const focusDraft = vi.fn(async () => ({ ...end, ...edge, pressed: true, review: true }))
			Object.assign(host, { focusDraft })
			push(1, { ...draft, kind, app: 'Canvas', text: kind === 'draft' ? draft.text : 'Selam' })
			await vi.advanceTimersByTimeAsync(1)
			expect(host.prepareDraft).toHaveBeenCalledExactlyOnceWith(
				text,
				expect.objectContaining({ x: 410, y: 716 }),
				expect.any(AbortSignal),
				end.stamp,
				literal,
				'Canvas',
			)
			// Nothing is sent, deleted or paid, so nothing is asked.
			expect(voice.view?.approval).toBeUndefined()
			expect(focusDraft).toHaveBeenCalledOnce()
			expect(grant.insert).toHaveBeenCalledOnce()
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(voice.view?.result).toMatch(/Nothing was sent/)
			voice.close()
		},
	)
	it('refuses dictation after a space when text follows the caret', async () => {
		const { host, push, grant, voice } = setup()
		const focusDraft = vi.fn(async () => ({
			...end,
			boundary: 'space' as const,
			atEnd: false,
			pressed: false,
			review: true,
		}))
		Object.assign(host, { focusDraft })
		push(1, { ...prose, app: 'Canvas' })
		await vi.advanceTimersByTimeAsync(1)
		expect(focusDraft).toHaveBeenCalledOnce()
		expect(host.turnIssue).toHaveBeenCalledExactlyOnceWith('voiceDraftBoundary')
		expect(voice.view?.error).toBe(
			'I couldn’t verify the end of the draft. Place the caret there and try again.',
		)
		expect(voice.view?.approval).toBeUndefined()
		expect(host.prepareDraft).not.toHaveBeenCalled()
		expect(grant.insert).not.toHaveBeenCalled()
		expect(host.dispatch).not.toHaveBeenCalled()
		voice.close()
	})
	it('drops a drawn-editor draft when a reply comes while its field is still being checked', async () => {
		const { host, push, grant, voice } = setup()
		const focusDraft = vi.fn(async () => ({ ...end, pressed: false, review: true }))
		Object.assign(host, { focusDraft })
		let release!: () => void
		host.prepareDraft.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					release = () => resolve(grant)
				}),
		)
		push(1, { ...prose, app: 'Canvas' })
		await vi.advanceTimersByTimeAsync(1)
		expect(host.prepareDraft).toHaveBeenCalledOnce()
		push(2, { kind: 'reply', text: 'OK' })
		release()
		await vi.advanceTimersByTimeAsync(1)
		expect(grant.insert).not.toHaveBeenCalled()
		expect(grant.close).toHaveBeenCalledOnce()
		voice.close()
	})
	it.each(['mid-word prose', 'no review path', 'refused'])(
		'never types into a drawn editor on %s',
		async (reason) => {
			const { host, push, grant, voice } = setup()
			const focusDraft = vi.fn(async () => ({
				...end,
				atEnd: reason !== 'mid-word prose',
				pressed: false,
				review: true,
			}))
			Object.assign(host, { focusDraft })
			if (reason === 'no review path') Object.assign(host, { prepareDraft: undefined })
			if (reason === 'refused') host.prepareDraft.mockRejectedValueOnce(new Error('private input'))
			push(1, { ...prose, app: 'Canvas' })
			await vi.advanceTimersByTimeAsync(1)
			expect(voice.view?.approval).toBeUndefined()
			expect(host.turnIssue).toHaveBeenCalledOnce()
			expect(voice.view?.error ?? '').not.toContain('private input')
			expect(grant.insert).not.toHaveBeenCalled()
			expect(host.dispatch).not.toHaveBeenCalled()
			voice.close()
		},
	)
	it('refuses another edit on a picture from before a verified virtual click', async () => {
		const { host, push, voice } = setup()
		const focusDraft = vi.fn(async () => ({ ...end, pressed: true }))
		Object.assign(host, { focusDraft })
		host.dispatch.mockReturnValue(true)
		push(1, prose, 80)
		await vi.advanceTimersByTimeAsync(1)
		push(2, prose, 40)
		await vi.advanceTimersByTimeAsync(1)
		expect(focusDraft).toHaveBeenCalledOnce()
		expect(host.dispatch).toHaveBeenCalledOnce()
		expect(host.turnIssue).toHaveBeenCalledWith('voiceIntentFrame')
		voice.close()
	})
	it('separates successive spoken additions and keeps the confirmed draft intact', async () => {
		const { host, push, voice } = setup()
		host.dispatch.mockReturnValue(true)
		push(1, prose)
		await vi.advanceTimersByTimeAsync(60)
		push(2, { ...prose, text: 'Neler yapabiliyorsun?' })
		await vi.advanceTimersByTimeAsync(1)
		expect(host.boundary).toHaveBeenCalledTimes(2)
		expect(host.dispatch.mock.calls.map(([, p]) => p.draft)).toEqual([
			{ app: 'OpenCode', text: ' Selam', stamp: end.stamp },
			{ app: 'OpenCode', text: ' Neler yapabiliyorsun?', stamp: end.stamp },
		])
		expect(host.prepareDraft).not.toHaveBeenCalled()
		voice.close()
	})
	it('keeps a dictated sentence boundary without inserting a space before its punctuation', async () => {
		const { host, push, voice } = setup()
		let value = 'selam merhaba'
		host.dispatch.mockImplementation((_, point) => {
			value += point.draft.text
			return true
		})
		push(1, { ...prose, text: '. Selam!' })
		await vi.advanceTimersByTimeAsync(60)
		host.boundary.mockResolvedValueOnce({ ...end, boundary: 'punctuation', stamp: 'b'.repeat(64) })
		push(2, { ...prose, text: 'Neler yapabiliyorsun?' })
		await vi.advanceTimersByTimeAsync(1)
		expect(value).toBe('selam merhaba. Selam! Neler yapabiliyorsun?')
		voice.close()
	})
	it.each([
		['word', '  ¿Cómo estás?', ' ¿Cómo estás?'],
		['word', 'Merhaba', ' Merhaba'],
		['space', '   Merhaba!  ', 'Merhaba!'],
		['empty', 'Merhaba', 'Merhaba'],
		['word', ', nasılsın?', ', nasılsın?'],
		['word', '؟', '؟'],
		['punctuation', 'Γεια', ' Γεια'],
		['word', 'مرحبا', ' مرحبا'],
		['word', 'নমস্কার', ' নমস্কার'],
		['word', '你好', '你好'],
		['other', 'こんにちは', 'こんにちは'],
		['word', 'x'.repeat(240), undefined],
	] as const)('joins %s with %s only when needed', (boundary, text, expected) => {
		expect(joinDictation(text, { ...end, boundary })).toBe(expected)
	})
	it('only previews the actual insert and never accepts a model-provided stamp', async () => {
		const { host, push, voice } = setup(false)
		expect(parseLiveIntent(JSON.stringify({ ...prose, stamp: end.stamp }))).toBeUndefined()
		push(1, prose)
		await vi.advanceTimersByTimeAsync(1)
		expect(voice.view?.approval?.detail).toBe(JSON.stringify(' Selam'))
		expect(host.dispatch).not.toHaveBeenCalled()
		voice.close()
	})
	it('still requires a separate Terminal grant after the boundary check', async () => {
		const { host, push, voice, grant } = setup()
		push(1, { ...prose, app: 'Terminal' })
		await vi.advanceTimersByTimeAsync(1)
		expect(host.prepareDraft).toHaveBeenCalledWith(
			' Selam',
			expect.anything(),
			expect.any(AbortSignal),
			end.stamp,
		)
		expect(voice.view?.approval?.detail).toBe(JSON.stringify(' Selam'))
		expect(host.dispatch).not.toHaveBeenCalled()
		expect(grant.insert).not.toHaveBeenCalled()
		voice.close()
	})
	it.each(['gap', 'later turn', 'closed', 'not end', 'changed', 'busy', 'unavailable'])(
		'discards a pending dictation when %s',
		async (cause) => {
			const { host, push, voice } = setup()
			if (cause === 'not end') host.boundary.mockResolvedValueOnce({ ...end, atEnd: false })
			if (cause === 'changed') host.boundary.mockResolvedValueOnce({ ...end, stamp: 'bad' })
			if (cause === 'unavailable') host.boundary.mockRejectedValueOnce(new Error())
			push(1, prose)
			if (cause === 'gap') voice.pictureGap('peer')
			if (cause === 'later turn') push(2, { kind: 'reply', text: 'OK' })
			if (cause === 'closed') voice.close()
			if (cause === 'busy') host.working.mockReturnValue(true)
			await vi.advanceTimersByTimeAsync(1)
			expect(host.boundary).toHaveBeenCalledOnce()
			expect(host.dispatch).not.toHaveBeenCalled()
			expect(host.prepareDraft).not.toHaveBeenCalled()
			voice.close()
		},
	)
})
describe('Terminal drafts in a live speech session', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())
	it.each(['TextEdit', 'Notes', 'Yazı Editörü'])(
		'keeps a focused %s field on the private desktop path',
		(app) => {
			const { host, push, voice } = setup()
			const text = '  Hello "world"! '
			push(1, { ...draft, app, text })
			expect(host.boundary).not.toHaveBeenCalled()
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
		'new request',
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
			case 'new request':
				push(2, { kind: 'task', text: 'Open Mail.' })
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
	it('keeps the card past a reply, and writes once when it is allowed', async () => {
		const { voice, grant, push } = setup()
		push(1)
		await vi.advanceTimersByTimeAsync(1)
		const id = voice.view!.approval!.id
		push(2, { kind: 'reply', text: 'Hi' })
		await vi.advanceTimersByTimeAsync(1)
		expect(voice.view?.approval?.id).toBe(id)
		expect(grant.insert).not.toHaveBeenCalled()
		voice.takeProposal(id, true)
		voice.takeProposal(id, true)
		await vi.advanceTimersByTimeAsync(1)
		expect(grant.insert).toHaveBeenCalledOnce()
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
	// With actions of its own, the bar says only what the person has to act on. Without them it says
	// every refusal, in its own words.
	it.each([
		['terminal_row_mismatch', 'voiceDraftRow', 'confirm the text field', false],
		['terminal_prompt_unverified', 'voiceDraftPrompt', 'confirm the text field', false],
		['target_changed', 'voiceDraftTarget', 'changed', false],
		['accessibility_denied', 'voiceDraftPermissions', 'Accessibility', true],
		['helper_exited', 'voiceDraftHelper', 'prepare', true],
		['private input', 'voiceDraftUnavailable', 'confirm the text field', false],
	] as const)(
		'keeps a failed %s preview private and accepts a new request',
		async (code, reason, hint, needsThePerson) => {
			for (const direct of [true, false]) {
				const { host, push, grant, voice } = setup(direct)
				host.prepareDraft.mockRejectedValueOnce(Object.assign(new Error('private input'), { code }))
				push(1)
				await vi.advanceTimersByTimeAsync(1)
				expect(host.turnIssue).toHaveBeenCalledExactlyOnceWith(reason)
				if (direct && !needsThePerson) expect(voice.view?.error).toBeUndefined()
				else expect(voice.view?.error).toContain(hint)
				expect(voice.view?.error ?? '').not.toContain('private input')
				expect(voice.view?.approval).toBeUndefined()
				push(2)
				await vi.advanceTimersByTimeAsync(1)
				expect(voice.view?.approval?.detail).toBe(JSON.stringify(draft.text))
				expect(host.draftStage.mock.calls.flat()).toEqual([
					'voiceDraftChecking',
					'voiceDraftChecking',
					'voiceDraftReview',
				])
				expect(host.dispatch).not.toHaveBeenCalled()
				expect(grant.insert).not.toHaveBeenCalled()
				voice.close()
			}
		},
	)
	const unconfirmed = 'I couldn’t confirm the text field. Nothing was typed.'
	const actedOn = ['accessibility_denied', 'draft_boundary_unverified']
	it.each([
		['terminal_draft_unverified', unconfirmed],
		['terminal_prompt_unverified', unconfirmed],
		['terminal_row_mismatch', unconfirmed],
		['private_code', unconfirmed],
		['target_changed', 'The window changed or was covered. Nothing was typed.'],
		[
			'accessibility_denied',
			'Check Accessibility and Screen Recording for Namzu Computer Use. Nothing was typed.',
		],
		[
			'draft_boundary_unverified',
			'I couldn’t verify the end of the draft. Place the caret there and try again.',
		],
	])('treats %s the same way for every editor', async (code, message) => {
		for (const app of ['Terminal', 'Canvas', 'Notes']) {
			for (const stage of ['focus', 'preview']) {
				const { host, push, grant, voice } = setup()
				const error = Object.assign(new Error('private prompt'), { code })
				const focusDraft = vi.fn(async () => {
					if (stage === 'focus') throw error
					return { ...end, pressed: false, review: true }
				})
				Object.assign(host, { focusDraft })
				host.prepareDraft.mockRejectedValueOnce(error)
				push(1, { ...prose, app })
				await vi.advanceTimersByTimeAsync(1)
				expect(host.prepareDraft).toHaveBeenCalledTimes(stage === 'focus' ? 0 : 1)
				expect(voice.view?.error).toBe(actedOn.includes(code) ? message : undefined)
				expect(voice.view?.approval).toBeUndefined()
				expect(grant.insert).not.toHaveBeenCalled()
				expect(host.dispatch).not.toHaveBeenCalled()
				voice.close()
			}
		}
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
