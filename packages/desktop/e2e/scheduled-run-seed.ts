/**
 * Writes one scheduled task that works in a conversation's own folder, with one finished run whose
 * session is the given one, into a Namzu home, by the CLI's own builders. Run from packages/cli with tsx:
 *   node --import tsx scheduled-run-seed.ts <home> <task-folder> <session-id> <os-home>
 * Used by scheduled-run-open.test.mjs; touches only the home it is given.
 */
import { buildJob, confirmJob } from '../../cli/src/schedule/build.js'
import { schedulePaths } from '../../cli/src/schedule/paths.js'
import { appendHistory } from '../../cli/src/schedule/store/history.js'
import { createJob } from '../../cli/src/schedule/store/jobs.js'
import { writeState } from '../../cli/src/schedule/store/state.js'

const [home, folder, sessionId, osHome] = process.argv.slice(2)
if (!home || !folder || !sessionId || !osHome)
	throw new Error('usage: <home> <task-folder> <session-id> <os-home>')
const paths = schedulePaths(home)
const now = new Date()
const confirmedAt = new Date(now.getTime() - 2 * 24 * 3_600_000)
const endedAt = new Date(now.getTime() - 3_600_000).toISOString()
const startedAt = new Date(now.getTime() - 3_600_000 - 90_000).toISOString()
const id = '01920000-0000-7000-8000-0000000000a1'
// Once a year, half a year from now: on no day of the year does the task itself become due.
const awayMonth = ((now.getUTCMonth() + 6) % 12) + 1

const built = buildJob(
	{
		folder,
		createdBy: { surface: 'cli' as const },
		name: 'morning-brief',
		prompt: 'Write the morning brief.',
		when: `0 9 1 ${awayMonth} *`,
		tz: 'UTC',
		model: 'deepseek/deepseek-chat',
		permissions: { preset: 'read-only' },
	},
	{ paths, config: {}, now: confirmedAt, osHome },
)
const job = createJob(paths, confirmJob({ ...built, id }, 'cli-tty', confirmedAt, { paths }))
writeState(paths, {
	v: 1,
	kind: 'schedule-state',
	jobId: job.id,
	counters: { runs: 1, failures: 0, failureStreak: 0 },
	lastRun: { runId: 'brief-run1', status: 'completed', endedAt, sessionId },
})
appendHistory(paths, job.id, {
	v: 1,
	kind: 'run',
	at: endedAt,
	runId: 'brief-run1',
	key: 'kbrief1',
	trigger: 'scheduled',
	startedAt,
	endedAt,
	status: 'completed',
	sessionId,
	summary: 'The morning brief is written.',
} as never)
