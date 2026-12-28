import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
	type BackgroundJob,
	type BackgroundJobRegistry,
	type MonitorEvent,
	type SessionId,
	SessionPaths,
	type SessionRecord,
	generateSessionId,
} from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	CUT_JOB_PREFIX,
	copyJobEnds,
	cutJobNotices,
	markCutJobsTold,
	recordJobEnds,
	withJobEnds,
} from '../job-ends.js'

/**
 * What is known of a conversation's background commands after it is closed. The processes are
 * stand-ins: whether one is still there is answered here, never by the machine.
 */

const machine = vi.hoisted(() => ({
	alive: new Set<number>(),
	tokens: new Map<number, string>(),
}))
vi.mock('../../extensions/proc-start.js', () => ({
	pidAlive: (pid: number) => machine.alive.has(pid),
	startTokenOf: (pid: number) => machine.tokens.get(pid) ?? '',
	writtenBeforeBoot: () => false,
}))

const OWNER = 'this-session'
/** A pid that is not this process's: an engine that ran before. */
const EARLIER = process.pid === 4242 ? 4243 : 4242

let home: string
let paths: SessionPaths

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-job-ends-'))
	paths = new SessionPaths({ home, slug: 'project-0123456789ab' })
	machine.alive = new Set([process.pid])
	machine.tokens = new Map([[process.pid, 'this-start']])
})
afterEach(() => {
	rmSync(home, { recursive: true, force: true })
})

/** A conversation that has a log, which is what makes it one that is written to. */
function conversation(): SessionId {
	const id = generateSessionId()
	const log = paths.sessionLog({ sessionId: id })
	mkdirSync(dirname(log), { recursive: true })
	writeFileSync(log, '')
	return id
}

/** The registry as far as the recorder uses it; the commands end when the test says so. */
function registryStandIn() {
	const jobs = new Map<string, BackgroundJob>()
	const exits: ((job: BackgroundJob) => void)[] = []
	const monitors: ((event: MonitorEvent) => void)[] = []
	let next = 0
	const registry = {
		start(options: { command: string; owner: string; description?: string }) {
			const job = {
				id: `job_${++next}`,
				command: options.command,
				...(options.description ? { description: options.description } : {}),
				startedAt: 1_000,
				status: 'running',
			} as unknown as BackgroundJob
			jobs.set(job.id, job)
			return job
		},
		registerExternal(options: { command: string; owner: string }) {
			return registry.start(options)
		},
		kill(id: string) {
			const job = jobs.get(id) as { status: string }
			const stopped = job.status === 'running'
			job.status = 'killed'
			return stopped
		},
		get: (id: string) => jobs.get(id) as BackgroundJob,
		onExit: (listener: (job: BackgroundJob) => void) => {
			exits.push(listener)
			return () => {}
		},
		onMonitorEvent: (listener: (event: MonitorEvent) => void) => {
			monitors.push(listener)
			return () => {}
		},
	}
	return {
		registry: registry as unknown as BackgroundJobRegistry,
		/** The command ends by itself, or an accepted stop takes effect. */
		exit(id: string, exitCode?: number) {
			const job = jobs.get(id) as { status: string; exitCode?: number }
			if (job.status === 'running') job.status = 'exited'
			if (exitCode !== undefined) job.exitCode = exitCode
			for (const listener of exits) listener(job as unknown as BackgroundJob)
		},
		output(id: string) {
			for (const listener of monitors)
				listener({ kind: 'output', jobId: id } as unknown as MonitorEvent)
		},
	}
}

function session(sessionId = conversation()) {
	const stand = registryStandIn()
	const errors: unknown[] = []
	const recorder = recordJobEnds({
		registry: stand.registry,
		owner: OWNER,
		paths,
		conversation: () => sessionId,
		onError: (error) => errors.push(error),
	})
	const run = (command: string, description?: string) =>
		stand.registry.start({
			command,
			owner: OWNER,
			...(description ? { description } : {}),
		} as never).id
	return { ...stand, recorder, run, sessionId, errors }
}

const ends = (sessionId: SessionId, logged: SessionRecord[] = []) =>
	withJobEnds(paths, sessionId, logged).map(
		(record) => record as unknown as Record<string, unknown>,
	)
const notices = (sessionId: SessionId, running: string[] = []) =>
	cutJobNotices(paths, sessionId, (id) => running.includes(id))
const named = (sessionId: SessionId, running: string[] = []) =>
	notices(sessionId, running).flatMap((notice) => notice.commands ?? [])

/** A start an earlier engine wrote and never saw the end of. */
function leftBehind(sessionId: SessionId, jobId: string, command: string, token?: string) {
	const file = join(paths.sessionDir({ sessionId }), 'job-ends.jsonl')
	mkdirSync(dirname(file), { recursive: true })
	appendFileSync(
		file,
		`\n${JSON.stringify({ jobId, started: { command, pid: EARLIER, at: 1_000, ...(token ? { token } : {}) } })}\n`,
	)
}

describe('how each command of a conversation ended', () => {
	it('keeps the end of one that finished, with its code and how often it was heard', () => {
		const s = session()
		const id = s.run('npm test')
		expect(ends(s.sessionId)).toEqual([])
		s.output(id)
		s.output(id)
		s.exit(id, 3)
		expect(ends(s.sessionId)).toEqual([
			{ jobId: id, status: 'exited', exitCode: 3, events: 2, type: 'background_job_exited' },
		])
		expect(named(s.sessionId)).toEqual([])
	})

	it('writes a stop when it is accepted, before the command has ended', () => {
		const s = session()
		const id = s.run('npm run dev')
		s.registry.kill(id)
		expect(ends(s.sessionId)).toMatchObject([{ jobId: id, status: 'killed' }])
		s.exit(id)
		// Somebody stopped it: nothing was cut off.
		expect(named(s.sessionId)).toEqual([])
	})

	it('names one the closing of the session ended, and not one stopped or finished before', () => {
		const s = session()
		const stopped = s.run('stopped by hand')
		const running = s.run('npm run watch')
		const finishing = s.run('nearly done')
		s.registry.kill(stopped)
		s.recorder.closing()
		s.registry.kill(stopped)
		s.registry.kill(running)
		s.exit(finishing, 0)
		s.exit(running)
		s.exit(stopped)
		expect(named(s.sessionId)).toEqual(['npm run watch'])
	})

	it('names one whose engine died, and one whose pid is another process now', () => {
		const sessionId = conversation()
		leftBehind(sessionId, 'job_dead', 'sleep 600')
		expect(named(sessionId)).toEqual(['sleep 600'])
		expect(ends(sessionId)).toMatchObject([{ jobId: 'job_dead', status: 'killed' }])

		// The pid answers again: without a start time to compare it is taken at its word.
		machine.alive.add(EARLIER)
		expect(named(sessionId)).toEqual([])
		const reused = conversation()
		leftBehind(reused, 'job_reused', 'make all', 'its-start')
		machine.tokens.set(EARLIER, 'its-start')
		expect(named(reused)).toEqual([])
		machine.tokens.set(EARLIER, 'a-later-start')
		expect(named(reused)).toEqual(['make all'])
	})

	it('does not name one this process is still running', () => {
		const s = session()
		const id = s.run('npm run dev')
		expect(named(s.sessionId, [id])).toEqual([])
		expect(named(s.sessionId)).toEqual(['npm run dev'])
	})

	it('leaves an end the log already has as the log has it', () => {
		const sessionId = conversation()
		leftBehind(sessionId, 'job_logged', 'make all')
		const logged = {
			type: 'background_job_exited',
			jobId: 'job_logged',
			status: 'exited',
		} as unknown as SessionRecord
		expect(ends(sessionId, [logged])).toEqual([logged])
	})

	it('never names work it only tracks as cut off, and keeps how it ended', () => {
		const s = session()
		const task = s.registry.registerExternal({
			command: 'a task on a tool server',
			owner: OWNER,
		} as never) as unknown as { id: string }
		expect(named(s.sessionId)).toEqual([])
		expect(ends(s.sessionId)).toEqual([])
		s.exit(task.id, 0)
		expect(named(s.sessionId)).toEqual([])
		expect(ends(s.sessionId)).toMatchObject([{ jobId: task.id, status: 'exited' }])
	})

	it('writes nothing for a conversation that has no log', () => {
		const never = generateSessionId()
		const s = session(never)
		s.run('npm test')
		expect(named(never)).toEqual([])
		expect(s.errors).toEqual([])
	})

	it('gives a copy made while a command runs that command’s end', () => {
		const s = session()
		const id = s.run('npm run build')
		const copy = conversation()
		copyJobEnds(paths, s.sessionId, [], paths, copy)
		// Still running: the copy is not told it was cut off.
		expect(named(copy)).toEqual([])
		s.exit(id, 0)
		expect(ends(copy)).toMatchObject([{ jobId: id, status: 'exited', exitCode: 0 }])
	})

	it('carries a cut-off command the model has not heard of into a copy that holds it', () => {
		const source = conversation()
		leftBehind(source, 'job_cut', 'make all')
		leftBehind(source, 'job_other', 'make docs')

		const whole = conversation()
		copyJobEnds(paths, source, [], paths, whole)
		expect(named(whole)).toEqual(['make all', 'make docs'])

		// A branch from before the second command never ran it.
		const branch = conversation()
		copyJobEnds(paths, source, [], paths, branch, [
			{ role: 'tool', content: 'started job_cut', toolCallId: 'call' },
		] as never)
		expect(named(branch)).toEqual(['make all'])

		markCutJobsTold(paths, source, [`${CUT_JOB_PREFIX}job_cut`])
		const later = conversation()
		copyJobEnds(paths, source, [], paths, later)
		expect(named(later)).toEqual(['make docs'])
	})

	it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
		'names a command again when that it was told could not be written',
		() => {
			const sessionId = conversation()
			leftBehind(sessionId, 'job_cut', 'make all')
			const file = join(paths.sessionDir({ sessionId }), 'job-ends.jsonl')
			chmodSync(file, 0o400)
			markCutJobsTold(paths, sessionId, [`${CUT_JOB_PREFIX}job_cut`])
			chmodSync(file, 0o600)
			expect(named(sessionId)).toEqual(['make all'])

			markCutJobsTold(paths, sessionId, [`${CUT_JOB_PREFIX}job_cut`, 'a-workflow-run'])
			expect(named(sessionId)).toEqual([])
		},
	)
})

describe('the notice of cut-off commands', () => {
	const several = (count: number) => {
		const sessionId = conversation()
		for (let at = 1; at <= count; at++) leftBehind(sessionId, `job_${at}`, `make part-${at}`)
		const [notice] = notices(sessionId)
		return notice as NonNullable<typeof notice>
	}

	it('names one command in the line, and tells the model its job and its command', () => {
		const notice = several(1)
		expect(notice.line).toBe('"make part-1" didn\'t finish before the last session ended.')
		expect(notice.text).toContain("A background command didn't finish")
		expect(notice.text).toContain('- job job_1: "make part-1".')
		expect(notice.text).toContain('Nothing was started again.')
		expect(notice.runIds).toEqual([`${CUT_JOB_PREFIX}job_1`])
	})

	it('counts several and names each', () => {
		expect(several(3).line).toBe(
			'3 commands didn\'t finish before the last session ended: "make part-1", "make part-2", "make part-3".',
		)
	})

	it('names five in the line and counts the rest, and gives the model every one', () => {
		const notice = several(7)
		expect(notice.line).toContain('"make part-5" (and 2 more).')
		expect(notice.line).not.toContain('part-6')
		for (let at = 1; at <= 7; at++)
			expect(notice.text).toContain(`- job job_${at}: "make part-${at}".`)
		expect(notice.runIds).toHaveLength(7)
	})

	it('goes by a command’s label, or its own words without the folder it moved to', () => {
		const s = session()
		s.run('cd "/a folder" && npm run dev')
		s.run('bash scripts/long.sh', 'the dev   server')
		expect(named(s.sessionId)).toEqual(['npm run dev', 'the dev server'])
	})
})
