import { describe, expect, it, vi } from 'vitest'
import type { ControlBarState } from '../shared/control-bar.js'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import type { DesktopEvent } from '../shared/protocol.js'
import { ControlSession, liveSelectionFeedback } from './control-session.js'
import { LiveScreenSession } from './live-screen-session.js'

function fixture() {
	const host = {
		create: vi.fn(async () => ({ id: 'own' })),
		send: vi.fn(),
		cancel: vi.fn(async (_id: string) => {}),
		release: vi.fn(async (_id: string) => {}),
		approval: vi.fn((): ControlBarState['approval'] => undefined),
		answer: vi.fn(),
		provider: vi.fn(async () => {}),
		paint: vi.fn(),
		settled: vi.fn(),
		finished: vi.fn(),
		unverified: vi.fn(),
	}
	return { task: new ControlSession(host), host }
}

const ask: DesktopEvent = {
	kind: 'permission',
	request: { id: 'p1', sessionId: 'own', projectId: 'project', calls: [] },
}
const done = {
	kind: 'update',
	sessionId: 'own',
	projectId: 'project',
	update: { kind: 'turn_ended', stopReason: 'end_turn', result: ' 3973 ' },
} as const satisfies DesktopEvent
const idle: DesktopEvent = { kind: 'state', sessionId: 'own', running: false, queued: [] }
const reported = {
	...done,
	update: { ...done.update, turnId: 'abc', panelReport: 'window', panelEffect: 'opened' },
} as const satisfies DesktopEvent

describe('releasing a live follow-up', () => {
	// What a live session does with each cause: what the voice model is told, and whether the bar says
	// anything. A refused or unconfirmed step goes to the model and the diagnostics only.
	it.each([
		[
			'I couldn’t find a single visible match. Which control do you mean?',
			'voiceWindowNoMatch',
			'refused',
			'said',
		],
		[
			'I couldn’t find a clickable control at that spot. Nothing was clicked.',
			'voiceWindowNoControl',
			'refused',
			'quiet',
		],
		[
			'I couldn’t verify a visible control at that point.',
			'voiceWindowPointUnverified',
			'unverified',
			'quiet',
		],
		[
			'I couldn’t verify a single foreground window for that control. Nothing was clicked.',
			'voiceWindowOwnerUnverified',
			'refused',
			'quiet',
		],
		[
			'I couldn’t confirm the target at that spot. Nothing was clicked.',
			'voiceWindowVisualRefused',
			'refused',
			'quiet',
		],
		[
			'I couldn’t verify the screen image. Nothing was clicked.',
			'voiceWindowVisualFrame',
			'refused',
			'quiet',
		],
		['The window changed. Nothing was clicked.', 'voiceWindowVisualOwner', 'refused', 'quiet'],
		// The person's own key or button held it back: the request is for an older picture now.
		[
			'I couldn’t verify the input state. Nothing was clicked.',
			'voiceWindowVisualInput',
			'outdated',
			'quiet',
		],
		[
			'I couldn’t verify the surface at that spot. Nothing was clicked.',
			'voiceWindowVisualSurface',
			'refused',
			'quiet',
		],
		[
			'I couldn’t confirm the label at that spot. Nothing was clicked.',
			'voiceWindowVisualLabel',
			'refused',
			'quiet',
		],
		[
			'I couldn’t verify the area around that spot. Nothing was clicked.',
			'voiceWindowVisualPatch',
			'refused',
			'quiet',
		],
		[
			'I couldn’t prepare the click. Nothing was clicked.',
			'voiceWindowVisualEvent',
			'refused',
			'quiet',
		],
		['Click sent. The target area changed.', 'voiceWindowVisualChanged', 'delivered', 'sent'],
		['Click sent. I couldn’t verify the result.', 'voiceWindowVisualUnknown', 'delivered', 'sent'],
		['Click sent.', 'voiceWindowClickSent', 'delivered', 'sent'],
		[
			'I couldn’t verify the effect of the click.',
			'voiceWindowClickUnverified',
			'unverified',
			'quiet',
		],
		['The action stopped.', 'voiceWindowActionStopped', 'unverified', 'quiet'],
		['The action stopped. ', 'voiceWindowUnverified', 'unverified', 'said'],
		['Private result', 'voiceWindowUnverified', 'unverified', 'said'],
	] as const)(
		'reports the coarse cause %s once and only a certain delivery',
		async (result, cause, outcome, bar) => {
			const { task, host } = fixture()
			await task.send('Click "Private".', undefined, 'live')
			const event = {
				...done,
				update: { ...done.update, turnId: 'private', panelReport: 'window' as const, result },
			}
			task.observe(event)
			task.observe(event)
			// A receipt for the peer waits until the operator released the turn.
			if (outcome !== 'unverified') expect(host.finished).not.toHaveBeenCalled()
			task.observe(idle)
			task.observe(idle)
			expect(host.unverified).toHaveBeenCalledExactlyOnceWith(cause)
			expect(host.finished).toHaveBeenCalledExactlyOnceWith(outcome)
			if (bar === 'said') {
				expect(task.state.result).toBe(result.trim())
				return
			}
			// A click that went out, a refusal and an unconfirmed step are not written about.
			expect(task.state).toEqual({ running: false })
			if (bar === 'sent')
				expect(host.settled).toHaveBeenCalledExactlyOnceWith(undefined, 'verified-action')
			else expect(host.settled).toHaveBeenCalledExactlyOnceWith()
		},
	)

	it.each([
		'I couldn’t find a clickable control at that spot. Nothing was clicked.',
		'I couldn’t verify the effect of the click.',
	])('still says %s to someone who typed the step', async (result) => {
		const { task } = fixture()
		await task.send('Click "Private".')
		task.observe({
			...done,
			update: { ...done.update, turnId: 'private', panelReport: 'window' as const, result },
		})
		task.observe(idle)
		expect(task.state.result).toBe(result)
	})

	it('still says that a typed click was sent', async () => {
		const { task } = fixture()
		await task.send('Click "Private".')
		task.observe({
			...done,
			update: {
				...done.update,
				turnId: 'private',
				panelReport: 'window' as const,
				result: 'Click sent.',
			},
		})
		task.observe(idle)
		expect(task.state.result).toBe('Click sent.')
	})

	it.each([
		{ result: undefined, cause: 'voiceReceiptNoResult' },
		{ result: '', cause: 'voiceReceiptEmpty' },
		{ result: '  ', cause: 'voiceReceiptEmpty' },
	])('distinguishes absent and cleared answers ($cause)', async ({ result, cause }) => {
		const { task, host } = fixture()
		await task.send('Open Private.', undefined, 'live')
		const event = {
			...done,
			update: { ...done.update, turnId: 'private', result },
		}
		task.observe(event)
		task.observe(event)
		expect(host.unverified).toHaveBeenCalledExactlyOnceWith(cause)
		expect(host.finished).toHaveBeenCalledExactlyOnceWith('unverified')
		expect(task.state).toEqual({ running: false })
		// Someone who typed it is told, as no voice model hears of it.
		const typed = fixture()
		await typed.task.send('Open Private.')
		typed.task.observe(event)
		expect(typed.task.state.error).toBe('The task ended without a result.')
	})

	it.each([
		{ metadata: { turnId: 'private' }, cause: 'voiceReceiptTextOnly' },
		{ metadata: {}, cause: 'voiceReceiptUnbound' },
		{
			metadata: { turnId: ' ', panelReport: 'app' },
			cause: 'voiceReceiptUnbound',
		},
		{
			metadata: { turnId: 'private', panelAppName: 'Private' },
			cause: 'voiceReceiptMissing',
		},
		{
			metadata: { turnId: 'private', panelEffect: 'opened' },
			cause: 'voiceReceiptMissing',
		},
	] as const)(
		'diagnoses a live answer using only receipt metadata ($cause)',
		async ({ metadata, cause }) => {
			const { task, host } = fixture()
			await task.send('Open Private.', undefined, 'live')
			const result = 'Which private window?'
			const event = {
				...done,
				update: { ...done.update, ...metadata, result },
			}
			task.observe(event)
			task.observe(event)
			task.observe(idle)
			expect(host.unverified).toHaveBeenCalledExactlyOnceWith(cause)
			expect(host.finished).toHaveBeenCalledExactlyOnceWith('unverified')
			expect(host.settled).toHaveBeenCalledExactlyOnceWith(result)
			expect(task.state.result).toBe(result)
		},
	)

	it.each([
		'app',
		'missing report',
		'missing id',
		'typed',
		'verified',
		'interrupted',
		'unavailable',
	])('never classifies a lookalike result as a local window refusal (%s)', async (mode) => {
		const { task, host } = fixture()
		await task.send(
			'Click "Private".',
			{
				x: 12,
				y: 34,
				screenId: 'private',
				expiresAt: Date.now() + 4000,
				current: () => true,
			},
			mode === 'typed' ? undefined : 'live',
		)
		if (mode === 'unavailable')
			host.unverified.mockImplementation(() => {
				throw new Error('unavailable')
			})
		task.observe({
			...done,
			update: {
				...done.update,
				turnId: mode === 'missing id' ? undefined : 'private',
				panelReport: mode === 'missing report' ? undefined : mode === 'app' ? 'app' : 'window',
				panelEffect: mode === 'verified' ? 'selected' : undefined,
				result: 'The action stopped.',
				...(mode === 'interrupted'
					? { stopReason: 'cancelled' as const, reason: 'stopped_by_engine' as const }
					: {}),
			},
		})
		task.observe(idle)
		expect(host.finished).toHaveBeenCalledExactlyOnceWith(
			mode === 'verified' ? 'reported' : 'unverified',
		)
		if (mode === 'typed' || mode === 'verified') expect(host.unverified).not.toHaveBeenCalled()
		else if (mode === 'app')
			expect(host.unverified).toHaveBeenCalledExactlyOnceWith('voiceAppUnverified')
		else if (mode === 'interrupted')
			expect(host.unverified).toHaveBeenCalledExactlyOnceWith('voiceReceiptInterrupted')
		else if (mode === 'unavailable')
			expect(host.unverified).toHaveBeenCalledExactlyOnceWith('voiceWindowActionStopped')
		else if (mode === 'missing report')
			expect(host.unverified).toHaveBeenCalledExactlyOnceWith('voiceReceiptTextOnly')
		else expect(host.unverified).toHaveBeenCalledExactlyOnceWith('voiceReceiptUnbound')
	})

	const launchReceipt = {
		...done,
		update: {
			...done.update,
			turnId: 'launch',
			result: 'ChatGPT is in front.',
			panelReport: 'app',
			panelAppFrontmost: true,
			panelAppName: 'ChatGPT',
		},
	} as const satisfies DesktopEvent

	it.each(['ChatGPT is in front.', 'ChatGPT öne geldi.'])(
		'keeps the verified live switch silent but waits for idle (%s)',
		async (result) => {
			const { task, host } = fixture()
			await task.showReply(async () => 'Eight tabs.')
			await task.send('Launch ChatGPT.', undefined, 'live')
			task.observe({ ...launchReceipt, update: { ...launchReceipt.update, result } })
			expect(task.state).toEqual({ running: false })
			expect(host.settled).toHaveBeenCalledExactlyOnceWith(undefined, 'verified-action')
			expect(host.finished).not.toHaveBeenCalled()
			await expect(task.send('Another task')).rejects.toThrow('already')
			task.observe(idle)
			expect(host.finished).toHaveBeenCalledExactlyOnceWith('activated', 'ChatGPT')
			expect(task.answers.lookup('Show the last answer')).toContain('Eight tabs.')
			await task.send('Launch ChatGPT.')
			task.observe(idle)
			task.observe({
				...launchReceipt,
				update: { ...launchReceipt.update, turnId: 'typed', result },
			})
			expect(task.state.result).toBe(result)
			expect(host.settled).toHaveBeenLastCalledWith(result)
		},
	)

	it.each([
		['Control selected.', 'selected', undefined],
		['A matching view opened.', 'opened', undefined],
		['Control turned off.', undefined, true],
	] as const)(
		'keeps a verified live control quiet only for its matching effect (%s)',
		async (result, panelEffect, panelToggleOff) => {
			const { task, host } = fixture()
			const update = { ...reported.update, result, panelEffect, panelToggleOff }
			await task.send('Click "Search".', undefined, 'live')
			task.observe({ ...reported, update })
			expect(task.state).toEqual({ running: false })
			expect(host.settled).toHaveBeenCalledExactlyOnceWith(undefined, 'verified-action')
			task.observe(idle)
			expect(host.finished).toHaveBeenCalledExactlyOnceWith('reported')
			await task.send('Click "Search".', undefined, 'live')
			task.observe({
				...reported,
				update: {
					...update,
					turnId: 'other',
					panelEffect: panelEffect === 'opened' ? 'selected' : 'opened',
					panelToggleOff: undefined,
				},
			})
			expect(task.state.result).toBe(result)
			task.observe(idle)
			await task.send('Click "Search".')
			task.observe({ ...reported, update: { ...update, turnId: 'typed' } })
			expect(task.state.result).toBe(result)
		},
	)

	it.each([
		{ panelAppFrontmost: undefined },
		{ panelAppName: undefined },
		{ panelAppName: 'Notes' },
		{ panelEffect: 'opened' as const },
		{ panelDraftInserted: true as const },
		{ panelReport: 'window' as const },
		{ result: 'ChatGPT is in front. Eight tabs are open.' },
		{ result: 'ChatGPT is in front. ' },
	])('preserves other live receipts and factual answers ($#)', async (changes) => {
		const { task, host } = fixture()
		await task.send('Launch ChatGPT.', undefined, 'live')
		const update = { ...launchReceipt.update, ...changes }
		task.observe({ ...launchReceipt, update })
		expect(task.state.result).toBe(update.result.trim())
		expect(host.settled).toHaveBeenCalledExactlyOnceWith(update.result.trim())
	})

	it('keeps live launch errors visible even with a foreground marker', async () => {
		const { task, host } = fixture()
		await task.send('Launch ChatGPT.', undefined, 'live')
		task.observe({
			...launchReceipt,
			update: { ...launchReceipt.update, error: 'Access changed.' },
		})
		expect(task.state).toEqual({ running: false, error: 'Access changed.' })
		expect(host.settled).toHaveBeenCalledExactlyOnceWith()
		expect(host.finished).toHaveBeenCalledExactlyOnceWith('failed')
	})

	it.each(['completed', 'cancelled', 'late'])(
		'never reuses an older %s activation after an intervening turn',
		async (mode) => {
			const { task, host } = fixture()
			const activation = (turnId: string, name: string) =>
				({
					...done,
					update: {
						...done.update,
						turnId,
						panelReport: 'app',
						panelAppFrontmost: true,
						panelAppName: name,
					},
				}) as const
			await task.send('Launch Mail.')
			if (mode === 'cancelled') {
				task.stop()
				task.observe({
					...done,
					update: { ...done.update, turnId: 'first', stopReason: 'cancelled' },
				})
			} else if (mode === 'late') {
				task.observe({ ...idle, error: 'Failed' })
			}
			task.observe(activation('first', 'Mail'))
			task.observe(idle)
			await task.send('Click "Inbox".')
			task.observe(reported)
			task.observe(idle)
			host.finished.mockClear()
			await task.send('Launch Chat.')
			task.observe(activation('first', 'Mail'))
			task.observe(idle)
			expect(host.finished).not.toHaveBeenCalled()
			expect(task.state.running).toBe(true)
			task.observe(activation('third', 'Work Chat'))
			expect(host.finished).toHaveBeenCalledExactlyOnceWith('activated', 'Work Chat')
		},
	)
	it.each([
		['a live session', 'live', 'Draft inserted. Nothing was sent.', undefined],
		['a typed request', undefined, 'Draft inserted. Nothing was sent.', 'shown'],
		['another answer', 'live', 'I couldn’t verify the draft.', 'shown'],
	] as const)('shows typed text only by itself after %s', async (_, source, result, shown) => {
		const { task, host } = fixture()
		const point = {
			x: 10,
			y: 12,
			screenId: 's',
			expiresAt: Date.now() + 4000,
			current: () => true,
			draft: { app: 'Editor', text: 'Hi' },
		}
		await task.send('Type a draft', point, source)
		task.observe({
			...done,
			update: {
				...done.update,
				turnId: 'abc',
				panelReport: 'window',
				result,
				panelDraftInserted: true,
			},
		})
		task.observe(idle)
		expect(task.state.result).toBe(shown && result)
		expect(host.finished).toHaveBeenCalledExactlyOnceWith('reported')
	})
	it.each(['match', 'absent', 'wrong input', 'conflict', 'empty'])(
		'validates field receipts independently of clicks (%s)',
		async (mode) => {
			const { task, host } = fixture()
			await task.send('Type a draft', {
				x: 10,
				y: 12,
				screenId: 's',
				expiresAt: Date.now() + 4000,
				current: () => true,
				...(mode === 'wrong input'
					? { clickId: 'press' }
					: { draft: { app: 'Editor', text: 'Hi' } }),
			})
			task.observe({
				...done,
				update: {
					...done.update,
					turnId: 'abc',
					panelReport: 'window',
					result: mode === 'empty' ? undefined : 'Draft inserted.',
					panelDraftInserted: mode === 'absent' ? undefined : true,
					panelEffect: mode === 'conflict' ? 'opened' : undefined,
				},
			})
			task.observe(idle)
			expect(host.finished).toHaveBeenCalledExactlyOnceWith(
				mode === 'match' ? 'reported' : 'unverified',
			)
			if (mode === 'empty') expect(task.state.error).toMatch(/verify the draft/)
		},
	)
	it.each([
		'verified',
		'idle first',
		'no id',
		'blank id',
		'accepted',
		'wrong report',
		'conflict',
		'point',
		'error',
		'queued',
		'other session',
	] as const)(
		'requires an attested foreground transition and an idle operator (%s)',
		async (scenario) => {
			const { task, host } = fixture()
			await task.send(
				'Open an app',
				scenario === 'point'
					? {
							x: 7,
							y: 9,
							screenId: 's',
							clickId: 'press',
							expiresAt: Date.now() + 1000,
							current: () => true,
						}
					: undefined,
			)
			if (scenario === 'idle first') task.observe(idle)
			task.observe({
				...done,
				sessionId: scenario === 'other session' ? 'other' : 'own',
				update: {
					...done.update,
					turnId: scenario === 'no id' ? undefined : scenario === 'blank id' ? ' ' : 'app-id',
					result: 'App is in front.',
					panelReport: scenario === 'wrong report' ? 'window' : 'app',
					panelAppFrontmost: scenario === 'accepted' ? undefined : true,
					panelAppName: 'İş & Notes 2.0',
					panelEffect: scenario === 'conflict' ? 'opened' : undefined,
					error: scenario === 'error' ? 'interrupted' : undefined,
				},
			})
			if (scenario !== 'idle first')
				expect(host.finished.mock.calls.some(([outcome]) => outcome === 'activated')).toBe(false)
			task.observe(scenario === 'queued' ? { ...idle, queued: ['next'] } : idle)
			if (scenario === 'verified' || scenario === 'idle first')
				expect(host.finished).toHaveBeenCalledExactlyOnceWith('activated', 'İş & Notes 2.0')
			else
				for (const args of host.finished.mock.calls) {
					expect(args).toHaveLength(1)
					expect(args[0]).not.toBe('activated')
				}
			expect(host.finished).not.toHaveBeenCalledWith('reported')
		},
	)
	it.each([undefined, '', ' Notes', 'Notes ', 'Notes\n', 'Notes/Other', 'A'.repeat(65)])(
		'keeps the original unnamed activation when the receipt has no safe name (%#)',
		async (panelAppName) => {
			const { task, host } = fixture()
			await task.send('Open Notes')
			task.observe({
				...done,
				update: {
					...done.update,
					turnId: 'launch',
					panelReport: 'app',
					panelAppFrontmost: true,
					panelAppName,
					result: 'Notes is in front.',
				},
			})
			task.observe(idle)
			expect(host.finished).toHaveBeenCalledExactlyOnceWith('activated')
		},
	)
	it('drops the pending app name if stopped before idle and never reuses it', async () => {
		const { task, host } = fixture()
		await task.send('Open Notes')
		task.observe({
			...done,
			update: {
				...done.update,
				turnId: 'launch',
				panelReport: 'app',
				panelAppFrontmost: true,
				panelAppName: 'Notes',
			},
		})
		task.stop()
		task.observe(idle)
		await task.send('Open a tab')
		task.observe(reported)
		task.observe(idle)
		expect(host.finished.mock.calls).toEqual([['failed'], ['reported']])
	})
	it('keeps a live click reserved when an idle notification overtakes the outcome', async () => {
		const { task, host } = fixture()
		await task.send('Click "Riva".', {
			x: 12,
			y: 5,
			screenId: 's',
			clickId: 'press',
			expiresAt: Date.now() + 3000,
			current: () => true,
		})
		task.observe(idle)
		expect(task.state.running).toBe(true)
		await expect(task.send('Unrelated request')).rejects.toThrow('already')
		await expect(task.showReply(async () => 'Unrelated reply')).rejects.toThrow('already')
		expect(host.finished).not.toHaveBeenCalled()
		task.observe(reported)
		expect(task.state.running).toBe(false)
		expect(host.finished).toHaveBeenCalledExactlyOnceWith('reported')
		await task.send('Next request')
		expect(host.send).toHaveBeenCalledTimes(2)
	})
	it.each(['receipt first', 'idle first'])(
		'requires both events exactly once (%s)',
		async (order) => {
			const { task, host } = fixture()
			const expired = vi.fn()
			const live = new LiveScreenSession({
				current: () => true,
				sameTarget: () => true,
				reviewing: () => false,
				busy: () => task.state.running,
				run: (text, point) => task.send(text, point),
				halt: () => task.stop(),
				expired,
			})
			host.finished.mockImplementation((outcome) => live.settled(outcome))
			const point = { x: 1, y: 2, screenId: 's', expiresAt: Date.now() + 4000, current: () => true }
			expect(live.submit('Click "Bold".')).toBe(true)
			await Promise.resolve()
			task.observe({ ...idle, running: true })
			expect(live.submit('Click "Italic".', false, point)).toBe(true)
			if (order === 'receipt first') {
				task.observe(reported)
				task.observe({ ...idle, sessionId: 'other' })
				task.observe({ ...idle, running: true })
				expect(task.state.result).toBe('3973')
				expect(host.settled).toHaveBeenCalledExactlyOnceWith('3973')
			} else {
				task.observe(idle)
				expect(task.state.running).toBe(true)
				await expect(task.send('Unrelated request')).rejects.toThrow('already running')
			}
			await Promise.resolve()
			expect(host.finished).not.toHaveBeenCalled()
			expect(host.send).toHaveBeenCalledTimes(1)
			task.observe(order === 'receipt first' ? idle : reported)
			task.observe(reported)
			task.observe(idle)
			expect(host.finished).toHaveBeenCalledExactlyOnceWith('reported')
			expect(host.send).toHaveBeenCalledTimes(1)
			await Promise.resolve()
			expect(host.send).toHaveBeenCalledTimes(2)
			expect(host.send).toHaveBeenLastCalledWith('own', 'Click "Italic".', point)
			expect(expired).not.toHaveBeenCalled()
			// An earlier receipt cannot release the new turn.
			task.observe(reported)
			expect(task.state.running).toBe(true)
			expect(host.finished).toHaveBeenCalledTimes(1)
		},
	)

	it.each(['stop', 'closed', 'removed', 'error', 'queued'])(
		'drops a reported effect before handoff on %s',
		async (reason) => {
			const { task, host } = fixture()
			await task.send('click')
			task.observe(reported)
			await expect(task.send('already')).rejects.toThrow(/already running/)
			if (reason === 'stop') task.stop()
			if (reason === 'closed') task.close()
			if (reason === 'removed')
				task.observe({
					kind: 'conversation-removed',
					sessionId: 'own',
					projectId: 'project',
					archived: false,
				})
			if (reason === 'error') task.observe({ ...idle, error: 'Disconnected' })
			if (reason === 'queued') task.observe({ ...idle, queued: ['Other work'] })
			task.observe(idle)
			task.observe(reported)
			expect(host.finished).not.toHaveBeenCalledWith('reported')
			if (reason === 'closed') expect(host.finished).not.toHaveBeenCalled()
			else expect(host.finished).toHaveBeenCalledExactlyOnceWith('failed')
			expect(host.send).toHaveBeenCalledTimes(1)
		},
	)
})

describe('a click that went out before its turn was cut short', () => {
	const cut = {
		...done,
		update: {
			kind: 'turn_ended',
			turnId: 'cut',
			stopReason: 'cancelled',
			reason: 'stopped_by_engine',
		},
	} as const satisfies DesktopEvent
	const pointer = (kind: 'move' | 'control'): DesktopEvent => ({
		kind: 'computer-pointer',
		sessionId: 'own',
		point: { x: 1, y: 2, kind },
	})
	const point = () => ({
		x: 1,
		y: 2,
		screenId: 's',
		expiresAt: Date.now() + 4000,
		current: () => true,
	})
	const press = async (full: boolean, change = {}) => {
		const { task, host } = fixture()
		Object.assign(host, { fullAccess: () => full })
		await task.send('Click "Next".', { ...point(), ...change }, 'live')
		task.observe(pointer('move'))
		return { task, host }
	}

	it('shows nothing about it in a live session and never asks for another try', async () => {
		const { task, host } = await press(true)
		task.observe(pointer('control'))
		task.observe(cut)
		task.observe(idle)
		expect(task.state).toEqual({ running: false })
		expect(host.settled).toHaveBeenCalledExactlyOnceWith(undefined, 'verified-action')
		expect(host.unverified).toHaveBeenCalledExactlyOnceWith('voiceWindowClickSent')
		expect(host.finished).toHaveBeenCalledExactlyOnceWith('delivered')
	})

	it.each([
		['no report of the press', true, {}, false],
		['a reviewed click', false, {}, true],
		['more clicks to come', true, { following: [{ x: 3, y: 4 }] }, true],
	] as const)('stays uncertain with %s', async (_, full, change, reported) => {
		const { task, host } = await press(full, change)
		if (reported) task.observe(pointer('control'))
		task.observe(cut)
		// Never told as sent, and nothing on the bar asks for another try.
		expect(task.state).toEqual({ running: false })
		expect(host.settled).toHaveBeenCalledExactlyOnceWith()
		expect(host.unverified).toHaveBeenCalledExactlyOnceWith('voiceReceiptInterrupted')
		expect(host.finished).toHaveBeenCalledExactlyOnceWith('unverified')
	})

	it('asks the person to check a typed selection that was cut short', async () => {
		const { task, host } = fixture()
		await task.send('Click "Next".', point())
		task.observe(pointer('move'))
		task.observe(cut)
		expect(task.state.error).toBe(
			'I couldn’t verify the click. Check the control before trying again.',
		)
		expect(host.finished).toHaveBeenCalledExactlyOnceWith('unverified')
	})

	it('does not carry the report over to the next click', async () => {
		const { task, host } = await press(true)
		task.observe(pointer('control'))
		task.observe(cut)
		task.observe(idle)
		await task.send('Click "Back".', point(), 'live')
		task.observe(pointer('move'))
		task.observe({ ...cut, update: { ...cut.update, turnId: 'second' } })
		expect(host.finished).toHaveBeenLastCalledWith('unverified')
	})
})

describe('refused live selection', () => {
	const point = () => ({
		x: 1,
		y: 2,
		screenId: 's',
		expiresAt: Date.now() + 4000,
		current: () => true,
	})
	const failure = (error?: string) =>
		({ ...done, update: { kind: 'turn_ended', stopReason: 'error', error } }) as const

	it.each([
		'The live click label requires review.',
		'Invalid live screen selection.',
		'Invalid or expired live screen selection.',
	])('explains a second click after opening an app (%s)', async (message) => {
		const { task, host } = fixture()
		await task.send('Open Notes')
		task.observe({
			...done,
			update: {
				...done.update,
				turnId: 'launch',
				panelReport: 'app',
				panelAppFrontmost: true,
				panelAppName: 'Notes',
			},
		})
		task.observe(idle)
		await task.send('Click "Private".', point())
		const feedback = liveSelectionFeedback(new Error(message), false)
		expect(feedback).toContain('Nothing was clicked.')
		expect(feedback).not.toContain('Private')
		task.observe(failure(feedback))
		task.observe({ ...idle, running: true, error: feedback })
		task.observe(idle)
		expect(task.state).toMatchObject({ running: false, error: feedback })
		expect(host.finished).toHaveBeenLastCalledWith('failed')
		expect(host.send).toHaveBeenCalledTimes(2)
	})

	it('keeps delivery uncertain once the pointer was reported', async () => {
		const { task, host } = fixture()
		await task.send('Click "Private".', point())
		task.observe({
			kind: 'computer-pointer',
			sessionId: 'own',
			point: { kind: 'move', x: 1, y: 2 },
		})
		task.observe(failure(liveSelectionFeedback(new Error('Invalid live screen selection.'), false)))
		expect(task.state.error).toContain('Check the control')
		expect(task.state.error).not.toContain('Nothing was clicked')
		expect(host.finished).toHaveBeenCalledExactlyOnceWith('unverified')
		expect(host.send).toHaveBeenCalledOnce()
	})

	it.each([
		new Error('Private failure'),
		new Error('Invalid live screen selection. Private'),
		new Error('This screen selection is no longer available.'),
		'Invalid live screen selection.',
		undefined,
	])('makes no claim about an unknown failure (%#)', (error) => {
		expect(liveSelectionFeedback(error, false)).toBeUndefined()
	})

	it('words a refused draft as typing, not clicking', () => {
		const feedback = liveSelectionFeedback(new Error('Invalid live screen selection.'), true)
		expect(feedback).toContain('Nothing was typed.')
		expect(feedback).not.toContain('clicked')
	})
})

describe('floating computer task', () => {
	it.each(['stopped_by_engine', undefined])(
		'keeps the terminal failure while the operator releases the turn (%s)',
		async (reason) => {
			const { task, host } = fixture()
			await task.send('Inspect')
			task.observe({
				...done,
				update: { kind: 'turn_ended', stopReason: 'error', reason },
			})
			const error = 'The task could not finish.'
			expect(task.state.error).toBe(error)
			task.observe({ ...idle, running: true, error: 'The host stopped the turn.' })
			expect(task.state.error).toBe(error)
			task.observe({ kind: 'permission-cleared', sessionId: 'own' })
			task.observe(idle)
			expect(task.state).toMatchObject({ running: false, error })
			expect(host.finished).toHaveBeenCalledExactlyOnceWith('failed')
			await task.send('Another request')
			expect(task.state).toEqual({ running: true })
			task.observe(done)
			expect(task.state).toEqual({ running: false, result: '3973' })
		},
	)

	it('keeps the check-control advice if the engine stops before the first cursor update', async () => {
		const { task, host } = fixture()
		const interrupted = {
			...done,
			update: { kind: 'turn_ended', stopReason: 'error', reason: 'stopped_by_engine' },
		} as const
		await task.send('Click "Wrap".', {
			x: 30,
			y: 40,
			screenId: 'live',
			expiresAt: Date.now() + 3000,
			current: () => true,
		})
		task.observe(interrupted)
		task.observe({ ...idle, running: true, error: 'Try sending it again.' })
		task.observe({ ...idle, error: 'Try sending it again.' })
		expect(task.state).toMatchObject({
			running: false,
			error: expect.stringContaining('Check the control'),
		})
		expect(host.finished).toHaveBeenCalledExactlyOnceWith('unverified')
		expect(host.send).toHaveBeenCalledOnce()
		await task.send('Inspect')
		task.observe(interrupted)
		expect(task.state.error).toBe('The task could not finish.')
	})
	it('does not invite a second click when an interrupted live press may already have landed', async () => {
		const { task, host } = fixture()
		await task.send('Click "Bold".', {
			x: 20,
			y: 30,
			screenId: 's',
			expiresAt: Date.now() + 4000,
			current: () => true,
		})
		const pointer = {
			kind: 'computer-pointer',
			sessionId: 'own',
			point: { kind: 'move', x: 20, y: 30 },
		} as const
		task.observe(pointer)
		task.observe({ ...done, update: { kind: 'turn_ended', stopReason: 'error' } })
		task.observe({ ...idle, error: 'Try again.' })
		expect(task.state.error).toContain('Check the control')
		expect(task.state.result).toBeUndefined()
		expect(host.finished).toHaveBeenCalledExactlyOnceWith('unverified')
		expect(host.settled).toHaveBeenCalledExactlyOnceWith()
		expect(host.send).toHaveBeenCalledTimes(1)
		await task.send('Inspect')
		task.observe(pointer)
		task.observe({ ...done, update: { kind: 'turn_ended', stopReason: 'error' } })
		expect(task.state.error).toBe('The task could not finish.')
	})
	it('shows a notice when a task ends with a blank reply', async () => {
		const { task, host } = fixture()
		await task.send('Inspect')
		task.observe({ ...done, update: { ...done.update, result: '  ' } })
		task.observe(idle)
		expect(task.state).toMatchObject({ running: false, error: 'The task ended without a result.' })
		expect(task.state.result).toBeUndefined()
		expect(host.settled).toHaveBeenCalledExactlyOnceWith()
		expect(host.finished).toHaveBeenCalledExactlyOnceWith('unverified')
		expect(task.answers.lookup('Show the last answer')).toBe('No previous answer found.')
	})
	it('keeps an empty live selection result visible, answers its press once as one to look at and goes no further', async () => {
		const { task, host } = fixture()
		const clickResult = vi.fn()
		const live = new LiveScreenSession({
			clickResult,
			current: () => true,
			sameTarget: () => true,
			reviewing: () => false,
			busy: () => task.state.running,
			run: (text, point) => task.send(text, point),
			halt: () => task.stop(),
			expired: vi.fn(),
		})
		host.finished.mockImplementation((outcome) => live.settled(outcome))
		const point = {
			x: 1,
			y: 2,
			screenId: 's',
			clickId: 'press',
			expiresAt: Date.now() + 4000,
			current: () => true,
		}
		expect(live.submit('Click "Bold".', false, point)).toBe(true)
		await Promise.resolve()
		expect(live.submit('Click "Italic".')).toBe(true)
		task.observe({ ...reported, update: { ...reported.update, result: undefined } })
		task.observe({ ...idle, error: 'Try again.' })
		await Promise.resolve()
		expect(task.state).toEqual({
			running: false,
			error: 'I couldn’t verify the click. Check the control before trying again.',
		})
		expect(host.finished).toHaveBeenCalledExactlyOnceWith('unverified')
		// It may have gone out, and the person did not stop it: failed, with what to look at.
		const told =
			'The task did not finish. Some of it may have happened: check the next picture before you do it again.'
		expect(clickResult).toHaveBeenCalledExactlyOnceWith({
			sessionId: 's',
			commandId: 'press',
			status: 'failed',
			code: 'execution_failed',
			output: told,
			reason: told,
		})
		expect(host.send).toHaveBeenCalledOnce()
		expect(live.working).toBe(false)
	})

	it('continues only when the same turn reports a positive local effect', async () => {
		const { host, task } = fixture()
		const event = {
			...done,
			update: { ...done.update, turnId: 'abc', panelReport: 'window', panelEffect: 'opened' },
		} as const
		await task.send('click')
		task.observe({ ...event, sessionId: 'other' })
		expect(host.finished).not.toHaveBeenCalled()
		task.observe(event)
		task.observe(event)
		expect(host.finished).not.toHaveBeenCalled()
		task.observe(idle)
		expect(host.finished).toHaveBeenCalledExactlyOnceWith('reported')
		await task.send('again')
		task.observe({ ...event, update: { ...event.update, turnId: 'next', panelEffect: undefined } })
		expect(host.finished).toHaveBeenLastCalledWith('unverified')
	})
	it('requires a matching completed window turn to report a live switch turning off', async () => {
		const { host, task } = fixture()
		const event = {
			...done,
			update: {
				...done.update,
				turnId: 'toggle',
				result: 'Control turned off.',
				panelReport: 'window',
				panelToggleOff: true,
			},
		} as const
		await task.send('Click "Wrap".')
		task.observe({ ...event, sessionId: 'other' })
		expect(host.finished).not.toHaveBeenCalled()
		task.observe(event)
		task.observe(idle)
		expect(host.finished).toHaveBeenCalledExactlyOnceWith('reported')
		await task.send('again')
		task.observe({
			...event,
			update: { ...event.update, turnId: 'next', panelToggleOff: undefined },
		})
		expect(host.finished).toHaveBeenLastCalledWith('unverified')
		await task.send('again')
		task.observe({
			...event,
			update: { ...event.update, turnId: 'launch', panelReport: 'app' },
		})
		expect(host.finished).toHaveBeenLastCalledWith('unverified')
		await task.send('again')
		task.observe({
			...event,
			update: { ...event.update, turnId: 'cancelled', stopReason: 'cancelled' },
		})
		expect(host.finished).toHaveBeenLastCalledWith('failed')
	})

	it('distinguishes an explicit cancellation from losing the host while stopping', async () => {
		const { host, task } = fixture()
		await task.send('click')
		task.stop()
		task.observe({ ...done, update: { ...done.update, turnId: 'abc', stopReason: 'cancelled' } })
		task.observe({ ...idle, sessionId: 'other' })
		expect(host.finished).not.toHaveBeenCalled()
		task.observe(idle)
		task.observe(idle)
		expect(host.finished).toHaveBeenCalledExactlyOnceWith('cancelled')
		await task.send('second')
		task.stop()
		task.observe(idle)
		expect(host.finished).toHaveBeenLastCalledWith('failed')
	})
	it('only accepts a local action report on the exact settled turn, once', async () => {
		const { task, host } = fixture()
		const report = {
			...done,
			update: {
				kind: 'turn_ended',
				stopReason: 'end_turn',
				panelReport: 'app',
				turnId: 'launch',
				result: 'Microsoft Teams öne geldi.',
			},
		} as const
		await task.send('Teams’i aç')
		task.observe({ ...report, sessionId: 'other' })
		expect(host.settled).not.toHaveBeenCalled()
		task.observe(report)
		expect(task.state.result).toBe(report.update.result)
		expect(host.settled).toHaveBeenCalledExactlyOnceWith(report.update.result)
		await task.send('Metni yaz')
		task.observe(report)
		expect(task.state.running).toBe(true)
		task.observe({
			...done,
			update: { kind: 'turn_ended', stopReason: 'end_turn', turnId: 'type', result: 'Yazdım.' },
		})
		expect(task.state.error).toContain('doğrulayamadım')
		expect(task.state.result).toBeUndefined()
		expect(host.settled).toHaveBeenLastCalledWith()
		expect(task.answers.lookup('Son yanıtı tekrar göster')).toContain(report.update.result)
	})

	it('rejects unsubstantiated success in the bubble, inline answer and recall', async () => {
		const { task, host } = fixture()
		await task.send('Teams’i aç')
		task.observe({
			...done,
			update: {
				kind: 'turn_ended',
				stopReason: 'end_turn',
				panelReport: 'app',
				result: 'Teams’i açtım.',
			},
		})
		expect(task.state.error).toContain('doğrulayamadım')
		expect(host.settled).toHaveBeenCalledExactlyOnceWith()
		expect(task.answers.lookup('Show the last answer')).toBe('No previous answer found.')
		await task.send('Inspect')
		task.observe({
			...done,
			update: { kind: 'turn_ended', stopReason: 'end_turn', error: 'failed', result: '3973' },
		})
		expect(task.state).toEqual({ running: false, error: 'failed' })
		expect(host.settled).toHaveBeenLastCalledWith()
	})
	it('remembers accepted replies once, ignores stale and cancelled results, and clears on close', async () => {
		const { task } = fixture()
		await task.send('inspect')
		task.observe(done)
		task.observe(done)
		expect(task.answers.lookup('Son yanıtı tekrar göster')).toBe('Önceki yanıt · 3973')
		await task.showReply(async () => 'local answer')
		task.observe(done)
		await task.showReply(async () => 'previous answer', false)
		expect(task.answers.lookup('Show the last answer')).toContain('local answer')
		await task.send('another')
		task.stop()
		task.observe(done)
		expect(task.answers.lookup('Show the last answer')).toContain('local answer')
		task.close()
		expect(task.answers.lookup('Show the last answer')).not.toContain('local answer')
	})
	it('does not remember an interrupted local answer or an errored completion', async () => {
		const { task } = fixture()
		const pending = task.showReply(async () => 'stale')
		task.stop()
		await pending
		await task.send('inspect')
		task.observe({
			...done,
			update: { kind: 'turn_ended', stopReason: 'end_turn', result: 'bad', error: 'failed' },
		})
		expect(task.answers.lookup('Show the last answer')).toBe('No previous answer found.')
	})

	it('stops once during approval and ignores late permissions and results', async () => {
		const { task, host } = fixture()
		await task.send('inspect')
		host.approval.mockReturnValue({ id: 'p1', title: 'Allow?', once: false })
		task.observe(ask)
		expect(task.state.approval?.id).toBe('p1')
		task.stop()
		task.stop()
		task.observe(ask)
		task.observe({ ...idle, running: true })
		expect(task.state).toEqual({ running: true, error: 'Task stopped.' })
		expect(() => task.answer('p1', 'allow')).toThrow()
		expect(host.answer).not.toHaveBeenCalled()
		expect(host.cancel).toHaveBeenCalledExactlyOnceWith('own')
		task.observe(idle)
		task.observe(done)
		expect(task.state).toEqual({ running: false, error: 'Task stopped.' })
		await task.send('new request')
		task.observe(done)
		expect(task.state).toEqual({ running: false, result: '3973' })
		expect(host.create).toHaveBeenCalledOnce()
	})
	it('stops a local reply without cancelling the previous private session', async () => {
		const { task, host } = fixture()
		await task.send('inspect')
		task.observe(done)
		const pending = task.showReply(async () => 'stale')
		task.stop()
		task.observe(idle)
		await pending
		expect(task.state).toEqual({ running: false, error: 'Task stopped.' })
		expect(host.cancel).not.toHaveBeenCalled()
	})
	it('allows retry when cancellation fails while a task is still active', async () => {
		const { task, host } = fixture()
		await task.send('inspect')
		host.cancel.mockRejectedValueOnce(new Error('unavailable'))
		task.stop()
		await Promise.resolve()
		expect(task.state.error).toMatch(/Try again/)
		task.stop()
		task.observe(done)
		expect(host.cancel).toHaveBeenCalledTimes(2)
		expect(task.state).toEqual({ running: false, error: 'Task stopped.' })
	})
	it('shows a local answer without creating a session or sending a task', async () => {
		const { task, host } = fixture()
		await task.showReply(async () => 'Ready for a specific task.')
		expect(task.state).toEqual({ running: false, result: 'Ready for a specific task.' })
		expect(host.create).not.toHaveBeenCalled()
		expect(host.send).not.toHaveBeenCalled()
	})

	it.each(['stop', 'close'] as const)(
		'does not publish a local answer after %s',
		async (action) => {
			const { task, host } = fixture()
			let finish!: (text: string) => void
			const pending = task.showReply(
				() =>
					new Promise((resolve) => {
						finish = resolve
					}),
			)
			task[action]()
			finish('stale')
			await pending
			expect(task.state.result).toBeUndefined()
			expect(host.send).not.toHaveBeenCalled()
		},
	)
	it('shows only this turn’s named phases before screen work, never diagnostics', async () => {
		const { task, host } = fixture()
		await task.send('private request')
		const activity = { kind: 'activity', at: 1, sessionId: 'own', line: 'private detail' } as const
		task.observe({ ...activity, phase: 'model', sessionId: 'other' })
		expect(task.state).toEqual({ running: true })
		task.observe({ ...activity, phase: 'computer-start' })
		expect(task.state.step).toBe('Starting the computer helper')
		task.observe({ ...activity, phase: 'computer-paused' })
		expect(task.state.paused).toBe(true)
		task.observe({ ...activity, phase: 'model' })
		expect(task.state).toMatchObject({ step: 'Working…', paused: false })
		host.approval.mockReturnValue({ id: 'p1', title: 'Allow?', once: false })
		task.observe(ask)
		task.observe({ ...activity, phase: 'preparing' })
		expect(task.state.approval?.id).toBe('p1')
		task.observe(done)
		task.observe({ ...activity, phase: 'model' })
		expect(task.state).toEqual({ running: false, result: '3973' })
		expect(JSON.stringify(host.paint.mock.calls)).not.toContain('private')
	})

	it('creates lazily, shows the settled result, and keeps follow-ups in the same session', async () => {
		const { task, host } = fixture()
		expect(host.create).not.toHaveBeenCalled()
		for (const input of [null, '  ', 'x'.repeat(4001)])
			await expect(task.send(input)).rejects.toThrow('4,000')
		expect(host.create).not.toHaveBeenCalled()
		await task.send('  Calculate  ')
		expect(host.send).toHaveBeenCalledWith('own', 'Calculate')
		await expect(task.send('again')).rejects.toThrow('already')
		task.observe({ ...done, sessionId: 'another' })
		expect(task.state).toEqual({ running: true })
		task.observe(done)
		task.observe(idle)
		expect(task.state).toEqual({ running: false, result: '3973' })
		await task.send('Add one')
		expect(task.state).toEqual({ running: true })
		expect(host.create).toHaveBeenCalledTimes(1)
		expect(host.send).toHaveBeenLastCalledWith('own', 'Add one')
		task.close()
		task.close()
		expect(host.release).toHaveBeenCalledExactlyOnceWith('own')
	})
	it('borrows a single private reservation without consuming it or sending a task', async () => {
		const { task, host } = fixture()
		const first = task.preparedId()
		const second = task.preparedId()
		expect(host.create).toHaveBeenCalledOnce()
		await expect(first).resolves.toBe('own')
		await expect(second).resolves.toBe('own')
		expect(task.id).toBeUndefined()
		expect(task.state).toEqual({ running: false })
		expect(host.send).not.toHaveBeenCalled()
		await task.send('Open TextEdit')
		expect(host.create).toHaveBeenCalledOnce()
		expect(host.send).toHaveBeenCalledExactlyOnceWith('own', 'Open TextEdit')
		await expect(task.preparedId()).resolves.toBeUndefined()
		task.observe(done)
		await expect(task.preparedId()).resolves.toBe('own')
		task.close()
		expect(host.release).toHaveBeenCalledExactlyOnceWith('own')
	})

	it('does not lend an old reservation after it has been replaced', async () => {
		const { task, host } = fixture()
		let resolve!: (value: { id: string }) => void
		host.create.mockImplementationOnce(
			() =>
				new Promise((finish) => {
					resolve = finish
				}),
		)
		const old = task.preparedId()
		task.discardPreparation()
		const next = task.preparedId()
		resolve({ id: 'stale' })
		await expect(old).resolves.toBeUndefined()
		await expect(next).resolves.toBe('own')
		expect(host.release).toHaveBeenCalledExactlyOnceWith('stale')
		expect(host.send).not.toHaveBeenCalled()
		task.close()
		await Promise.resolve()
		expect(host.release.mock.calls).toEqual([['stale'], ['own']])
	})

	it.each(['send', 'close'] as const)(
		'does not lend a reservation after %s wins the race',
		async (method) => {
			const { task, host } = fixture()
			let resolve!: (value: { id: string }) => void
			host.create.mockImplementationOnce(
				() =>
					new Promise((finish) => {
						resolve = finish
					}),
			)
			const prepared = task.preparedId()
			let sending: Promise<void> | undefined
			if (method === 'send') sending = task.send('Open TextEdit')
			else task.close()
			resolve({ id: 'in-flight' })
			await expect(prepared).resolves.toBeUndefined()
			await sending
			expect(host.create).toHaveBeenCalledOnce()
			if (method === 'send') {
				expect(host.send).toHaveBeenCalledExactlyOnceWith('in-flight', 'Open TextEdit')
				task.close()
			} else expect(host.send).not.toHaveBeenCalled()
			expect(host.release).toHaveBeenCalledExactlyOnceWith('in-flight')
		},
	)

	it('overlaps voice and session setup without acting on a partial transcript', async () => {
		const { task, host } = fixture()
		task.prepare()
		task.prepare()
		expect(host.create).toHaveBeenCalledOnce()
		expect(host.send).not.toHaveBeenCalled()
		expect(task.id).toBeUndefined()
		await task.send('Open the menu')
		expect(host.create).toHaveBeenCalledOnce()
		expect(host.send).toHaveBeenCalledOnce()
		task.close()
		expect(host.release).toHaveBeenCalledExactlyOnceWith('own')
	})
	it('releases unused voice preparation even when the bar closes during setup', async () => {
		const { task, host } = fixture()
		task.prepare()
		task.discardPreparation()
		task.close()
		await Promise.resolve()
		expect(host.release).toHaveBeenCalledExactlyOnceWith('own')
		expect(host.send).not.toHaveBeenCalled()
	})
	it('releases a cleared draft reservation and prepares a new one without sending text', async () => {
		const { task, host } = fixture()
		task.prepare()
		task.discardPreparation()
		task.prepare()
		expect(host.create).toHaveBeenCalledTimes(2)
		expect(host.send).not.toHaveBeenCalled()
		await Promise.resolve()
		expect(host.release).toHaveBeenCalledOnce()
		task.close()
		await Promise.resolve()
		expect(host.release).toHaveBeenCalledTimes(2)
	})
	it('retries preparation on the real request if an early handshake failed', async () => {
		const { task, host } = fixture()
		host.create.mockRejectedValueOnce(new Error('unavailable'))
		task.prepare()
		await Promise.resolve()
		await task.send('Open the menu')
		expect(host.create).toHaveBeenCalledTimes(2)
		expect(host.send).toHaveBeenCalledOnce()
	})
	it.each(['stop', 'close'] as const)(
		'releases a late session after %s without sending',
		async (action) => {
			const { task, host } = fixture()
			const pending = task.send('check')
			task[action]()
			await pending
			expect(host.send).not.toHaveBeenCalled()
			expect(host.release).toHaveBeenCalledExactlyOnceWith('own')
			expect(task.id).toBeUndefined()
		},
	)
	it('ignores unrelated prompts, rejects stale answers and checks the offered choices', async () => {
		const { task, host } = fixture()
		await task.send('inspect')
		task.observe({ ...ask, request: { ...ask.request, sessionId: 'other' } })
		expect(host.approval).not.toHaveBeenCalled()
		host.approval.mockReturnValueOnce({ id: 'p1', title: 'Check?', once: false })
		task.observe(ask)
		expect(() => task.answer('wrong', 'allow')).toThrow()
		expect(() => task.answer('p1', 'once')).toThrow()
		expect(() => task.answer('p1', 'unknown')).toThrow()
		task.answer('p1', 'deny')
		expect(host.answer).toHaveBeenCalledExactlyOnceWith('own', 'p1', 'deny')
		task.observe({ kind: 'permission-cleared', sessionId: 'own', requestId: 'p1' })
		expect(() => task.answer('p1', 'allow')).toThrow()
	})
	it('offers separate choices for sending screenshots to a different provider', async () => {
		const { task, host } = fixture()
		await task.send('look')
		task.observe({
			...ask,
			request: {
				...ask.request,
				question: {
					questions: [
						{
							id: 'computer-use-other-provider',
							question: 'Where?',
							multiSelect: false,
							allowFreeText: false,
							options: [
								{ id: 'allow', label: 'To the chosen provider' },
								{ id: 'keep', label: 'Keep current' },
							],
						},
					],
				},
			},
		})
		expect(task.state.approval?.provider?.keep).toBe('Keep current')
		expect(host.provider).not.toHaveBeenCalled()
		expect(() => task.answer('p1', 'once')).toThrow()
		await task.answer('p1', 'deny')
		expect(host.provider).toHaveBeenCalledExactlyOnceWith('own', 'p1', 'keep')
		expect(host.answer).not.toHaveBeenCalled()
	})
	it('stops an unsupported question instead of hiding it or consenting', async () => {
		const { task, host } = fixture()
		await task.send('inspect')
		task.observe(ask)
		expect(host.answer).not.toHaveBeenCalled()
		expect(host.cancel).toHaveBeenCalledExactlyOnceWith('own')
		task.observe({ ...done, update: { kind: 'turn_ended', stopReason: 'cancelled' } })
		expect(task.state.error).toMatch(/approval/)
	})
	it('only surfaces known setup errors and allows retry', async () => {
		const { task, host } = fixture()
		host.create
			.mockRejectedValueOnce(new Error('private details'))
			.mockRejectedValueOnce(new ExpectedHostAnswer('Trust this folder first.'))
		await expect(task.send('check')).rejects.toThrow('Check your project')
		expect(task.state.error).not.toContain('private')
		await expect(task.send('check')).rejects.toThrow('Trust this folder first.')
		await task.send('retry')
		expect(host.send).toHaveBeenCalledTimes(1)
	})
})

describe('taking back a task to send it again with what was added', () => {
	const whole = 'open the notes and write tomorrow’s list'
	const call = (status: 'pending' | 'completed', title = 'computer_use'): DesktopEvent => ({
		kind: 'update',
		sessionId: 'own',
		projectId: 'project',
		update: {
			kind: 'tool_call',
			toolCallId: 'c1',
			title,
			status,
			view: { kind: 'generic', label: title },
		},
	})
	const step = (verdict: 'looked' | 'sent' | 'confirmed' | 'not_sent'): DesktopEvent => ({
		kind: 'computer-step',
		sessionId: 'own',
		step: { sessionId: 'own', at: '2026-01-01T00:00:00.000Z', action: 'clicked', verdict },
	})
	const pointer = (kind: 'move' | 'click' | 'control'): DesktopEvent => ({
		kind: 'computer-pointer',
		sessionId: 'own',
		point: { kind, x: 1, y: 1 },
	})
	const cancelled = {
		...done,
		update: { kind: 'turn_ended', stopReason: 'cancelled', turnId: 'first' },
	} as const satisfies DesktopEvent

	async function working() {
		const parts = fixture()
		await parts.task.send('open the notes')
		parts.host.paint.mockClear()
		return parts
	}
	/** The bar shows one task at work from the first request to the second. */
	const painted = (host: ReturnType<typeof fixture>['host']) =>
		host.paint.mock.calls.map(([state]) => (state as ControlBarState).running)

	it.each([
		['the receipt first', [cancelled, idle]],
		['idle first', [idle, cancelled]],
	])('sends the whole request once the first is really over, %s', async (_name, events) => {
		const { task, host } = await working()
		const outcome = task.restart(() => whole)
		expect(host.cancel).toHaveBeenCalledExactlyOnceWith('own')
		task.observe(events[0] as DesktopEvent)
		expect(host.send).toHaveBeenCalledOnce()
		task.observe(events[1] as DesktopEvent)
		await expect(outcome).resolves.toBe('sent')
		expect(host.send).toHaveBeenLastCalledWith('own', whole)
		expect(host.create).toHaveBeenCalledOnce()
		expect(painted(host)).toEqual([true])
		expect(task.state.error).toBeUndefined()
		expect(host.finished).not.toHaveBeenCalled()
	})

	it('waits for a call still running, and goes on when it only looked', async () => {
		const { task, host } = await working()
		task.observe(call('pending'))
		const outcome = task.restart(() => whole)
		expect(host.cancel).not.toHaveBeenCalled()
		task.observe(step('looked'))
		task.observe(call('completed'))
		expect(host.cancel).toHaveBeenCalledOnce()
		task.observe(cancelled)
		task.observe(idle)
		await expect(outcome).resolves.toBe('sent')
	})

	it.each([
		['a click', step('sent')],
		['a confirmed step', step('confirmed')],
		['a step that did not arrive', step('not_sent')],
		['a pointer press', pointer('control')],
		['another tool', call('pending', 'computer_task')],
	])('never starts again a task that has done something: %s', async (_name, event) => {
		const { task, host } = await working()
		task.observe(event)
		expect(task.restart(() => whole)).toBeUndefined()
		expect(host.cancel).not.toHaveBeenCalled()
	})

	it('a look and a moving pointer are not something done', async () => {
		const { task } = await working()
		task.observe(step('looked'))
		task.observe(pointer('move'))
		task.observe(call('pending'))
		task.observe(call('completed'))
		expect(task.restart(() => whole)).toBeDefined()
	})

	it('leaves the task as it is when the call it waited for acted', async () => {
		const { task, host } = await working()
		task.observe(call('pending'))
		const outcome = task.restart(() => whole)
		task.observe(step('sent'))
		task.observe(call('completed'))
		await expect(outcome).resolves.toBe('refused')
		expect(host.cancel).not.toHaveBeenCalled()
		expect(task.state.running).toBe(true)
	})

	it('sends nothing again where something was done while it was being stopped', async () => {
		const { task, host } = await working()
		const outcome = task.restart(() => whole)
		task.observe(step('sent'))
		await expect(outcome).resolves.toBe('refused')
		task.observe(cancelled)
		task.observe(idle)
		expect(host.send).toHaveBeenCalledOnce()
		expect(task.state.running).toBe(false)
	})

	it('adds nothing while a card waits for the person', async () => {
		const first = await working()
		first.host.approval.mockReturnValue({ id: 'p1', title: 'Allow?', detail: '', once: true })
		first.task.observe(ask)
		expect(first.task.restart(() => whole)).toBeUndefined()

		const second = await working()
		second.task.observe(call('pending'))
		const outcome = second.task.restart(() => whole)
		second.host.approval.mockReturnValue({ id: 'p1', title: 'Allow?', detail: '', once: true })
		second.task.observe(ask)
		await expect(outcome).resolves.toBe('refused')
		expect(second.host.cancel).not.toHaveBeenCalled()
	})

	it('a stop while it is being taken back keeps it stopped', async () => {
		const { task, host } = await working()
		const outcome = task.restart(() => whole)
		task.stop()
		await expect(outcome).resolves.toBe('dropped')
		task.observe(cancelled)
		task.observe(idle)
		expect(host.send).toHaveBeenCalledOnce()
		expect(task.state).toMatchObject({ running: false, error: 'Task stopped.' })
	})

	it('waits for the request to reach the engine before stopping it', async () => {
		const { task, host } = fixture()
		let arrived = () => {}
		host.send.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					arrived = resolve
				}),
		)
		const sending = task.send('open the notes')
		await vi.waitFor(() => expect(host.send).toHaveBeenCalled())
		expect(task.restart(() => whole)).toBeDefined()
		expect(host.cancel).not.toHaveBeenCalled()
		arrived()
		await sending
		expect(host.cancel).toHaveBeenCalledOnce()
	})

	it('a turn that ends by itself meanwhile is sent again, its answer not shown', async () => {
		const { task, host } = await working()
		task.observe(call('pending'))
		const outcome = task.restart(() => whole)
		task.observe(done)
		task.observe(idle)
		await expect(outcome).resolves.toBe('sent')
		expect(host.send).toHaveBeenLastCalledWith('own', whole)
		expect(task.state.result).toBeUndefined()
	})

	it('goes idle where there is nothing to send any more', async () => {
		const { task, host } = await working()
		const outcome = task.restart(() => undefined)
		task.observe(cancelled)
		task.observe(idle)
		await expect(outcome).resolves.toBe('dropped')
		expect(task.state).toEqual({ running: false })
		expect(host.send).toHaveBeenCalledOnce()
	})
})

describe('a live task that ran and ended by itself', () => {
	const finishedWith = async (
		verdicts: readonly ('confirmed' | 'sent' | 'not_sent' | 'failed' | 'looked')[],
		result?: string,
		failedCall?: boolean,
	) => {
		const { task, host } = fixture()
		await task.send('Type the name and send it.', undefined, 'live')
		for (const verdict of verdicts)
			task.observe({
				kind: 'computer-step',
				sessionId: 'own',
				step: { sessionId: 'own', at: '2026-01-01T00:00:00.000Z', action: 'Pressed', verdict },
			})
		if (failedCall)
			task.observe({
				kind: 'update',
				sessionId: 'own',
				projectId: 'project',
				update: {
					kind: 'tool_call',
					toolCallId: 'c1',
					title: 'computer_use',
					status: 'failed',
					view: { kind: 'generic', label: 'computer_use' },
				},
			})
		task.observe({
			...done,
			update: {
				...done.update,
				turnId: 'private',
				...(result ? { result } : {}),
			},
		})
		task.observe(idle)
		expect(host.finished).toHaveBeenCalledTimes(1)
		return host.finished.mock.calls[0]?.[0]
	}

	it.each([
		['one step went out', ['sent']],
		['one step was checked', ['confirmed']],
		['a look followed the step', ['sent', 'looked']],
		['a later step put a failed one right', ['failed', 'sent']],
	] as const)('is delivered where %s', async (_, verdicts) => {
		expect(await finishedWith(verdicts)).toBe('delivered')
	})

	it.each(['Done.', 'I typed the name and sent it.', 'The message has been sent.'])(
		'is delivered where the answer claims it: %s',
		async (answer) => {
			expect(await finishedWith(['sent', 'confirmed'], answer)).toBe('delivered')
			expect(await finishedWith([], answer)).toBe('failed')
		},
	)

	it.each([
		['I cannot type into the password field.', ['sent']],
		['Done.', ['sent']],
		['3973', ['sent', 'sent']],
	] as const)('is not delivered after a failed computer call (%s)', async (answer, verdicts) => {
		expect(await finishedWith(verdicts, answer, true)).not.toBe('delivered')
	})

	it.each([
		['no step was told', []],
		['it only looked', ['looked']],
		['its last step failed', ['sent', 'failed']],
		['its last step did not go out', ['sent', 'not_sent', 'looked']],
	] as const)('stays unverified where %s', async (_, verdicts) => {
		expect(await finishedWith(verdicts)).toBe('unverified')
	})
})
