import { appendFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	type BackgroundJob,
	type BackgroundJobRegistry,
	type SessionId,
	type SessionPaths,
	type SessionRecord,
	generateSessionId,
} from '@namzu/sdk'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { copyJobEnds, recordJobEnds, recordedJobEnds, withJobEnds } from './job-ends.js'

/**
 * How a background job ended is kept beside the conversation's log, so a
 * reopened conversation does not go on saying a command runs.
 */

const dirs: string[] = []
afterEach(() => {
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})

function fixture() {
	const root = mkdtempSync(join(tmpdir(), 'namzu-job-ends-'))
	dirs.push(root)
	const paths = {
		sessionDir: ({ sessionId }: { sessionId: SessionId }) => join(root, sessionId),
		sessionLog: ({ sessionId }: { sessionId: SessionId }) =>
			join(root, sessionId, 'conversation.log'),
	} as unknown as SessionPaths
	const written = (): SessionId => {
		const id = generateSessionId()
		mkdirSync(join(root, id), { recursive: true })
		writeFileSync(join(root, id, 'conversation.log'), '')
		return id
	}

	const jobs = new Map<string, { id: string; status: string; exitCode?: number; signal?: string }>()
	const exits: ((job: BackgroundJob) => void)[] = []
	let monitor: (event: { kind: string; jobId: string }) => void = () => {}
	let next = 0
	const registry: BackgroundJobRegistry = {
		start: () => {
			const job = { id: `job_${++next}`, status: 'running' }
			jobs.set(job.id, job)
			return job
		},
		registerExternal: () => registry.start({ owner: 'me' } as never),
		kill: (id: string) => {
			Object.assign(jobs.get(id) as object, { status: 'killed' })
			return true
		},
		get: (id: string) => jobs.get(id),
		onExit: (listener: (job: BackgroundJob) => void) => exits.push(listener),
		onMonitorEvent: (listener: typeof monitor) => {
			monitor = listener
		},
	} as unknown as BackgroundJobRegistry
	const end = (id: string, exitCode: number) => {
		const job = Object.assign(jobs.get(id) as object, { status: 'exited', exitCode })
		for (const listener of exits) listener(job as unknown as BackgroundJob)
	}
	const start = () => registry.start({ owner: 'me' } as never).id
	const ends = (id: SessionId) => withJobEnds(paths, id, []) as unknown as Record<string, unknown>[]
	return { root, paths, registry, written, start, end, ends, emit: () => monitor }
}

describe('the ends of background jobs', () => {
	it('are kept with the conversation that started the job, not the one open now', () => {
		const f = fixture()
		const first = f.written()
		const second = f.written()
		let open = first
		recordJobEnds({
			registry: f.registry,
			owner: 'me',
			paths: f.paths,
			conversation: () => open,
			onError: () => {},
		})
		const job = f.start()
		f.emit()({ kind: 'output', jobId: job })
		f.emit()({ kind: 'output', jobId: job })
		open = second
		f.end(job, 3)
		expect(f.ends(first)).toEqual([
			{ type: 'background_job_exited', jobId: job, status: 'exited', exitCode: 3, events: 2 },
		])
		expect(f.ends(second)).toEqual([])
	})

	it('are written when a stop is accepted, before the command has finished ending', () => {
		const f = fixture()
		const id = f.written()
		recordJobEnds({
			registry: f.registry,
			owner: 'me',
			paths: f.paths,
			conversation: () => id,
			onError: () => {},
		})
		const job = f.start()
		f.registry.kill(job as never)
		expect(f.ends(id)).toMatchObject([{ jobId: job, status: 'killed' }])
	})

	it('make no folder for a conversation that was never written or is gone', () => {
		const f = fixture()
		const id = generateSessionId()
		recordJobEnds({
			registry: f.registry,
			owner: 'me',
			paths: f.paths,
			conversation: () => id,
			onError: () => {},
		})
		f.end(f.start(), 0)
		expect(existsSync(join(f.root, id))).toBe(false)
	})

	it('follow copies made while the job runs, a copy of a copy included', () => {
		const f = fixture()
		const source = f.written()
		recordJobEnds({
			registry: f.registry,
			owner: 'me',
			paths: f.paths,
			conversation: () => source,
			onError: () => {},
		})
		const job = f.start()
		const fork = f.written()
		copyJobEnds(f.paths, source, [], f.paths, fork)
		const forkOfFork = f.written()
		copyJobEnds(f.paths, fork, [], f.paths, forkOfFork)
		f.end(job, 0)
		for (const id of [source, fork, forkOfFork])
			expect(f.ends(id), id).toMatchObject([{ jobId: job, status: 'exited' }])

		// And an end already known goes with a later copy.
		const later = f.written()
		copyJobEnds(f.paths, source, [], f.paths, later)
		expect(f.ends(later)).toMatchObject([{ jobId: job, status: 'exited', exitCode: 0 }])
	})

	it('lose only the line a crash cut short, and are read after the log’s own records', () => {
		const f = fixture()
		const id = f.written()
		appendFileSync(
			join(f.root, id, 'job-ends.jsonl'),
			'{"jobId":"job_a","status":"exited"}\n{"jobId":"job_b","stat',
		)
		recordJobEnds({
			registry: f.registry,
			owner: 'me',
			paths: f.paths,
			conversation: () => id,
			onError: () => {},
		})
		const job = f.start()
		f.end(job, 1)
		const logged = { type: 'user' } as unknown as SessionRecord
		const all = withJobEnds(f.paths, id, [logged]) as unknown as Record<string, unknown>[]
		expect(all.map((record) => record.jobId ?? record.type)).toEqual(['user', 'job_a', job])
	})

	it('keep why a monitor ended, through a copy, and answer only for ends that were seen', () => {
		const f = fixture()
		const id = f.written()
		recordJobEnds({
			registry: f.registry,
			owner: 'me',
			paths: f.paths,
			conversation: () => id,
			onError: () => {},
		})
		const unseen = f.start()
		const job = f.start()
		Object.assign(f.registry.get(job as never) as object, { stopReason: 'expired' })
		f.registry.kill(job as never)
		const copy = f.written()
		copyJobEnds(f.paths, id, [], f.paths, copy)
		for (const sessionId of [id, copy]) {
			const ends = recordedJobEnds([], { paths: f.paths, sessionId })
			expect(ends.get(job)).toEqual({ status: 'killed', stopReason: 'expired' })
			expect(ends.has(unseen)).toBe(false)
		}
	})

	it('keep the log’s reason under an older line that has none, here and in a copy', () => {
		const f = fixture()
		const id = f.written()
		// What an earlier version left: the reason in the log only, and the line beside it without one.
		const logged = {
			type: 'background_job_exited',
			jobId: 'job_a',
			status: 'killed',
			monitor: { description: 'watch', stopReason: 'expired' },
		} as unknown as SessionRecord
		appendFileSync(join(f.root, id, 'job-ends.jsonl'), '{"jobId":"job_a","status":"killed"}\n')
		const copy = f.written()
		copyJobEnds(f.paths, id, [logged], f.paths, copy)
		const expired = { status: 'killed', stopReason: 'expired' }
		expect(recordedJobEnds([logged], { paths: f.paths, sessionId: id }).get('job_a')).toEqual(
			expired,
		)
		expect(recordedJobEnds([], { paths: f.paths, sessionId: copy }).get('job_a')).toEqual(expired)
	})
})
