import { describe, expect, it } from 'vitest'
import type {
	ScheduleJobDetailAnswer,
	ScheduleJobSummaryAnswer,
} from '../shared/schedule-protocol.js'
import {
	SCHEDULE_TEMPLATES,
	backgroundSwitch,
	controlsFor,
	createProblem,
	cronFor,
	detailRows,
	extraChips,
	friendlySchedule,
	futureTime,
	historyRow,
	listView,
	metaLines,
	needsAttention,
	pastTime,
	railMark,
	runButtonLabel,
	runStatus,
	scheduleGroups,
	scheduleLine,
	slugName,
	statusChip,
	tidyPath,
} from './schedule-model.js'

const NOW = new Date('2026-11-30T10:00:00.000Z')
const job = (over: Partial<ScheduleJobSummaryAnswer> = {}): ScheduleJobSummaryAnswer => ({
	id: '01920000-0000-7000-8000-000000000001',
	name: 'brief',
	state: 'active',
	schedule: 'every weekday at 08:30',
	tz: 'UTC',
	folder: '/home/me/code/shop',
	...over,
})

describe('chips', () => {
	it('names every state the engine can send, and a failure pause apart from a pause by the person', () => {
		expect(statusChip(job()).label).toBe('Active')
		expect(statusChip(job({ state: 'paused', pausedBy: 'run' })).label).toBe(
			'Paused by its own run',
		)
		expect(statusChip(job({ state: 'paused', pausedBy: 'operator' })).label).toBe('Paused by you')
		expect(statusChip(job({ state: 'paused', pausedBy: 'auto-failure-streak' }))).toMatchObject({
			label: 'Paused after failures',
			tone: 'warn',
		})
		expect(statusChip(job({ state: 'held' }))).toMatchObject({ label: 'Held', tone: 'bad' })
		expect(statusChip(job({ state: 'pending-confirmation' })).label).toBe(
			'Waiting for confirmation',
		)
		expect(statusChip(job({ state: 'completed' })).label).toBe('Completed')
		expect(statusChip(job({ state: 'expired' })).label).toBe('Expired')
	})

	it('says a task paused because its conversation was archived or deleted', () => {
		expect(statusChip(job({ state: 'paused', pausedBy: 'conversation-archived' }))).toMatchObject({
			label: 'Paused: conversation gone',
			tone: 'warn',
		})
	})
	it('adds the Namzu chips: a run waiting for you, a script, a gate', () => {
		const labels = (j: ScheduleJobSummaryAnswer) => extraChips(j).map((c) => c.label)
		expect(labels(job())).toEqual([])
		expect(labels(job({ activeRun: { status: 'awaiting-approval', handoff: 'sign in' } }))).toEqual(
			['Waiting for you'],
		)
		expect(labels(job({ kind: 'script', gated: true }))).toEqual(['Script · 0 tokens', 'Gate'])
		expect(labels(job({ kind: 'script+agent' }))).toEqual(['Script + agent'])
	})

	it('words every run status and keeps an unknown one readable', () => {
		expect(runStatus('awaiting-approval').label).toBe('Needs you')
		expect(runStatus('timed-out').tone).toBe('bad')
		expect(runStatus('skipped').label).toBe('Skipped')
		expect(runStatus('some-new-status').label).toBe('some new status')
	})
})

describe('the sidebar mark', () => {
	it('shows for a run waiting for the person, a held task and a task that paused itself, and not otherwise', () => {
		expect(needsAttention(job())).toBe(false)
		expect(needsAttention(job({ activeRun: { status: 'awaiting-approval' } }))).toBe(true)
		expect(needsAttention(job({ activeRun: { status: 'running' } }))).toBe(false)
		expect(needsAttention(job({ state: 'held' }))).toBe(true)
		expect(needsAttention(job({ state: 'paused', pausedBy: 'auto-failure-streak' }))).toBe(true)
		expect(needsAttention(job({ state: 'paused', pausedBy: 'operator' }))).toBe(false)
		// A rerun of a finished task that waits still asks (.changeset/leftovers-waiting-work.md).
		expect(
			needsAttention(job({ state: 'completed', activeRun: { status: 'awaiting-approval' } })),
		).toBe(true)
		expect(needsAttention(job({ state: 'completed' }))).toBe(false)
	})

	// .changeset/leftovers-waiting-work.md
	it('stops asking once the run was answered, and says it carries on', () => {
		const answered = job({ activeRun: { status: 'awaiting-approval', answered: true } })
		expect(needsAttention(answered)).toBe(false)
		expect(metaLines(answered, NOW).map((line) => line.text)).toContain(
			'Answered. The run carries on once its folder is free.',
		)
	})

	// .changeset/desktop-scheduled-says-what-is-true.md
	it('shows for a failed last run until another is going', () => {
		const lastRun = { runId: 'r', status: 'failed', endedAt: NOW.toISOString() }
		expect(needsAttention(job({ lastRun }))).toBe(true)
		expect(needsAttention(job({ lastRun, activeRun: { status: 'running' } }))).toBe(false)
		expect(needsAttention(job({ lastRun: { ...lastRun, status: 'completed' } }))).toBe(false)
	})

	it('is off without a list', () => {
		expect(railMark(undefined)).toBe(false)
		expect(railMark([])).toBe(false)
		expect(railMark([job(), job({ state: 'held' })])).toBe(true)
	})
})

describe('time words', () => {
	it('says the next run in minutes, today, a weekday or a date', () => {
		const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString()
		expect(futureTime(at(20_000), NOW)).toBe('now')
		expect(futureTime(at(12 * 60_000), NOW)).toBe('in 12 min')
		expect(futureTime(at(2 * 3_600_000), NOW)).toMatch(/^today /)
		expect(futureTime(at(3 * 86_400_000), NOW)).not.toMatch(/^today|^in /)
		expect(futureTime('not a date', NOW)).toBe('')
	})

	it('says how long ago something happened', () => {
		const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()
		expect(pastTime(ago(5_000), NOW)).toBe('just now')
		expect(pastTime(ago(18 * 60_000), NOW)).toBe('18 min ago')
		expect(pastTime(ago(2 * 3_600_000), NOW)).toBe('2h ago')
		expect(pastTime(ago(30 * 3_600_000), NOW)).toBe('yesterday')
		expect(pastTime(ago(3 * 86_400_000), NOW)).toBe('3 days ago')
	})
})

describe('lines', () => {
	it('words a schedule short enough for a card', () => {
		expect(friendlySchedule('at 08:30 on Monday through Friday (Europe/Istanbul)')).toBe(
			'Weekdays at 08:30 (Europe/Istanbul)',
		)
		expect(
			friendlySchedule(
				'at 09:00 on day 1 of the month in January, April, July, October (Europe/Istanbul)',
			),
		).toBe('Day 1 of Jan, Apr, Jul, Oct at 09:00 (Europe/Istanbul)')
		expect(friendlySchedule('at 02:00 every day (Europe/Istanbul)')).toBe(
			'Every day at 02:00 (Europe/Istanbul)',
		)
		expect(friendlySchedule('every 30 minutes')).toBe('Every 30 minutes')
	})

	it('starts the schedule line with a capital and shortens the home folder', () => {
		expect(scheduleLine(job())).toBe('Every weekday at 08:30 · ~/code/shop')
		expect(scheduleLine(job({ folder: undefined, workspace: 'none' }))).toBe(
			'Every weekday at 08:30 · no folder',
		)
		expect(tidyPath('/Users/me/work')).toBe('~/work')
		expect(tidyPath('C:\\Users\\me\\work')).toBe('~/work')
		expect(tidyPath('/srv/app')).toBe('/srv/app')
	})

	it('puts the next and last run under a card, and a held task says what to do', () => {
		const lines = metaLines(
			job({
				nextFireAt: new Date(NOW.getTime() + 12 * 60_000).toISOString(),
				lastRun: {
					runId: 'r',
					status: 'completed',
					endedAt: new Date(NOW.getTime() - 2 * 3_600_000).toISOString(),
				},
			}),
			NOW,
		).map((l) => l.text)
		expect(lines).toEqual(['Next run in 12 min', 'Last run completed 2h ago'])
		expect(metaLines(job({ state: 'held' }), NOW)).toEqual([
			{
				icon: 'alert',
				// .changeset/desktop-scheduled-says-what-is-true.md
				text: 'Changed outside Namzu. Confirm it again.',
				tone: 'bad',
			},
		])
		expect(
			metaLines(
				job({
					lastRun: {
						runId: 'r',
						status: 'skipped',
						endedAt: NOW.toISOString(),
						reason: 'gate was silent',
					},
				}),
				NOW,
			)[0]?.text,
		).toBe('Last run skipped just now, gate was silent')
	})

	it('the background switch follows the service and says nothing while it works', () => {
		expect(backgroundSwitch({ v: 1, status: 'running', installed: true }, false)).toEqual({
			on: true,
			canRepair: false,
		})
		expect(
			backgroundSwitch({ v: 1, status: 'running', installed: true, waiting: true }, true),
		).toEqual({ on: true, canRepair: false })
		expect(backgroundSwitch({ v: 1, status: 'not-installed', installed: false }, true)).toEqual({
			on: false,
			canRepair: false,
		})
	})

	it('shows the saved wish when the engine cannot say', () => {
		expect(backgroundSwitch(undefined, false).on).toBe(false)
		expect(backgroundSwitch(null, undefined).on).toBe(true)
	})

	it('names a service that could not start, with one way to repair it', () => {
		const bad = backgroundSwitch(
			{
				v: 1,
				status: 'installed',
				installed: true,
				reason: 'Windows refused to start it (access denied)',
			},
			true,
		)
		expect(bad).toEqual({
			on: true,
			problem:
				'Running in the background could not start: Windows refused to start it (access denied). Tasks still run while Namzu is open.',
			canRepair: true,
		})
	})
})

describe('the manual form', () => {
	it('writes a task name the engine accepts', () => {
		expect(slugName('Morning briefing')).toBe('morning-briefing')
		expect(slugName('  Günlük  özet! ')).toBe('gunluk-ozet')
		expect(slugName('---')).toBe('')
		expect(slugName('a'.repeat(80)).length).toBe(64)
	})

	it('turns frequency, time and day into the schedule the engine reads', () => {
		const base = { time: '08:30', weekday: 5, custom: '' }
		expect(cronFor({ ...base, frequency: 'hourly' })).toBe('0 * * * *')
		expect(cronFor({ ...base, frequency: 'once', date: '2026-12-24' })).toBe('at 2026-12-24 08:30')
		expect(cronFor({ ...base, frequency: 'once' })).toBeUndefined()
		expect(cronFor({ ...base, frequency: 'once', date: 'tomorrow' })).toBeUndefined()
		expect(cronFor({ ...base, frequency: 'daily' })).toBe('30 8 * * *')
		expect(cronFor({ ...base, frequency: 'weekdays' })).toBe('30 8 * * 1-5')
		expect(cronFor({ ...base, frequency: 'weekly' })).toBe('30 8 * * 5')
		expect(cronFor({ ...base, frequency: 'monthly' })).toBe('30 8 1 * *')
		expect(cronFor({ ...base, time: '', frequency: 'daily' })).toBeUndefined()
		expect(cronFor({ ...base, custom: ' 0 9 * * 1 ', frequency: 'custom' })).toBe('0 9 * * 1')
		expect(cronFor({ ...base, frequency: 'custom' })).toBeUndefined()
	})

	it('says what is missing, one thing at a time', () => {
		const full = { name: 'Brief', prompt: 'Do it', folder: '/work', when: '0 8 * * *' }
		expect(createProblem(full)).toBeUndefined()
		expect(createProblem({ ...full, name: '!!' })).toBe('Give the task a name.')
		expect(createProblem({ ...full, prompt: ' ' })).toBe('Write what the task should do.')
		expect(createProblem({ ...full, when: undefined })).toBe('Choose when it runs.')
		expect(createProblem({ ...full, folder: '' })).toBe('Choose a folder for the task to work in.')
	})
})

describe('controls', () => {
	it('lets an active task be paused and run, and a paused one be resumed', () => {
		const active = controlsFor(job())
		expect(active.toggle).toMatchObject({ on: true, disabled: false, action: 'pause' })
		expect(active.runNow).toMatchObject({ shown: true, disabled: false })
		const paused = controlsFor(job({ state: 'paused', pausedBy: 'operator' }))
		expect(paused.toggle).toMatchObject({ on: false, disabled: false, action: 'resume' })
		expect(paused.runNow.disabled).toBe(true)
		expect(paused.runNow.why).toBe('Turn the task on to run it.')
	})

	it('cannot switch on or run a task nobody confirmed or that changed since', () => {
		for (const state of ['held', 'pending-confirmation'] as const) {
			const c = controlsFor(job({ state }))
			expect(c.toggle.disabled).toBe(true)
			expect(c.toggle.action).toBeUndefined()
			expect(c.toggle.why).toContain('Confirm this task first')
			expect(c.runNow).toMatchObject({ shown: true, disabled: true })
			expect(c.runNow.why).toContain('Confirm this task first')
			expect(`${c.toggle.why}${c.runNow.why}`).not.toContain('namzu ')
		}
	})

	it('does not offer a second run beside one that is going or waiting', () => {
		const c = controlsFor(job({ activeRun: { status: 'awaiting-approval' } }))
		expect(c.runNow.disabled).toBe(true)
		expect(c.runNow.why).toContain('already')
	})
})

describe('the list', () => {
	const soon = job({ id: 'a', name: 'zeta', nextFireAt: '2026-12-01T08:00:00.000Z' })
	const later = job({ id: 'b', name: 'alpha', nextFireAt: '2026-12-03T08:00:00.000Z' })
	const never = job({ id: 'c', name: 'beta', state: 'paused', pausedBy: 'operator' })
	const done = job({ id: 'd', name: 'gamma', state: 'completed' })
	const all = [later, never, done, soon]
	const options = {
		query: '',
		filter: 'all' as const,
		sort: 'next-run' as const,
		showCompleted: false,
	}

	it('orders by next run with tasks that have none last, or by name', () => {
		expect(listView(all, options).rows.map((j) => j.name)).toEqual(['zeta', 'alpha', 'beta'])
		expect(listView(all, { ...options, sort: 'name' }).rows.map((j) => j.name)).toEqual([
			'alpha',
			'beta',
			'zeta',
		])
	})

	it('hides finished tasks and counts them until asked', () => {
		expect(listView(all, options).hidden).toBe(1)
		const shown = listView(all, { ...options, showCompleted: true })
		expect(shown.hidden).toBe(0)
		expect(shown.rows.map((j) => j.name)).toContain('gamma')
	})

	it.each(['iş', 'RAPORLARI', 'raporlari'])('finds a Turkish folder with %s', (query) => {
		const task = job({ folder: '/home/me/İş Raporları' })
		expect(listView([...all, task], { ...options, query }).rows).toEqual([task])
	})

	it('finds a Turkish task name without accents', () => {
		const task = job({ name: 'Günlük Özet', folder: undefined })
		expect(listView([...all, task], { ...options, query: '  gunluk ozet  ' }).rows).toEqual([task])
	})

	it('searches name and folder, and filters by state', () => {
		expect(listView(all, { ...options, query: 'ALP' }).rows.map((j) => j.name)).toEqual(['alpha'])
		expect(listView(all, { ...options, query: 'shop' }).rows).toHaveLength(3)
		expect(listView(all, { ...options, filter: 'paused' }).rows.map((j) => j.name)).toEqual([
			'beta',
		])
		expect(listView(all, { ...options, filter: 'active' }).rows).toHaveLength(2)
	})
})

describe('the groups of the list', () => {
	const rows = [
		job({ name: 'done', state: 'completed' }),
		job({ name: 'held', state: 'held' }),
		job({ name: 'waits', state: 'pending-confirmation' }),
		job({ name: 'run', state: 'active' }),
		job({ name: 'stopped', state: 'paused', pausedBy: 'operator' }),
		job({ name: 'over', state: 'expired' }),
	]
	const options = {
		query: '',
		filter: 'all' as const,
		sort: 'next-run' as const,
		showCompleted: true,
	}

	it('stands each task under Active, Paused or Completed, in that order and the order given', () => {
		expect(
			scheduleGroups(rows).map((group) => [group.label, group.rows.map((row) => row.name)]),
		).toEqual([
			['Active', ['run']],
			['Paused', ['held', 'waits', 'stopped']],
			['Completed', ['done', 'over']],
		])
	})

	it('leaves an empty group out', () => {
		expect(scheduleGroups([])).toEqual([])
		expect(scheduleGroups([job({ state: 'active' })]).map((group) => group.id)).toEqual(['active'])
	})

	it('lists under the Paused filter the same tasks as the Paused group', () => {
		const paused = scheduleGroups(rows).find((group) => group.id === 'paused')?.rows ?? []
		const filtered = listView(rows, { ...options, filter: 'paused' }).rows
		expect(filtered.map((row) => row.name).sort()).toEqual(paused.map((row) => row.name).sort())
	})
})

describe('templates', () => {
	it('are six, with plain text of our own and a schedule each, and none shows a command', () => {
		expect(SCHEDULE_TEMPLATES.map((t) => t.title)).toEqual([
			'Daily briefing',
			'Inbox triage',
			'Meeting prep',
			'Weekly review',
			'Content ideas',
			'Monitor a topic',
		])
		for (const t of SCHEDULE_TEMPLATES) {
			expect(t.cron).toMatch(/^\S+( \S+){4}$/)
			expect(`${t.title}${t.description}${t.when}`).not.toContain('namzu ')
		}
	})
})

describe('the detail', () => {
	const detail: ScheduleJobDetailAnswer = {
		...job({ gated: true, nextFireAt: '2026-12-01T05:30:00.000Z' }),
		createdAt: '2026-11-01T00:00:00.000Z',
		updatedAt: '2026-11-01T00:00:00.000Z',
		createdBy: 'cli',
		prompt: 'Summarise',
		gate: { command: 'gh pr list', shell: 'sh', timeoutMs: 5000 },
		permissions: {
			preset: 'edit-in-folder',
			unmatched: 'park',
			execution: 'sandbox',
			rules: 14,
			directories: 1,
			browserSites: ['a.example', 'b.example'],
		},
		budget: { maxIterations: 20, tokenBudget: 200_000, timeoutMs: 15 * 60_000 },
		model: { provider: 'deepseek', model: 'chat' },
		notify: { finished: true, failed: true, awaitingApproval: false },
		pauseAfterFailures: 3,
		confirmedAt: '2026-11-01T09:00:00.000Z',
		counters: { runs: 1, failures: 0, failureStreak: 0 },
	}
	it('lists the facts in order and says what each means', () => {
		const rows = detailRows(detail, NOW)
		expect(rows.map((r) => r.label)).toEqual([
			'When',
			'Folder',
			'Permissions',
			'Gate',
			'Budget',
			'If it keeps failing',
			'Tell me when',
			'Model',
			'Made',
		])
		const text = (label: string) =>
			rows
				.find((r) => r.label === label)
				?.lines.map((l) => l.text)
				.join(' | ')
		expect(text('Permissions')).toContain('14 rules · a call no rule covers waits for you')
		expect(text('Permissions')).toContain('browser: 2 sites')
		expect(text('Folder')).toContain('in the sandbox')
		expect(text('Gate')).toContain('5 s limit')
		expect(text('Budget')).toBe('20 steps · 200k tokens · 15 min')
		expect(text('If it keeps failing')).toBe('Paused after 3 failures in a row')
		expect(text('Tell me when')).toBe('It finishes, it fails')
		expect(text('Made')).toContain('confirmed that day')
	})

	it('shows a task that was never confirmed as such, and a script instead of a gate', () => {
		const rows = detailRows(
			{
				...detail,
				gate: undefined,
				confirmedAt: undefined,
				script: { shell: 'sh', timeoutMs: 20_000, body: 'df -h\nwc -l' },
			},
			NOW,
		)
		expect(rows.find((r) => r.label === 'Made')?.lines[0]?.text).toContain('not confirmed yet')
		expect(rows.find((r) => r.label === 'Script')?.lines[0]?.text).toBe('df -h')
		expect(rows.some((r) => r.label === 'Gate')).toBe(false)
	})

	it('words history lines for runs, skips, misses and changes', () => {
		const run = historyRow(
			{
				kind: 'run',
				at: NOW.toISOString(),
				runId: 'r1',
				status: 'completed',
				trigger: 'scheduled',
				startedAt: NOW.toISOString(),
				summary: 'Digest posted',
			},
			NOW,
		)
		expect(run).toMatchObject({ key: 'run:r1', text: 'Digest posted' })
		expect(run.chip.label).toBe('Completed')
		expect(
			historyRow({ kind: 'skip', at: NOW.toISOString(), count: 1, reason: 'gate silent' }, NOW).chip
				.label,
		).toBe('Skipped')
		expect(
			historyRow({ kind: 'missed', at: NOW.toISOString(), count: 2, reason: 'asleep' }, NOW).chip
				.tone,
		).toBe('warn')
		expect(
			historyRow({ kind: 'job', at: NOW.toISOString(), action: 'delivery-waived', by: 'cli' }, NOW)
				.text,
		).toBe('Delivery waived by you in the terminal')
	})
})

describe('a run the scheduler lost', () => {
	const lost = (reason: string) => ({
		runId: 'r2',
		status: 'failed',
		endedAt: '2026-12-08T06:36:01.962Z',
		reason,
	})
	const reasons = [
		'Namzu was closed, restarted or updated before this run got going, so it never started. Run it again when you are ready.',
		'Namzu was closed, restarted or updated while this run was working, so it stopped part way. Run it again to finish it.',
		'This run ended without saying how it went. Namzu may have been closed, restarted or updated. Run it again.',
		'This run never got going: its process started but did nothing, so Namzu stopped it. Run it again.',
	]
	it('offers the run again with its plain reason for every lost-run outcome', () => {
		for (const reason of reasons) {
			const j = job({ lastRun: lost(reason) })
			expect(runButtonLabel(j)).toBe('Run again')
			expect(metaLines(j, NOW).some((l) => l.text.endsWith(`, ${reason}`))).toBe(true)
		}
	})
	it('keeps Run now for an ordinary failure and while a run is going', () => {
		expect(runButtonLabel(job({ lastRun: lost('exit code 2') }))).toBe('Run now')
		expect(
			runButtonLabel(job({ lastRun: { ...lost(reasons[0] as string), status: 'failed' } })),
		).toBe('Run again')
		expect(
			runButtonLabel(
				job({ lastRun: lost(reasons[3] as string), activeRun: { status: 'running' } }),
			),
		).toBe('Run now')
	})
})

describe('a run that was cut off', () => {
	const cut = { runId: 'r1', status: 'interrupted', endedAt: '2026-12-08T06:36:01.962Z' }
	it('offers the run again, in the words of the button and its name', () => {
		expect(runButtonLabel(job({ lastRun: cut }))).toBe('Run again')
		expect(runButtonLabel(job({ lastRun: { ...cut, status: 'completed' } }))).toBe('Run now')
		expect(runButtonLabel(job())).toBe('Run now')
		expect(controlsFor(job({ lastRun: cut })).runNow.disabled).toBe(false)
	})
	it('shows the reason it was cut off on the history line', () => {
		const reason = 'Namzu was closed, restarted or updated before this run got going.'
		const row = historyRow(
			{
				kind: 'run',
				runId: 'r1',
				trigger: 'scheduled',
				status: 'interrupted',
				startedAt: '2026-12-08T06:00:00.000Z',
				reason,
			} as never,
			NOW,
		)
		expect(row.chip.label).toBe('Interrupted')
		expect(row.text).toBe(reason)
	})
})
