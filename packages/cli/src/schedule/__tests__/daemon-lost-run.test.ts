import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NOOP_LOGGER, generateScheduleRunId } from '@namzu/sdk'
import { afterEach, expect, it } from 'vitest'
import {
	RUN_ENDED_SILENT,
	RUN_NEVER_STARTED,
	RUN_STOPPED_BEFORE_START,
	RUN_STOPPED_WORKING,
	ScheduleDaemon,
	spawnFireProcess,
} from '../daemon/daemon.js'
import { readHistory } from '../store/history.js'
import { readState, writeState } from '../store/state.js'
import { type Sandbox, confirmedJob, sandbox } from './fixtures.js'

let box: Sandbox | undefined
it('every lost-run reason tells the person to run it again (Desktop offers "Run again" on that)', () => {
	for (const reason of [
		RUN_STOPPED_BEFORE_START,
		RUN_STOPPED_WORKING,
		RUN_ENDED_SILENT,
		RUN_NEVER_STARTED,
	])
		expect(reason).toMatch(/\bRun it again\b/)
})

afterEach(() => {
	box?.cleanup()
	box = undefined
})

function daemon(
	sb: Sandbox,
	options: Partial<ConstructorParameters<typeof ScheduleDaemon>[0]> = {},
): ScheduleDaemon {
	return new ScheduleDaemon({
		paths: sb.paths,
		log: NOOP_LOGGER,
		version: 'test',
		epoch: crypto.randomUUID(),
		maxConcurrentRuns: 1,
		notifications: false,
		spawnFire: () => ({ exited: new Promise<number | null>(() => {}), terminate: () => {} }),
		notify: async () => {},
		fingerprint: () => 'same',
		watchJobs: false,
		...options,
	})
}

it('tells a person why a run that lost its process never started, in plain words', async () => {
	const sb = sandbox()
	box = sb
	const job = confirmedJob(sb)
	const startedAt = '2026-12-08T06:00:00.000Z'
	writeState(sb.paths, {
		...readState(sb.paths, job.id),
		activeRun: {
			runId: generateScheduleRunId(),
			key: 'scheduled-lost',
			trigger: 'scheduled',
			startedAt,
			daemonEpoch: 'old-daemon',
			status: 'running',
		},
	})
	const clock = Date.parse(startedAt) + 36 * 60_000
	const state = await daemon(sb, { now: () => clock }).reconcileJob(job.id)
	expect(state?.lastRun?.status).toBe('interrupted')
	const record = readHistory(sb.paths, job.id).find(
		(entry) => entry.kind === 'run' && entry.status === 'interrupted',
	)
	expect(record && 'reason' in record ? record.reason : undefined).toBe(RUN_STOPPED_BEFORE_START)
	expect(RUN_STOPPED_BEFORE_START).not.toMatch(/process ended/)
	expect(RUN_STOPPED_BEFORE_START).toMatch(/closed, restarted or updated/)
	expect(RUN_STOPPED_BEFORE_START).toMatch(/Run it again/)
})

it('stops a child that is alive but never wrote a result, instead of waiting for it all morning', async () => {
	const sb = sandbox()
	box = sb
	let clock = Date.parse('2026-09-23T03:00:01Z')
	const job = confirmedJob(sb, {}, new Date(clock - 60_000))
	let terminated = 0
	const d = daemon(sb, {
		now: () => clock,
		monotonic: () => clock,
		spawnFire: () => ({
			exited: new Promise<number | null>(() => {}),
			terminate: () => {
				terminated++
			},
		}),
	})
	await d.claimOwnership()
	try {
		await d.tick()
		expect(readState(sb.paths, job.id).activeRun?.status).toBe('running')
		// Inside the grace a slow start is still a start.
		clock += 60_000
		await d.tick()
		expect(readState(sb.paths, job.id).activeRun).toBeDefined()
		expect(terminated).toBe(0)
		clock += 120_000
		await d.tick()
		await d.settled()
		const state = readState(sb.paths, job.id)
		expect(terminated).toBe(1)
		expect(state.activeRun).toBeUndefined()
		expect(state.lastRun?.status).toBe('failed')
		const record = readHistory(sb.paths, job.id).find(
			(entry) => entry.kind === 'run' && entry.status === 'failed',
		)
		expect(record && 'reason' in record ? record.reason : undefined).toBe(RUN_NEVER_STARTED)
	} finally {
		await d.releaseOwnership()
	}
})

async function childSees(env: NodeJS.ProcessEnv, electron?: boolean): Promise<string> {
	const sb = sandbox()
	box = sb
	const job = confirmedJob(sb)
	const dir = mkdtempSync(join(tmpdir(), 'fire-env-'))
	const bin = join(dir, 'bin.js')
	writeFileSync(bin, 'console.log(`RUN_AS_NODE=${process.env.ELECTRON_RUN_AS_NODE ?? "unset"}`)\n')
	const runId = generateScheduleRunId()
	const spawned = spawnFireProcess({
		node: process.execPath,
		bin,
		paths: sb.paths,
		env: { ...env, PATH: process.env.PATH },
		...(electron === undefined ? {} : { electron }),
	})({
		job,
		runId,
		key: 'k',
		trigger: 'manual',
		epoch: 'e',
	})
	await spawned.exited
	return readFileSync(sb.paths.runLog(job.id, runId), 'utf8').trim()
}

it('starts a run as a plain node when the scheduler itself runs as one inside the app', async () => {
	expect(await childSees({ ELECTRON_RUN_AS_NODE: '1' })).toBe('RUN_AS_NODE=1')
	expect(await childSees({})).toBe('RUN_AS_NODE=unset')
	expect(await childSees({ ELECTRON_RUN_AS_NODE: '1' }, false)).toBe('RUN_AS_NODE=unset')
})
