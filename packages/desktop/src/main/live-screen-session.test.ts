import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveScreenSession } from './live-screen-session.js'

/** How a command is answered that the person stopped, and one that did not finish for another reason. */
const theirs = { status: 'interrupted', code: 'user_input' } as const
const told =
	'The task did not finish. Some of it may have happened: check the next picture before you do it again.'
const unfinished = {
	status: 'failed',
	code: 'execution_failed',
	output: told,
	reason: told,
} as const

function fixture(navigation = false) {
	let busy = false
	const host = {
		navigation,
		navigationStage: vi.fn(),
		outcome: vi.fn(),
		clickResult: vi.fn(),
		effectObserved: vi.fn(),
		current: vi.fn(() => true),
		sameTarget: vi.fn(() => true),
		busy: () => busy,
		reviewing: vi.fn(() => false),
		run: vi.fn(async (_task: string) => {
			busy = true
		}),
		halt: vi.fn(),
		expired: vi.fn(),
	}
	const live = new LiveScreenSession(host)
	const finish = async (status: Parameters<typeof live.settled>[0], app?: string) => {
		busy = false
		live.settled(status, app)
		await Promise.resolve()
	}
	return { live, host, finish }
}

describe('live turn ownership', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())
	const selection = (clickId: string) => ({
		x: 12,
		y: 42,
		clickId,
		screenId: 'live',
		expiresAt: Date.now() + 3000,
		current: () => true,
	})
	it('ends a running task only where the command that started it is taken back', async () => {
		const { live } = fixture()
		expect(live.submit('First', false, selection('a'))).toBe(true)
		expect(live.submit('Second', false, selection('b'))).toBe(true)
		await Promise.resolve()
		expect(live.takeBack(['other'])).toBe(false)
		expect(live.working).toBe(true)
		// The queued one never starts; the running one stays.
		expect(live.takeBack(['b'])).toBe(false)
		expect(live.working).toBe(true)
		expect(live.takeBack(['a'])).toBe(true)
	})
	it('records one private outcome per owned receipt without exposing task or application data', async () => {
		const { live, host, finish } = fixture(true)
		host.outcome.mockImplementation(() => {
			throw new Error('no diagnostics')
		})
		live.settled('reported')
		expect(live.submit('Launch Chat then click "People".')).toBe(true)
		live.settled('activated', 'Still busy')
		expect(host.outcome).not.toHaveBeenCalled()
		await finish('activated', 'Work Chat')
		expect(host.run).toHaveBeenLastCalledWith('Click "People" in foreground "Work Chat".')
		await finish('unverified')
		await finish('reported')
		expect(host.outcome.mock.calls).toEqual([['activated'], ['unverified']])
		// The unconfirmed step may have changed the screen too.
		expect(host.effectObserved).toHaveBeenCalledTimes(2)
		expect(host.navigationStage).toHaveBeenLastCalledWith('stopped')
	})
	it('reports only the verified press on the original session, after the operator is idle', async () => {
		const { live, host, finish } = fixture()
		expect(live.submit('First', false, selection('a'))).toBe(true)
		expect(live.submit('Second', false, selection('b'))).toBe(true)
		await Promise.resolve()
		live.settled('reported')
		expect(host.clickResult).not.toHaveBeenCalled()
		await finish('reported')
		expect(host.clickResult).toHaveBeenCalledExactlyOnceWith({
			sessionId: 'live',
			commandId: 'a',
			status: 'succeeded',
		})
		await finish('reported')
		await finish('reported')
		expect(host.clickResult).toHaveBeenCalledTimes(2)
		expect(host.clickResult).toHaveBeenLastCalledWith({
			sessionId: 'live',
			commandId: 'b',
			status: 'succeeded',
		})
	})
	it.each([
		['delivered', 'succeeded', 1],
		['refused', 'failed', 0],
	] as const)(
		'tells the peer that its click was %s and retires older pictures only if input went out',
		async (outcome, status, retired) => {
			const { live, host, finish } = fixture()
			expect(live.submit('First', false, selection('a'))).toBe(true)
			await finish(outcome)
			expect(host.clickResult).toHaveBeenCalledExactlyOnceWith({
				sessionId: 'live',
				commandId: 'a',
				status,
			})
			expect(host.effectObserved).toHaveBeenCalledTimes(retired)
			expect(host.run).toHaveBeenCalledOnce()
		},
	)
	it.each(['delivered', 'refused'] as const)(
		'runs a queued request without a point only after a click that went out (%s)',
		async (outcome) => {
			const { live, host, finish } = fixture()
			expect(live.submit('First', false, selection('a'))).toBe(true)
			expect(live.submit('Open Notes.')).toBe(true)
			await finish(outcome)
			expect(host.run.mock.calls.slice(1)).toEqual(outcome === 'delivered' ? [['Open Notes.']] : [])
			expect(host.expired).toHaveBeenCalledTimes(outcome === 'delivered' ? 0 : 1)
		},
	)
	it.each(['delivered', 'refused'] as const)(
		'tells the peer that a queued click from before a %s one was never sent',
		async (outcome) => {
			const { live, host, finish } = fixture()
			let valid = true
			host.effectObserved.mockImplementation(() => {
				valid = false
			})
			expect(live.submit('First', false, selection('a'))).toBe(true)
			expect(live.submit('Next', false, { ...selection('b'), current: () => valid })).toBe(true)
			await finish(outcome)
			expect(host.run).toHaveBeenCalledOnce()
			expect(host.clickResult).toHaveBeenLastCalledWith({
				sessionId: 'live',
				commandId: 'b',
				status: 'skipped',
			})
			expect(host.expired).toHaveBeenCalledOnce()
		},
	)
	it.each([
		'unverified',
		'failed',
		'cancelled',
		'changed',
		'closed',
		'interrupted',
		'stopped',
		'sequence',
	] as const)('does not acknowledge a %s click as performed', async (reason) => {
		const { live, host, finish } = fixture()
		host.current.mockReturnValue(false)
		const point = {
			...selection('reviewed'),
			...(reason === 'sequence' ? { following: [{ x: 2, y: 4 }] } : {}),
		}
		expect(live.submit('First', false, point)).toBe(false)
		expect(await live.reviewed('First', point)).toBe(true)
		expect(await live.reviewed('Duplicate', point)).toBe(false)
		if (reason === 'changed') host.sameTarget.mockReturnValue(false)
		if (reason === 'interrupted') live.interrupt()
		if (reason === 'stopped') live.interrupt(false, true)
		if (reason === 'closed') live.close()
		await finish(
			reason === 'failed' || reason === 'unverified' || reason === 'cancelled'
				? reason
				: 'reported',
		)
		// Where the press may have gone out it is never said to be unrun. It is interrupted only where
		// the person stopped it. Another screen, a closed session and a sequence get no answer.
		const press = { sessionId: 'live', commandId: 'reviewed' }
		expect(host.clickResult.mock.calls).toEqual(
			reason === 'changed' || reason === 'closed' || reason === 'sequence'
				? []
				: reason === 'cancelled' || reason === 'stopped'
					? [[{ ...press, ...theirs }]]
					: [[{ ...press, ...unfinished }]],
		)
		expect(host.run).toHaveBeenCalledOnce()
		expect(host.halt).toHaveBeenCalledTimes(
			reason === 'interrupted' || reason === 'stopped' || reason === 'closed' ? 1 : 0,
		)
		expect(live.working).toBe(false)
	})
	it('rejects invalid approvals and releases ownership on a dispatch error', async () => {
		const { live, host, finish } = fixture()
		const point = selection('gone')
		host.sameTarget.mockReturnValueOnce(false)
		expect(await live.reviewed('First', point)).toBe(false)
		expect(await live.reviewed('First', { ...point, current: () => false })).toBe(false)
		host.run.mockRejectedValueOnce(new Error('rejected'))
		await expect(live.reviewed('First', point)).rejects.toThrow('rejected')
		expect(live.working).toBe(false)
		expect(await live.reviewed('Next')).toBe(true)
		await finish('reported')
		// The press that failed to dispatch is answered once, and never as unrun.
		expect(host.clickResult).toHaveBeenCalledExactlyOnceWith({
			sessionId: 'live',
			commandId: 'gone',
			...unfinished,
		})
	})
	it('keeps a queued location bound to its picture without extending its lifetime', async () => {
		const { live, finish, host } = fixture()
		const point = {
			x: 12,
			y: 42,
			screenId: 'screen',
			expiresAt: Date.now() + 500,
			current: () => true,
		}
		live.submit('First')
		expect(live.submit('Second', false, point)).toBe(true)
		vi.advanceTimersByTime(501)
		await finish('reported')
		expect(host.run).toHaveBeenCalledTimes(1)
		expect(host.expired).toHaveBeenCalledOnce()
	})
	it.each([
		'fresh',
		'old position',
		'first click',
		'changed display',
		'late',
		'interrupted',
		'correction',
		'review',
		'disabled',
	] as const)(
		'resolves a new target after verified activation only for a fresh, independent utterance (%s)',
		async (scenario) => {
			const { live, finish, host } = fixture()
			expect(
				live.submit(
					'Open an app',
					false,
					scenario === 'first click' ? selection('one') : undefined,
				),
			).toBe(true)
			expect(
				live.submit(
					'Second',
					scenario === 'correction',
					scenario === 'old position' ? selection('two') : undefined,
				),
			).toBe(true)
			if (scenario === 'late') vi.advanceTimersByTime(4000)
			if (scenario === 'changed display') host.sameTarget.mockReturnValue(false)
			if (scenario === 'disabled') host.current.mockReturnValue(false)
			if (scenario === 'review') host.reviewing.mockReturnValue(true)
			if (scenario === 'interrupted') live.interrupt()
			await finish('activated')
			expect(host.clickResult.mock.calls.map(([receipt]) => receipt.status)).toEqual(
				// The app it opened is what the click was for; a stopped click is not sent again. One that
				// pointed at the screen as it was before is answered as not made.
				scenario === 'first click' ? ['succeeded'] : scenario === 'old position' ? ['skipped'] : [],
			)
			// One that points at nothing keeps its place however long the task before it took.
			const runs = scenario === 'fresh' || scenario === 'late'
			expect(host.run).toHaveBeenCalledTimes(runs ? 2 : 1)
			if (runs) expect(host.run).toHaveBeenLastCalledWith('Second')
			else if (scenario !== 'interrupted') expect(host.expired).toHaveBeenCalledOnce()
		},
	)
	it.each([
		'released',
		'replaced',
		'different display',
		'review',
		'interrupted',
		'cancelled',
	] as const)(
		'closes an expired queued click once, only on its live display (%s)',
		async (mode) => {
			const { live, host, finish } = fixture()
			live.submit('First')
			expect(live.submit('Click', false, selection('queued'))).toBe(true)
			vi.advanceTimersByTime(3001)
			if (mode === 'replaced') expect(live.submit('New')).toBe(true)
			if (mode === 'different display') host.sameTarget.mockReturnValue(false)
			if (mode === 'review') host.reviewing.mockReturnValue(true)
			if (mode === 'interrupted') live.interrupt()
			await finish(mode === 'cancelled' ? 'cancelled' : 'reported')
			await finish('reported')
			if (mode === 'released' || mode === 'replaced') {
				expect(host.clickResult).toHaveBeenCalledExactlyOnceWith({
					commandId: 'queued',
					sessionId: 'live',
					status: 'skipped',
				})
			} else if (mode === 'interrupted') {
				// It never ran, and the person did not stop it: it is stale.
				expect(host.clickResult).toHaveBeenCalledExactlyOnceWith({
					commandId: 'queued',
					sessionId: 'live',
					status: 'skipped',
					code: 'stale_context',
				})
			} else if (mode === 'cancelled') {
				expect(host.clickResult).toHaveBeenCalledExactlyOnceWith({
					commandId: 'queued',
					sessionId: 'live',
					...theirs,
				})
			} else expect(host.clickResult).not.toHaveBeenCalled()
			expect(host.run.mock.calls).toEqual(mode === 'replaced' ? [['First'], ['New']] : [['First']])
		},
	)

	it('retires pre-effect points before draining the queue and keeps the completed receipt', async () => {
		const { live, host, finish } = fixture()
		let valid = true
		host.effectObserved.mockImplementation(() => {
			valid = false
		})
		expect(live.submit('First', false, selection('sent'))).toBe(true)
		expect(live.submit('Next', false, { ...selection('old'), current: () => valid })).toBe(true)
		await finish('reported')
		expect(host.effectObserved).toHaveBeenCalledOnce()
		expect(host.clickResult.mock.calls).toEqual([
			[{ sessionId: 'live', commandId: 'sent', status: 'succeeded' }],
			[{ sessionId: 'live', commandId: 'old', status: 'skipped' }],
		])
		expect(host.run).toHaveBeenCalledOnce()
		expect(host.expired).toHaveBeenCalledOnce()
		expect(live.submit('Fresh', false, selection('fresh'))).toBe(true)
		// Input may have gone out, so pictures from before it are stale as well.
		await finish('unverified')
		expect(host.effectObserved).toHaveBeenCalledTimes(2)
	})
	it.each([
		'Search for "Ada" in the Work Chat app.',
		'Open Work Chat then click "Ada" and send a message.',
		'Open the first result and click "Ada".',
		'Open first link then click "Details".',
		'Open selected document then click "Zoom".',
		'Open Work Chat if ready then click "Ada".',
		'Do not open Work Chat then click "Ada".',
		'Launch Work Chat then click "Ada" twice.',
		'Open Work Chat and click "Ada" in Favorites.',
		'Open Work Chat then click "Ada"\nOpen Mail.',
	])('keeps ambiguous, conditional and longer goals intact (%s)', async (task) => {
		const { live, host, finish } = fixture(true)
		expect(live.submit(task)).toBe(true)
		await finish('reported')
		expect(host.run).toHaveBeenCalledExactlyOnceWith(task)
	})
	it.each([
		'off',
		'reviewed',
		'correction',
		'display',
		'deadline',
		'wrong outcome',
		'denied',
		'gap',
		'stop',
		'bad name',
		'ok',
	])('keeps the app handoff bounded to the original live request (%s)', async (mode) => {
		const { live, host, finish } = fixture(mode !== 'off')
		const task = 'Launch Chat, then click "Şule Öztürk".'
		if (mode === 'reviewed') {
			host.current.mockReturnValue(false)
			expect(await live.reviewed(task)).toBe(true)
		} else expect(live.submit(task)).toBe(true)
		if (mode === 'reviewed' || mode === 'off') {
			await finish('activated')
			expect(host.run).toHaveBeenCalledExactlyOnceWith(task)
			return
		}
		expect(host.run).toHaveBeenCalledExactlyOnceWith('Launch Chat.')
		if (mode === 'correction') expect(live.submit('Launch Notes.', true)).toBe(true)
		if (mode === 'deadline') vi.advanceTimersByTime(8000)
		if (mode === 'denied') host.current.mockReturnValue(false)
		if (mode === 'display') host.sameTarget.mockReturnValue(false)
		if (mode === 'gap') live.pictureGap()
		if (mode === 'stop') live.interrupt()
		await finish(
			mode === 'wrong outcome' ? 'reported' : mode === 'correction' ? 'cancelled' : 'activated',
			mode === 'bad name' ? 'bad" app' : 'Work Chat',
		)
		if (mode === 'ok' || mode === 'correction') {
			expect(host.run.mock.calls[1]).toEqual([
				mode === 'ok' ? 'Click "Şule Öztürk" in foreground "Work Chat".' : 'Launch Notes.',
			])
			await finish('reported')
			expect(host.run).toHaveBeenCalledTimes(2)
		} else expect(host.run).toHaveBeenCalledOnce()
	})
	const launchPath = 'Launch Chat then click "People" then click "Ada Lovelace".'
	const activePath = 'Click "People" then click "Ada Lovelace" in foreground "Work Chat".'
	const people = 'Click "People" in foreground "Work Chat".'
	const ada = 'Click "Ada Lovelace" in foreground "Work Chat".'
	it('accepts a six-second activation but still expires the next handoff at four seconds', async () => {
		const { live, host, finish } = fixture(true)
		expect(live.submit(launchPath)).toBe(true)
		vi.advanceTimersByTime(6000)
		expect(host.run).toHaveBeenCalledExactlyOnceWith('Launch Chat.')
		await finish('activated', 'Work Chat')
		expect(host.run.mock.calls).toEqual([['Launch Chat.'], [people]])
		vi.advanceTimersByTime(4000)
		await finish('reported')
		expect(host.run).toHaveBeenCalledTimes(2)
		expect(host.navigationStage).toHaveBeenLastCalledWith('stopped')
		expect(host.expired).toHaveBeenCalledOnce()
	})
	it.each([true, false])('resolves one named step at a time (launch=%s)', async (launch) => {
		const { live, host, finish } = fixture(true)
		expect(live.submit(launch ? launchPath : activePath)).toBe(true)
		if (launch) {
			expect(host.run.mock.calls).toEqual([['Launch Chat.']])
			vi.advanceTimersByTime(3000)
			await finish('activated', 'Work Chat')
		}
		expect(host.run).toHaveBeenLastCalledWith(people)
		expect(live.submit('Other task')).toBe(false)
		live.settled('reported')
		await Promise.resolve()
		expect(host.run).toHaveBeenLastCalledWith(people)
		vi.advanceTimersByTime(3000)
		await finish('reported')
		expect(host.run).toHaveBeenLastCalledWith(ada)
		expect(host.navigationStage.mock.calls).toEqual([['started']])
		expect(live.working).toBe(true)
		await finish('reported')
		await finish('reported')
		expect(live.working).toBe(false)
		expect(host.run.mock.calls).toEqual([...(launch ? [['Launch Chat.']] : []), [people], [ada]])
		expect(host.effectObserved).toHaveBeenCalledTimes(launch ? 3 : 2)
		expect(host.clickResult).not.toHaveBeenCalled()
		expect(host.navigationStage.mock.calls).toEqual([['started'], ['complete']])
	})

	it.each([
		'Launch Browser then click "People" then click "people".',
		'Launch Work -- then click "People" then click "Ada".',
		'Launch Browser then click "Details" then click "Ｄｅｔａｉｌｓ".',
		'Launch One Two Three Four Five then click "People".',
		'Launch Browser then click "People" then click "1".',
		'Launch Browser then click "People" then click "Ada " .',
		'Launch Browser then click "People" then click "A\u200bda".',
		'Launch Browser then click "People" then click "Ada" if visible.',
		'Launch Browser then click "People" then click "Ada" in foreground "Other".',
		'Click "People" then click "Ada".',
		'Click "People" and click "Ada" in foreground "Work Chat".',
		'Click "People" then click "Ada" in foreground "Work Chat".\nLaunch Other.',
		'Launch Chat then click "People" then click "Ada" then click "Overview" then click "Colors" then click "Tools" then click "Blue".',
	])('never extracts partial navigation from a different task (%s)', async (task) => {
		const { live, host, finish } = fixture(true)
		expect(live.submit(task)).toBe(true)
		await finish('activated', 'Browser')
		expect(host.run).toHaveBeenCalledExactlyOnceWith(task)
		expect(host.navigationStage).not.toHaveBeenCalled()
	})

	it.each([
		['Chat', 'People', 'Send'],
		['Microsoft Access', 'File', 'Save'],
		['Notizen', 'Datei', 'Weiter'],
		['Ses ve Müzik', 'Seçili klasör', 'Kaydet'],
		['Éditeur', 'Partager', 'Enregistrer'],
		['カレンダー', '次へ', '削除'],
		['कैलेंडर', 'साझा करें', 'जारी रखें'],
		['Track and Field', 'First result', 'Log out'],
	])('takes the names in a route as data in any language: %s, %s, %s', async (app, one, two) => {
		const { live, host, finish } = fixture(true)
		expect(live.submit(`Launch ${app} then click "${one}" then click "${two}".`)).toBe(true)
		await finish('activated', app)
		await finish('reported')
		await finish('reported')
		expect(host.run.mock.calls).toEqual([
			[`Launch ${app}.`],
			[`Click "${one}" in foreground "${app}".`],
			[`Click "${two}" in foreground "${app}".`],
		])
		expect(host.navigationStage).toHaveBeenLastCalledWith('complete')
	})

	it.each([launchPath, activePath])(
		'runs an approved route by the same verified steps, once (%s)',
		async (task) => {
			const { live, host, finish } = fixture(true)
			host.sameTarget.mockReturnValue(false)
			expect(await live.reviewed(task)).toBe(false)
			host.sameTarget.mockReturnValue(true)
			expect(await live.reviewed(task, selection('point'))).toBe(false)
			expect(host.run).not.toHaveBeenCalled()
			expect(await live.reviewed(task)).toBe(true)
			expect(await live.reviewed(task)).toBe(false)
			const launch = task === launchPath
			if (launch) await finish('activated', 'Work Chat')
			expect(host.run).toHaveBeenLastCalledWith(people)
			await finish('reported')
			expect(host.run).toHaveBeenLastCalledWith(ada)
			await finish('reported')
			expect(host.run).toHaveBeenCalledTimes(launch ? 3 : 2)
			expect(host.navigationStage.mock.calls).toEqual([['started'], ['complete']])
		},
	)

	it('stops an approved route at its first unverified step', async () => {
		const { live, host, finish } = fixture(true)
		expect(await live.reviewed(activePath)).toBe(true)
		await finish('unverified')
		expect(host.run).toHaveBeenCalledExactlyOnceWith(people)
		expect(host.navigationStage).toHaveBeenLastCalledWith('stopped')
	})

	it.each([launchPath, activePath])(
		'does not upgrade a task from a review-only session or a positioned task (%s)',
		async (task) => {
			const { live, host } = fixture(true)
			expect(live.submit(task, false, selection('point'))).toBe(false)
			host.current.mockReturnValue(false)
			expect(await live.reviewed(task)).toBe(false)
			host.current.mockReturnValue(true)
			host.navigation = false
			expect(live.submit(task)).toBe(false)
			expect(host.run).not.toHaveBeenCalled()
		},
	)

	it('never attaches an earlier picture to an app handoff even with a reviewed proposal', async () => {
		const { live, host } = fixture(true)
		const task = 'Launch Chat then click "People".'
		expect(live.submit(task, false, selection('point'))).toBe(false)
		expect(await live.reviewed(task, selection('point'))).toBe(false)
		expect(host.run).not.toHaveBeenCalled()
	})

	it.each(['failed', 'cancelled', 'unverified', 'activated'] as const)(
		'requires a verified click before a subsequent step (%s)',
		async (outcome) => {
			const { live, host, finish } = fixture(true)
			expect(live.submit(launchPath)).toBe(true)
			await finish('activated', 'Work Chat')
			await finish(outcome, 'Other App')
			await finish('reported')
			expect(host.run.mock.calls).toEqual([['Launch Chat.'], [people]])
			expect(host.navigationStage.mock.calls).toEqual([['started'], ['stopped']])
			expect(live.working).toBe(false)
		},
	)

	it.each([
		'review',
		'disabled',
		'access',
		'target',
		'gap',
		'pause',
		'correction',
		'interrupt',
		'close',
		'late',
	] as const)('withdraws the next named step before dispatch on %s', async (cause) => {
		const { live, host, finish } = fixture(true)
		expect(live.submit(activePath)).toBe(true)
		const handoff = finish('reported')
		if (cause === 'review') host.reviewing.mockReturnValue(true)
		if (cause === 'disabled') host.navigation = false
		if (cause === 'access') host.current.mockReturnValue(false)
		if (cause === 'target') host.sameTarget.mockReturnValue(false)
		if (cause === 'gap') live.pictureGap()
		if (cause === 'pause') live.clearPending()
		if (cause === 'correction') expect(live.submit('Replacement', true)).toBe(false)
		if (cause === 'interrupt') live.interrupt()
		if (cause === 'close') live.close()
		if (cause === 'late') vi.advanceTimersByTime(4000)
		await handoff
		expect(host.run).toHaveBeenCalledExactlyOnceWith(people)
		expect(host.navigationStage.mock.calls).toEqual([['started'], ['stopped']])
		expect(live.working).toBe(false)
	})

	it.each([1000, 3000])('bounds five named steps even with fresh handoffs (%s ms)', async (ms) => {
		const { live, host, finish } = fixture(true)
		const labels = ['People', 'Ada Lovelace', 'Details', 'Topics', 'Blue']
		expect(live.submit(`Launch Chat${labels.map((s) => ` then click "${s}"`).join('')}.`)).toBe(
			true,
		)
		for (let i = 0; i <= labels.length; i++) {
			vi.advanceTimersByTime(ms)
			if (i === 0) await finish('activated', 'Work Chat')
			else await finish('reported')
		}
		const steps = ms === 3000 ? 3 : 5
		expect(host.run.mock.calls).toEqual([
			['Launch Chat.'],
			...labels.slice(0, steps).map((s) => [`Click "${s}" in foreground "Work Chat".`]),
		])
		expect(host.navigationStage).toHaveBeenLastCalledWith(ms === 3000 ? 'stopped' : 'complete')
	})

	it('preempts the remaining labels only through acknowledged cancellation', async () => {
		const { live, host, finish } = fixture(true)
		expect(live.submit(launchPath)).toBe(true)
		await finish('activated', 'Work Chat')
		expect(live.submit('Launch Notes.', true)).toBe(true)
		expect(host.halt).toHaveBeenCalledOnce()
		expect(host.run).toHaveBeenLastCalledWith(people)
		await finish('cancelled')
		await finish('activated', 'Notes')
		expect(host.run.mock.calls).toEqual([['Launch Chat.'], [people], ['Launch Notes.']])
		expect(host.navigationStage.mock.calls).toEqual([['started'], ['stopped']])
	})

	it('does not treat an app activation as the last verified click when draining a follow-up', async () => {
		const { live, host, finish } = fixture(true)
		expect(live.submit(activePath)).toBe(true)
		await finish('reported')
		expect(live.submit('New task')).toBe(true)
		await finish('activated', 'Other App')
		expect(host.run.mock.calls).toEqual([[people], [ada]])
		expect(host.navigationStage).toHaveBeenLastCalledWith('stopped')
		expect(host.expired).toHaveBeenCalledOnce()
	})

	it('drops a queued path across a picture gap without replaying the command', async () => {
		const { live, host, finish } = fixture(true)
		live.submit('First')
		expect(live.submit(activePath)).toBe(true)
		live.pictureGap()
		await finish('reported')
		expect(host.run).toHaveBeenCalledExactlyOnceWith('First')
		expect(host.navigationStage).not.toHaveBeenCalled()
	})

	it('releases ownership on dispatch failure even if stage reporting fails', async () => {
		const { live, host, finish } = fixture(true)
		host.navigationStage.mockImplementation(() => {
			throw new Error('no diagnostics')
		})
		expect(live.submit(activePath)).toBe(true)
		host.run.mockRejectedValueOnce(new Error('interrupted'))
		await finish('reported')
		await Promise.resolve()
		expect(live.working).toBe(false)
		expect(host.run.mock.calls).toEqual([[people], [ada]])
		expect(host.navigationStage.mock.calls).toEqual([['started'], ['stopped']])
		expect(live.submit('New task')).toBe(true)
	})

	it('checks the display context even on the first submission', () => {
		const { live, host } = fixture()
		host.sameTarget.mockReturnValue(false)
		expect(live.submit('First')).toBe(false)
		expect(host.run).not.toHaveBeenCalled()
		expect(live.working).toBe(false)
	})
	it('queues one fresh follow-up and waits for a private receipt even after dispatch resolves', async () => {
		const { live, host, finish } = fixture()
		expect(live.submit('First')).toBe(true)
		expect(live.submit('Second')).toBe(true)
		expect(live.submit('Third')).toBe(false)
		await Promise.resolve()
		live.settled('reported')
		expect(host.run).toHaveBeenCalledTimes(1)
		await finish('reported')
		expect(host.run).toHaveBeenLastCalledWith('Second')
		expect(host.run).toHaveBeenCalledTimes(2)
	})
	it.each(['review', 'picture gap'] as const)(
		'can still withdraw a queued selection during handoff on %s',
		async (reason) => {
			const { live, host, finish } = fixture()
			live.submit('First')
			expect(live.submit('Second', false, selection('next'))).toBe(true)
			const releasing = finish('reported')
			if (reason === 'review') live.clearPending()
			else live.pictureGap()
			await releasing
			expect(host.run).toHaveBeenCalledExactlyOnceWith('First')
			expect(host.expired).not.toHaveBeenCalled()
			expect(live.submit('Fresh')).toBe(true)
		},
	)
	it('preserves the verified receipt when a correction arrives after the task ended', async () => {
		const { live, host, finish } = fixture()
		live.submit('First', false, selection('original'))
		live.submit('Superseded')
		// ControlSession painted the terminal answer and is waiting for host idle.
		host.busy = () => false
		expect(live.submit('Correction', true)).toBe(false)
		expect(host.halt).not.toHaveBeenCalled()
		await finish('reported')
		expect(host.clickResult).toHaveBeenCalledExactlyOnceWith({
			sessionId: 'live',
			commandId: 'original',
			status: 'succeeded',
		})
		expect(host.run).toHaveBeenCalledTimes(1)
	})
	it.each(['utterance', 'picture'] as const)(
		'accepts an independent follow-up once the previous %s expired',
		async (kind) => {
			const { live, host, finish } = fixture()
			live.submit('First')
			const point = kind === 'picture' ? selection('old') : undefined
			expect(live.submit('Expired', false, point)).toBe(true)
			vi.advanceTimersByTime(point ? 3000 : 4000)
			expect(live.submit('Fresh')).toBe(true)
			expect(live.submit('Extra')).toBe(false)
			await finish('reported')
			expect(host.run.mock.calls).toEqual([['First'], ['Fresh']])
			if (point)
				expect(host.clickResult).toHaveBeenCalledExactlyOnceWith({
					commandId: 'old',
					sessionId: 'live',
					status: 'skipped',
				})
			else expect(host.clickResult).not.toHaveBeenCalled()
		},
	)
	it('never fills the slot of a pending cancellation with an ordinary task', async () => {
		const { live, host, finish } = fixture()
		live.submit('First')
		expect(live.submit('Correction', true)).toBe(true)
		vi.advanceTimersByTime(4000)
		expect(live.submit('Later')).toBe(false)
		await finish('cancelled')
		// The correction points at nothing, so it kept its place however long the stop took.
		expect(host.run.mock.calls).toEqual([['First'], ['Correction']])
		expect(host.expired).not.toHaveBeenCalled()
	})
	it.each(['failed', 'cancelled', 'unverified'] as const)(
		'never continues an ordinary queue after %s',
		async (status) => {
			const { live, host, finish } = fixture()
			live.submit('First')
			live.submit('Second')
			await finish(status)
			expect(host.run).toHaveBeenCalledOnce()
			expect(host.expired).toHaveBeenCalledOnce()
		},
	)
	it.each(['failed', 'reported', 'unverified', 'cancelled'] as const)(
		'requires a cancellation for a spoken correction, got %s',
		async (status) => {
			const { live, host, finish } = fixture()
			expect(live.submit('Correction', true)).toBe(false)
			live.submit('First')
			live.submit('Later')
			expect(live.submit('Replacement', true)).toBe(true)
			expect(host.halt).toHaveBeenCalledOnce()
			expect(host.run).toHaveBeenCalledOnce()
			await finish(status)
			expect(host.run.mock.calls.map(([task]) => task)).toEqual(
				status === 'cancelled' ? ['First', 'Replacement'] : ['First'],
			)
		},
	)
	it('runs a queued request that points at nothing however long the task before it takes', async () => {
		const { live, host, finish } = fixture()
		live.submit('First')
		live.submit('Next')
		vi.advanceTimersByTime(60_000)
		await finish('reported')
		expect(host.run.mock.calls).toEqual([['First'], ['Next']])
		expect(host.expired).not.toHaveBeenCalled()
	})
	it.each(['screen', 'review', 'permission', 'pause', 'close', 'input'] as const)(
		'invalidates pending work on %s',
		async (reason) => {
			const { live, host, finish } = fixture()
			live.submit('First')
			live.submit('Next')
			if (reason === 'screen') host.sameTarget.mockReturnValue(false)
			if (reason === 'review') host.reviewing.mockReturnValue(true)
			if (reason === 'permission') host.current.mockReturnValue(false)
			if (reason === 'pause') live.clearPending()
			if (reason === 'close') live.close()
			if (reason === 'input') live.interrupt()
			await finish('reported')
			expect(host.run).toHaveBeenCalledOnce()
			expect(live.working).toBe(false)
		},
	)
	it('does not cancel an unrelated task and cannot run after close', () => {
		const { host, live } = fixture()
		host.busy = () => true
		expect(live.submit('Start')).toBe(false)
		live.close()
		expect(host.halt).not.toHaveBeenCalled()
		host.busy = () => false
		expect(live.submit('Retry')).toBe(false)
	})

	describe('the text command a task came from, answered once', () => {
		const command = { sessionId: 'live', commandId: 'text-1' }
		const answers = (host: ReturnType<typeof fixture>['host']) =>
			host.clickResult.mock.calls.map(([result]) => result)

		it.each([
			['reported', 'succeeded'],
			['delivered', 'succeeded'],
			['activated', 'succeeded'],
			['refused', 'failed'],
		] as const)('answers a task that ended %s as %s, once', async (outcome, status) => {
			const { live, host, finish } = fixture()
			expect(live.submit('Open Notes.', false, undefined, command)).toBe(true)
			await finish(outcome)
			await finish(outcome)
			// Only a task that ran has a clock, and no answer has words.
			expect(answers(host)).toEqual([
				{
					...command,
					status,
					...(status === 'failed'
						? { code: 'execution_failed' }
						: { timestamp: expect.any(Number) }),
				},
			])
		})

		it.each([
			['reported', 'succeeded'],
			['refused', 'failed'],
		] as const)(
			'never says a task whose command already sent an input did not run: %s',
			async (outcome, status) => {
				const { live, host, finish } = fixture()
				// A draft's press of its field went out before the task that types into it.
				expect(
					live.submit('Open Notes.', false, undefined, {
						...command,
						inputSent: true,
					}),
				).toBe(true)
				await finish(outcome)
				// Failed would say nothing of the command ran, and nothing of the flag reaches the answer.
				expect(answers(host)).toEqual([
					status === 'failed'
						? { ...command, ...unfinished }
						: { ...command, status, timestamp: expect.any(Number) },
				])
			},
		)

		it.each(['unverified', 'failed', 'cancelled'] as const)(
			'answers a task whose effect is unknown as neither run nor unrun (%s)',
			async (outcome) => {
				const { live, host, finish } = fixture()
				live.submit('Open Notes.', false, undefined, command)
				await finish(outcome)
				await finish(outcome)
				// A cancelled task is one the person stopped.
				expect(answers(host)).toEqual([
					{ ...command, ...(outcome === 'cancelled' ? theirs : unfinished) },
				])
			},
		)

		it.each(['activated', 'failed', 'unverified', 'outdated'] as const)(
			'answers a queued click the task before it left unrun, once, and never presses it (%s)',
			async (outcome) => {
				const { live, host, finish } = fixture()
				live.submit('Open an app')
				const point = {
					x: 12,
					y: 42,
					clickId: 'queued',
					screenId: 'live',
					expiresAt: Date.now() + 3000,
					current: () => true,
				}
				expect(live.submit('Click there.', false, point)).toBe(true)
				await finish(outcome)
				expect(answers(host)).toEqual([
					{ sessionId: 'live', commandId: 'queued', status: 'skipped' },
				])
				expect(host.run).toHaveBeenCalledOnce()
			},
		)

		it.each([
			['at once', 'failed'],
			['at once', 'cancelled'],
			['at once', 'unverified'],
			['after what waited was given up', 'failed'],
			['after what waited was given up', 'cancelled'],
			['after what waited was given up', 'unverified'],
		] as const)(
			'answers each command once when Escape is read %s, after a task that %s',
			async (when, outcome) => {
				const { live, host, finish } = fixture()
				live.submit('Open Notes.', false, undefined, command)
				live.submit('Open Maps.', false, undefined, {
					...command,
					commandId: 'waiting',
				})
				const ended = finish(outcome)
				// At once, what waited is still in its slot; a turn later it has been given up.
				if (when !== 'at once') await ended
				live.escape()
				await ended
				const ids = answers(host).map((answer) => answer.commandId)
				expect(ids.sort()).toEqual([command.commandId, 'waiting'].sort())
			},
		)

		it('answers nothing once the shared screen changed', async () => {
			const { live, host, finish } = fixture()
			live.submit('Open Notes.', false, undefined, command)
			host.sameTarget.mockReturnValue(false)
			await finish('reported')
			expect(host.clickResult).not.toHaveBeenCalled()
		})

		it('answers a queued task with its own result after the one before it', async () => {
			const { live, host, finish } = fixture()
			live.submit('Open Notes.', false, undefined, command)
			expect(
				live.submit('Open Maps.', false, undefined, {
					...command,
					commandId: 'text-2',
				}),
			).toBe(true)
			await finish('reported')
			await Promise.resolve()
			expect(host.run).toHaveBeenLastCalledWith('Open Maps.')
			await finish('delivered')
			expect(answers(host).map(({ commandId, status }) => [commandId, status])).toEqual([
				['text-1', 'succeeded'],
				['text-2', 'succeeded'],
			])
		})

		it('answers a route once, when its last step is verified', async () => {
			const { live, host, finish } = fixture(true)
			live.submit(launchPath, false, undefined, command)
			await finish('activated', 'Work Chat')
			expect(host.clickResult).not.toHaveBeenCalled()
			await finish('reported')
			expect(host.clickResult).not.toHaveBeenCalled()
			await finish('reported')
			expect(answers(host)).toEqual([
				{ ...command, status: 'succeeded', timestamp: expect.any(Number) },
			])
		})

		it('answers a route as failed only when its first step was refused', async () => {
			const first = fixture(true)
			first.live.submit(launchPath, false, undefined, command)
			await first.finish('refused')
			expect(answers(first.host)).toEqual([expect.objectContaining({ status: 'failed' })])
			// After the app opened, a refused click leaves the route half done: never said to be unrun.
			const later = fixture(true)
			later.live.submit(launchPath, false, undefined, command)
			await later.finish('activated', 'Work Chat')
			await later.finish('refused')
			expect(answers(later.host)).toEqual([{ ...command, ...unfinished }])
		})
	})
})

describe('a task asked for while words are going out', () => {
	function held() {
		const f = fixture()
		let out: () => void = () => {}
		const words = new Promise<void>((resolve) => {
			out = resolve
		})
		const textOut = vi.fn<() => Promise<void> | undefined>(() => words)
		Object.assign(f.host, { textOut })
		const command = (commandId: string) => ({ sessionId: 'live', commandId })
		const stale = (commandId: string) => ({
			...command(commandId),
			status: 'skipped',
			code: 'stale_context',
		})
		return { ...f, out, textOut, command, stale }
	}
	const settle = async () => {
		await Promise.resolve()
		await Promise.resolve()
	}

	it('is handed over once they are out', async () => {
		const { live, host, out, command } = held()
		expect(live.submit('First', false, undefined, command('a'))).toBe(true)
		await settle()
		expect(live.working).toBe(true)
		expect(host.run).not.toHaveBeenCalled()
		out()
		await settle()
		expect(host.run).toHaveBeenCalledExactlyOnceWith('First')
		expect(host.clickResult).not.toHaveBeenCalled()
	})

	it('gives its place to a correction, and is answered as never run', async () => {
		const { live, host, out, command, stale } = held()
		live.submit('First', false, undefined, command('a'))
		expect(live.submit('Second', true, undefined, command('b'))).toBe(true)
		out()
		await settle()
		expect(host.run).toHaveBeenCalledExactlyOnceWith('Second')
		expect(host.halt).not.toHaveBeenCalled()
		expect(host.clickResult).toHaveBeenCalledExactlyOnceWith(stale('a'))
	})

	it.each([
		['the person stops it', true],
		['the reply is taken back', false],
	])('is not handed over when %s', async (_, byPerson) => {
		const { live, host, out, command, stale } = held()
		live.submit('First', false, undefined, command('a'))
		live.interrupt(false, byPerson)
		out()
		await settle()
		expect(host.run).not.toHaveBeenCalled()
		expect(host.clickResult).toHaveBeenCalledExactlyOnceWith(
			byPerson ? { ...command('a'), ...theirs } : stale('a'),
		)
	})
})
