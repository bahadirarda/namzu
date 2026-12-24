import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Sandbox, confirmedJob, sandbox } from '../../schedule/__tests__/fixtures.js'
import { readHistory } from '../../schedule/store/history.js'
import { readJob } from '../../schedule/store/jobs.js'
import { writeState } from '../../schedule/store/state.js'
import { createDesktopScheduleActions } from '../desktop-host-schedule-actions.js'

const endpoint = vi.hoisted(() => ({
	record: undefined as unknown,
	answer: undefined as undefined | { ok: boolean; message?: string },
	calls: [] as unknown[][],
}))
vi.mock('../../schedule/daemon/endpoint.js', async (original) => ({
	...(await original<typeof import('../../schedule/daemon/endpoint.js')>()),
	readEndpoint: () => endpoint.record,
	callEndpoint: async (...args: unknown[]) => {
		endpoint.calls.push(args)
		return endpoint.answer
	},
}))

let sb: Sandbox
let pal = false
const NOW = new Date('2026-11-30T10:00:00.000Z')

beforeEach(() => {
	sb = sandbox()
	pal = false
	endpoint.record = undefined
	endpoint.answer = undefined
	endpoint.calls = []
	vi.stubEnv('NAMZU_HOME', sb.home)
})
afterEach(() => {
	vi.unstubAllEnvs()
	sb.cleanup()
})

const methods = () => createDesktopScheduleActions({ pal: () => pal }).methods
type Answer = { v: 1; ok: boolean; message: string; state?: string }
const call = async (name: keyof ReturnType<typeof methods>, params: unknown) =>
	(await methods()[name](params as Record<string, unknown>)) as Answer

/** The file edited by hand: the confirmation no longer holds, the job is held. */
function hold(id: string): void {
	const file = sb.paths.job(id)
	const raw = JSON.parse(readFileSync(file, 'utf8'))
	writeFileSync(file, JSON.stringify({ ...raw, prompt: 'something else' }))
}

describe('pause and resume', () => {
	it('pauses an active job and resumes it, recording each in its history', async () => {
		const job = confirmedJob(sb, {}, NOW)
		const paused = await call('namzu/schedule/pause', { id: job.id })
		expect(paused).toMatchObject({ v: 1, ok: true, state: 'paused' })
		expect(readJob(sb.paths, job.id)).toMatchObject({ state: 'paused', pausedBy: 'operator' })
		const resumed = await call('namzu/schedule/resume', { id: job.id })
		expect(resumed).toMatchObject({ ok: true, state: 'active' })
		expect(
			readHistory(sb.paths, job.id).map((r) => (r.kind === 'job' ? r.action : r.kind)),
		).toEqual(['paused', 'resumed'])
	})

	it('cannot resume a job whose confirmation no longer holds, and says to confirm it on the page first', async () => {
		const job = confirmedJob(sb, {}, NOW)
		await call('namzu/schedule/pause', { id: job.id })
		hold(job.id)
		const answer = await call('namzu/schedule/resume', { id: job.id })
		expect(answer.ok).toBe(false)
		expect(answer.message).toContain('Scheduled tasks page')
		expect(answer.message).not.toContain('namzu ')
		expect(readJob(sb.paths, job.id)?.state).toBe('paused')
	})

	it('does not resume a job that is not paused', async () => {
		const job = confirmedJob(sb, {}, NOW)
		const answer = await call('namzu/schedule/resume', { id: job.id })
		expect(answer).toMatchObject({ ok: false })
		expect(answer.message).toContain('not paused')
	})
})

describe('run now', () => {
	it('asks a running scheduler to queue the job and starts nothing itself', async () => {
		const job = confirmedJob(sb, {}, NOW)
		endpoint.record = { port: 1 }
		endpoint.answer = { ok: true }
		const answer = await call('namzu/schedule/run', { id: job.id })
		expect(answer.ok).toBe(true)
		// The request carries the task as it was when asked, and a name to find the run by.
		expect(endpoint.calls.map((c) => [c[1], c[2]])).toEqual([
			['run-now', { jobId: job.id, revision: job.revision, runId: expect.any(String) }],
		])
	})

	it('with no scheduler answering, says so and runs nothing here', async () => {
		const job = confirmedJob(sb, {}, NOW)
		const answer = await call('namzu/schedule/run', { id: job.id })
		expect(answer.ok).toBe(false)
		expect(answer.message).toContain('Nothing is running scheduled tasks right now')
		expect(answer.message).not.toContain('namzu ')
		expect(readHistory(sb.paths, job.id)).toEqual([])
	})

	it('cannot run a job that changed since it was confirmed, or one that is paused', async () => {
		const job = confirmedJob(sb, {}, NOW)
		endpoint.record = { port: 1 }
		endpoint.answer = { ok: true }
		hold(job.id)
		const held = await call('namzu/schedule/run', { id: job.id })
		expect(held.ok).toBe(false)
		expect(held.message).toContain('Scheduled tasks page')
		expect(held.message).not.toContain('namzu ')
		expect(endpoint.calls).toEqual([])
	})

	it('does not queue a second run beside one that waits for an answer', async () => {
		const job = confirmedJob(sb, {}, NOW)
		endpoint.record = { port: 1 }
		endpoint.answer = { ok: true }
		writeState(sb.paths, {
			v: 1,
			kind: 'schedule-state',
			jobId: job.id,
			counters: { runs: 1, failures: 0, failureStreak: 0 },
			activeRun: {
				runId: 'r1',
				key: 'k1',
				trigger: 'scheduled',
				startedAt: NOW.toISOString(),
				daemonEpoch: 'e',
				status: 'awaiting-approval',
			},
		} as never)
		const answer = await call('namzu/schedule/run', { id: job.id })
		expect(answer.ok).toBe(false)
		expect(answer.message).toContain('waiting for approval')
		expect(endpoint.calls).toEqual([])
	})

	it("passes the scheduler's refusal on as the line", async () => {
		const job = confirmedJob(sb, {}, NOW)
		endpoint.record = { port: 1 }
		endpoint.answer = { ok: false, message: 'too many runs at once' }
		expect(await call('namzu/schedule/run', { id: job.id })).toMatchObject({
			ok: false,
			message: 'too many runs at once',
		})
	})
})

describe('delete', () => {
	it('removes the definition and records it, keeping the history', async () => {
		const job = confirmedJob(sb, {}, NOW)
		const answer = await call('namzu/schedule/delete', { id: job.id })
		expect(answer).toMatchObject({ ok: true })
		expect(existsSync(sb.paths.job(job.id))).toBe(false)
		expect(readHistory(sb.paths, job.id).at(-1)).toMatchObject({ kind: 'job', action: 'removed' })
	})

	it('leaves a job with a run in progress until it has finished', async () => {
		const job = confirmedJob(sb, {}, NOW)
		writeState(sb.paths, {
			v: 1,
			kind: 'schedule-state',
			jobId: job.id,
			counters: { runs: 1, failures: 0, failureStreak: 0 },
			activeRun: {
				runId: 'r1',
				key: 'k1',
				trigger: 'scheduled',
				startedAt: NOW.toISOString(),
				daemonEpoch: 'e',
				status: 'running',
			},
		} as never)
		const answer = await call('namzu/schedule/delete', { id: job.id })
		expect(answer.ok).toBe(false)
		expect(answer.message).not.toContain('namzu ')
		expect(answer.message).toContain('Delete it when the run has finished')
		expect(existsSync(sb.paths.job(job.id))).toBe(true)
	})
})

describe('the request', () => {
	const names = [
		'namzu/schedule/pause',
		'namzu/schedule/resume',
		'namzu/schedule/run',
		'namzu/schedule/delete',
	] as const

	it('takes exactly an id: any other key, a missing id or a non-UUID id is refused before a file is read', async () => {
		const job = confirmedJob(sb, {}, NOW)
		for (const name of names) {
			for (const bad of [
				undefined,
				null,
				[],
				'x',
				{},
				{ id: job.name },
				{ id: '../etc/passwd' },
				{ id: `${job.id}/..` },
				{ id: job.id.toUpperCase() },
				{ id: job.id, force: true },
				{ id: job.id, yes: true },
				{ jobId: job.id },
			]) {
				await expect(call(name, bad)).rejects.toThrow(/Invalid/)
			}
		}
		expect(readJob(sb.paths, job.id)?.state).toBe('active')
	})

	it('refuses an id that names no job', async () => {
		for (const name of names)
			await expect(call(name, { id: '01920000-0000-7000-8000-0000000000ff' })).rejects.toThrow(
				'No such job.',
			)
	})

	it('is refused for a Pal and changes nothing', async () => {
		const job = confirmedJob(sb, {}, NOW)
		pal = true
		for (const name of names)
			await expect(call(name, { id: job.id })).rejects.toThrow('Pals do not change')
		expect(readJob(sb.paths, job.id)?.state).toBe('active')
		expect(endpoint.calls).toEqual([])
	})
})

describe('a decoy name', () => {
	it('does not redirect an action to a job named after the real job id', async () => {
		const real = confirmedJob(sb, { name: 'victim' }, NOW)
		const decoy = confirmedJob(sb, { name: real.id }, NOW)
		const paused = await call('namzu/schedule/pause', { id: real.id })
		expect(paused).toMatchObject({ ok: true, state: 'paused' })
		expect(readJob(sb.paths, real.id)?.state).toBe('paused')
		expect(readJob(sb.paths, decoy.id)?.state).toBe('active')
		const resumed = await call('namzu/schedule/resume', { id: real.id })
		expect(resumed).toMatchObject({ ok: true, state: 'active' })
	})
})

describe('confirming from Desktop', () => {
	const review = (id: string) =>
		call('namzu/schedule/confirm/review', { id }) as unknown as Promise<{
			ok: boolean
			message: string
			review?: string
			token?: string
			name?: string
		}>

	it('shows exactly what will run, then confirms it with the token it was shown', async () => {
		const job = confirmedJob(sb, {}, NOW)
		hold(job.id)
		const shown = await review(job.id)
		expect(shown.ok).toBe(true)
		expect(shown.review).toContain('something else')
		expect(shown.token).toMatch(/^[0-9a-f]{64}$/)
		expect(shown.review).not.toContain('namzu ')
		const done = await call('namzu/schedule/confirm', { id: job.id, token: shown.token })
		expect(done).toMatchObject({ ok: true, state: 'active' })
		const stored = readJob(sb.paths, job.id)
		expect(stored?.confirmation?.surface).toBe('desktop')
		expect(
			readHistory(sb.paths, job.id).some(
				(r) => r.kind === 'job' && r.action === 'confirmed' && r.by === 'desktop',
			),
		).toBe(true)
	})

	it('refuses when the task changed after it was shown', async () => {
		const job = confirmedJob(sb, {}, NOW)
		hold(job.id)
		const shown = await review(job.id)
		const file = sb.paths.job(job.id)
		const raw = JSON.parse(readFileSync(file, 'utf8'))
		writeFileSync(file, JSON.stringify({ ...raw, prompt: 'a different prompt' }))
		const done = await call('namzu/schedule/confirm', { id: job.id, token: shown.token })
		expect(done.ok).toBe(false)
		expect(done.message).toContain('changed since you looked at it')
		expect(readJob(sb.paths, job.id)?.confirmation?.surface).not.toBe('desktop')
	})

	it('needs a token and a job id, takes nothing else, and leaves a confirmed task alone', async () => {
		const job = confirmedJob(sb, {}, NOW)
		await expect(call('namzu/schedule/confirm', { id: job.id })).rejects.toThrow(/Invalid/)
		await expect(
			call('namzu/schedule/confirm', { id: job.id, token: 'a'.repeat(64), extra: 1 }),
		).rejects.toThrow(/Invalid/)
		const shown = await review(job.id)
		expect(shown).toMatchObject({ ok: false })
		expect(shown.message).toContain('already confirmed')
	})

	it('a Pal host does not confirm', async () => {
		const job = confirmedJob(sb, {}, NOW)
		hold(job.id)
		pal = true
		await expect(review(job.id)).rejects.toThrow(/Pals/)
	})
})
