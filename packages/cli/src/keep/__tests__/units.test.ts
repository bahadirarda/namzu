import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ToolDefinition } from '@namzu/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { mergeTuiConfig } from '../../config/load.js'
import {
	answerBackground,
	choiceOf,
	goesToRunning,
	modeWord,
	onceSized,
	saidOf,
} from '../../tui/kept-session.js'
import { type KnownOption, inForce, optionsWithout } from '../args.js'
import { setAttendance } from '../attendance.js'
import { waitingToBeSeen } from '../computer-wait.js'
import { listKept, resolveKept } from '../list.js'
import { type KeptRecord, readKeptRecord, writeKeptRecord } from '../records.js'
import { keptRefusal } from '../said.js'

const cleanups: (() => void)[] = []
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup()
	setAttendance(undefined)
})

const option = (long: string, takes: boolean, short?: string): KnownOption => ({
	long,
	...(short ? { short } : {}),
	required: takes,
	optional: false,
	variadic: false,
})
const known = [
	option('--model', true, '-m'),
	option('--bg', false),
	option('--resume', true, '-r'),
	option('--permission-mode', true),
	option('--dangerously-skip-permissions', false),
	option('--allow-dangerously-skip-permissions', false),
]

describe('the options a kept session starts again with', () => {
	it('leaves out what chose the conversation, the background and the first message', () => {
		expect(
			optionsWithout(
				['--bg', '-r', 'abc', '--model', 'm1', 'do the thing'],
				known,
				new Set(['--bg', '--resume']),
			),
		).toEqual(['--model', 'm1'])
	})

	it('starts in the mode in force and in no wider one the command line asked for', () => {
		expect(inForce(['--dangerously-skip-permissions'], { mode: 'prompt' })).toEqual([
			'--permission-mode',
			'prompt',
		])
		expect(inForce(['--permission-mode=bypass', '--add-dir', 'x'], { mode: 'plan' })).toEqual([
			'--add-dir',
			'x',
			'--permission-mode',
			'plan',
		])
	})

	it('starts on the model and effort in force, not on the ones first typed', () => {
		const typed = ['--model', 'm1', '--effort=low', '--fast', '--permission-mode', 'prompt']
		const route = { provider: 'openai', model: 'm2', effort: 'high', fast: false }
		expect(inForce(typed, { mode: 'prompt', route })).toEqual([
			'--permission-mode',
			'prompt',
			'--provider',
			'openai',
			'--model',
			'm2',
			'--effort',
			'high',
		])
		expect(inForce(typed, { mode: 'prompt', route: 'auto' })).toEqual([
			'--permission-mode',
			'prompt',
		])
		// Nothing is connected yet: what was typed still says what to run on.
		expect(inForce(['--model', 'm1'], { mode: 'prompt' })).toEqual([
			'--model',
			'm1',
			'--permission-mode',
			'prompt',
		])
	})

	it('hands the tier above fast over by name, not as fast', () => {
		const facts = {
			mode: 'prompt',
			auto: false,
			provider: 'codex',
			model: 'm2',
			account: undefined,
			effort: undefined,
			fast: true,
			ultrafast: true,
		}
		const again = inForce(['--fast'], choiceOf(facts))
		expect(again).toContain('--ultrafast')
		expect(again).not.toContain('--fast')
		// Gone down to fast since: the tier above does not come along.
		expect(inForce(again, choiceOf({ ...facts, ultrafast: false }))).not.toContain('--ultrafast')
	})

	it('says what was switched off where a saved setting would switch it on again', () => {
		const facts = {
			mode: 'prompt',
			auto: false,
			provider: 'openai',
			model: 'm2',
			account: undefined,
			effort: undefined,
			fast: false,
			defaultEffort: true,
			standardSpeed: true,
		}
		const again = inForce(['--no-fast', '--effort', 'high'], choiceOf(facts))
		expect(again.slice(-2)).toEqual(['--no-effort', '--no-fast'])
		expect(again).toHaveLength(8)
		expect(inForce(again, choiceOf({ ...facts, effort: 'low', fast: true })).slice(-3)).toEqual([
			'--effort',
			'low',
			'--fast',
		])
	})

	it('names the mode by the word the command line takes, asking when there is none', () => {
		expect(modeWord('classify')).toBe('auto')
		expect(modeWord('accept-edits')).toBe('accept-edits')
		expect(modeWord('plan')).toBe('plan')
		expect(modeWord('auto')).toBe('prompt')
		expect(modeWord('nonsense')).toBe('prompt')
	})
})

describe('/background', () => {
	const facts = {
		setting: undefined,
		held: false,
		canHandOver: true,
		busy: false,
		conversationId: 'c1',
		platform: 'linux' as const,
	}

	it('lets a held session go at once, mid-turn or not', () => {
		expect(answerBackground({ ...facts, held: true, busy: true })).toEqual({ kind: 'detach' })
	})

	it('moves an idle saved session, and only that one', () => {
		expect(answerBackground(facts)).toEqual({ kind: 'hand-over', conversationId: 'c1' })
		const said = (over: object) => {
			const answer = answerBackground({ ...facts, ...over })
			return answer.kind === 'say' ? answer.text : answer.kind
		}
		expect(said({ busy: true })).toBe(
			"Can't move to the background. Work is still running; try again when it has finished.",
		)
		expect(said({ busy: true, waiting: true })).toBe(
			"Can't move to the background. Namzu is waiting on you. Answer it, then try again.",
		)
		expect(said({ conversationId: undefined })).toBe(
			'Nothing to move to the background yet. Send a message first.',
		)
		expect(said({ canHandOver: false })).toBe(
			"Can't move to the background. This run has to return structured output.",
		)
	})

	it('says in one line that Windows and the setting do not allow it', () => {
		expect(answerBackground({ ...facts, held: true, platform: 'win32' })).toEqual({
			kind: 'say',
			text: 'Keeping a conversation running is not available on Windows yet.',
		})
		expect(keptRefusal(false, 'darwin')).toContain('tui.backgroundSessions')
		expect(keptRefusal(true, 'darwin')).toBeUndefined()
	})

	it('is the person’s own setting, which a folder cannot change', () => {
		expect(
			mergeTuiConfig({ backgroundSessions: false }, { backgroundSessions: true }, true),
		).toEqual({ backgroundSessions: false })
	})

	it('says waiting before working, and idle only with nothing left', () => {
		const screen = { name: undefined, conversationId: undefined, reprints: true }
		expect(saidOf({ ...screen, asking: true, working: true }).state).toBe('waiting')
		expect(saidOf({ ...screen, asking: false, working: true }).state).toBe('working')
		expect(saidOf({ ...screen, asking: false, working: false }).state).toBe('idle')
	})
})

describe('a picked conversation that is running elsewhere', () => {
	it('is gone to from an idle ordinary session only, never from a held one', () => {
		const ordinary = { held: false, canHandOver: true, busy: false }

		expect(goesToRunning(ordinary)).toBe(true)
		expect(goesToRunning({ ...ordinary, held: true })).toBe(false)
		expect(goesToRunning({ ...ordinary, busy: true })).toBe(false)
		expect(goesToRunning({ ...ordinary, canHandOver: false })).toBe(false)
	})
})

describe('a computer step with nobody looking', () => {
	it('does not run until someone looks, and has no deadline of its own', async () => {
		let look: () => void = () => {}
		setAttendance({
			wait: () =>
				new Promise<void>((resolve) => {
					look = resolve
				}),
		})
		let ran = false
		const tool = waitingToBeSeen({
			name: 'screen',
			timeoutMs: 5,
			execute: async () => {
				ran = true
				return { success: true, output: '' }
			},
		} as unknown as ToolDefinition)

		const step = tool.execute({} as never, {} as never)
		await Promise.resolve()
		expect(ran).toBe(false)
		expect(tool.timeoutMs).toBeGreaterThan(86_400_000)
		look()
		await step
		expect(ran).toBe(true)
	})

	it('keeps its own deadline from the moment someone looks', async () => {
		vi.useFakeTimers()
		cleanups.push(() => vi.useRealTimers())
		setAttendance({ wait: async () => {} })
		let signal: AbortSignal | undefined
		const tool = waitingToBeSeen({
			name: 'screen',
			execute: (_input: unknown, context: { abortSignal: AbortSignal }) => {
				signal = context.abortSignal
				return new Promise(() => {})
			},
		} as unknown as ToolDefinition)

		const step = tool.execute({} as never, {} as never)
		const refused = expect(step).rejects.toThrow('Tool "screen" exceeded 120000ms')
		await vi.advanceTimersByTimeAsync(120_000)
		await refused
		expect(signal?.aborted).toBe(true)
	})

	it('is left as it is in a session nobody can leave', () => {
		const tool = { name: 'screen' } as unknown as ToolDefinition
		expect(waitingToBeSeen(tool)).toBe(tool)
	})
})

describe('the list of kept conversations', () => {
	const record = (id: string, over: Partial<KeptRecord> = {}): KeptRecord => ({
		v: 1,
		kind: 'kept',
		id,
		cliVersion: '1.0.0',
		folder: '/work/namzu',
		address: join(tmpdir(), `nobody-${id}.sock`),
		token: 't',
		holderPid: 1,
		startedAt: new Date(1000).toISOString(),
		state: 'working',
		...over,
	})

	const home = () => {
		const path = mkdtempSync(join(tmpdir(), 'nl-'))
		cleanups.push(() => rmSync(path, { recursive: true, force: true }))
		return path
	}

	it('puts right the records of holders that are gone, and drops old ended ones', async () => {
		const at = home()
		writeKeptRecord(at, record('aaaa0001', { conversationId: 'c1' }))
		writeKeptRecord(at, record('aaaa0002'))
		writeKeptRecord(at, record('aaaa0003', { state: 'done', endedAt: new Date(0).toISOString() }))

		const listed = await listKept(at, 30, 31 * 86_400_000)

		expect(listed.map((kept) => [kept.record.id, kept.live, kept.record.state])).toEqual([
			['aaaa0001', false, 'done'],
		])
		expect(readKeptRecord(at, 'aaaa0002')).toBeUndefined()
		expect(readKeptRecord(at, 'aaaa0003')).toBeUndefined()
	})

	it('finds one by the start of its id or by part of its name, never guessing between two', () => {
		const all = [
			{ record: record('ab000001', { name: 'billing work' }), live: true },
			{ record: record('ab000002', { name: 'billing tests' }), live: true },
		]
		expect(resolveKept(all, 'ab000002')).toMatchObject({ kept: { record: { id: 'ab000002' } } })
		expect(resolveKept(all, 'tests')).toMatchObject({ kept: { record: { id: 'ab000002' } } })
		expect(resolveKept(all, 'billing')).toHaveProperty('problem')
		expect(resolveKept(all, 'ab')).toHaveProperty('problem')
		expect(resolveKept(all, 'nothing')).toHaveProperty('problem')
	})
})

describe('printing again for a terminal that attached', () => {
	it('happens at the new size, and also when that size never arrives', () => {
		vi.useFakeTimers()
		const stream = new EventEmitter()
		const run = vi.fn()

		onceSized(stream, run)
		stream.emit('resize')
		vi.advanceTimersByTime(1000)
		expect(run).toHaveBeenCalledTimes(1)

		onceSized(stream, run)
		vi.advanceTimersByTime(1000)
		stream.emit('resize')
		expect(run).toHaveBeenCalledTimes(2)
		expect(stream.listenerCount('resize')).toBe(0)
		vi.useRealTimers()
	})
})

describe('how long an ended conversation stays on the list', () => {
	it('follows the period the person keeps their conversations for', async () => {
		const home = mkdtempSync(join(tmpdir(), 'nz-kept-days-'))
		const ended = new Date(Date.now() - 3 * 86_400_000).toISOString()
		const record: KeptRecord = {
			v: 1,
			kind: 'kept',
			id: 'aaaa0002',
			cliVersion: '1.0.0',
			conversationId: 'c1',
			folder: home,
			address: join(home, 'run', 'keep-aaaa0002.sock'),
			token: 't',
			holderPid: 1,
			startedAt: ended,
			endedAt: ended,
			state: 'done',
		}
		writeKeptRecord(home, record)

		expect(await listKept(home)).toHaveLength(1)

		writeFileSync(join(home, 'config.yaml'), 'cleanupPeriodDays: 2\n')
		expect(await listKept(home)).toEqual([])
		expect(readKeptRecord(home, record.id)).toBeUndefined()
		rmSync(home, { recursive: true, force: true })
	})
})
