/**
 * Writes three scheduled jobs into a Namzu home by the CLI's own builders: two work in the first
 * folder, one in a folder that is not a project. Run from packages/cli with tsx:
 *   node --import tsx project-schedules-seed.ts <home> <project-folder> <other-folder>
 * Used by project-schedules.test.mjs; touches only the home it is given.
 */
import { dirname } from 'node:path'
import { buildJob, confirmJob } from '../../cli/src/schedule/build.js'
import { schedulePaths } from '../../cli/src/schedule/paths.js'
import { createJob } from '../../cli/src/schedule/store/jobs.js'
import type { ScheduleJob } from '../../cli/src/schedule/types.js'

const [home, project, other] = process.argv.slice(2)
if (!home || !project || !other) throw new Error('usage: <home> <project> <other-folder>')
const paths = schedulePaths(home)
const confirmedAt = new Date(Date.now() - 30 * 24 * 3_600_000)

function make(name: string, folder: string, when: string, id: string): ScheduleJob {
	const built = buildJob(
		{
			folder,
			createdBy: { surface: 'cli' as const },
			name,
			prompt: `Do the ${name} work and write what you found to a notes file.`,
			when,
			tz: 'Europe/Istanbul',
			permissions: { preset: 'read-only' },
			model: 'deepseek/deepseek-chat',
		},
		{ paths, config: {}, now: confirmedAt, osHome: dirname(project) },
	)
	return createJob(paths, confirmJob({ ...built, id }, 'cli-tty', confirmedAt, { paths }))
}

make('morning-pr-digest', project, '30 8 * * 1-5', '01920000-0000-7000-8000-000000000011')
make('weekly-release-notes', project, '0 16 * * 5', '01920000-0000-7000-8000-000000000012')
make('elsewhere-disk-watch', other, '0 2 * * *', '01920000-0000-7000-8000-000000000013')
