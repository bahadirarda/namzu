import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { contentSearchArgs, listArgs, ripgrepNameGlobFor } from '../builtins/ripgrep-search.js'
import {
	type ChildLike,
	RIPGREP_KILL_GRACE_MS,
	RipgrepRejectedError,
	RipgrepUnavailableError,
	type SpawnLike,
	ripgrepRecords,
} from '../builtins/ripgrep.js'

interface Script {
	readonly out?: readonly (string | Buffer)[]
	readonly err?: string
	readonly code?: number | null
	readonly startError?: Error
	/** Never ends on its own: only a kill closes it. */
	readonly hang?: boolean
	/** SIGTERM does nothing; only SIGKILL closes it. */
	readonly ignoreTerm?: boolean
}

/** A process that plays a script. Killing it closes its output and ends it with a signal. */
function fakeSpawn(scripts: Script[]) {
	const launches: { args: readonly string[]; killed: boolean; signals: string[] }[] = []
	const spawn: SpawnLike = (_command, args) => {
		const script = scripts.shift() as Script
		const launch = { args, killed: false, signals: [] as string[] }
		launches.push(launch)
		const events = new EventEmitter()
		const stdout = new Readable({ read() {} })
		const stderr = new Readable({ read() {} })
		const end = (code: number | null) => {
			stdout.push(null)
			stderr.push(null)
			setImmediate(() => events.emit('close', code))
		}
		if (script.startError) {
			// A process that cannot start has its streams closed and reports the error.
			stdout.push(null)
			stderr.push(null)
			setImmediate(() => events.emit('error', script.startError))
		} else {
			for (const chunk of script.out ?? []) stdout.push(chunk)
			if (script.err) stderr.push(script.err)
			if (!script.hang) end(script.code ?? 0)
		}
		const child = {
			stdout,
			stderr,
			once: (event: string, listener: (...values: unknown[]) => void) =>
				events.once(event, listener),
			kill: (signal?: string) => {
				launch.signals.push(signal ?? 'SIGTERM')
				if (script.ignoreTerm && signal === 'SIGTERM') return true
				launch.killed = true
				end(null)
				return true
			},
		}
		return child as unknown as ChildLike
	}
	return { spawn, launches }
}

const run = (spawn: SpawnLike, extra: object = {}) =>
	ripgrepRecords({ binary: 'rg', args: ['--files'], cwd: '/work', spawn, ...extra })

async function collect(source: AsyncIterable<string>): Promise<string[]> {
	const seen: string[] = []
	for await (const record of source) seen.push(record)
	return seen
}

describe('reading ripgrep output', () => {
	it('yields NUL-terminated paths, including one split across chunks', async () => {
		const { spawn } = fakeSpawn([{ out: ['a/one.ts\0b/tw', 'o.ts\0', 'three.ts\0'], code: 0 }])
		expect(await collect(run(spawn))).toEqual(['a/one.ts', 'b/two.ts', 'three.ts'])
	})

	it('treats exit 1 (no match) as an empty result', async () => {
		const { spawn } = fakeSpawn([{ code: 1 }])
		expect(await collect(run(spawn))).toEqual([])
	})

	it('keeps the results of a run that met unreadable files (exit 2 with output)', async () => {
		const { spawn } = fakeSpawn([{ out: ['a.ts\0'], err: 'permission denied', code: 2 }])
		expect(await collect(run(spawn))).toEqual(['a.ts'])
	})

	it('repeats once on one thread when the system says resource temporarily unavailable', async () => {
		const ends: object[] = []
		const { spawn, launches } = fakeSpawn([
			{ err: 'rg: Resource temporarily unavailable (os error 11)', code: 2 },
			{ out: ['a.ts\0'], code: 0 },
		])
		expect(await collect(run(spawn, { onEnd: (end: object) => ends.push(end) }))).toEqual(['a.ts'])
		expect(launches[0]?.args).toEqual(['--files'])
		expect(launches[1]?.args).toEqual(['-j', '1', '--files'])
		expect(ends).toEqual([{ outputCapped: false, retriedOnOneThread: true }])
	})

	it('does not repeat twice', async () => {
		const { spawn, launches } = fakeSpawn([
			{ err: 'EAGAIN', code: 2 },
			{ err: 'EAGAIN', code: 2 },
		])
		await expect(collect(run(spawn))).rejects.toBeInstanceOf(RipgrepRejectedError)
		expect(launches).toHaveLength(2)
	})

	it('reports a pattern it refuses, so the caller can search in process', async () => {
		const { spawn } = fakeSpawn([
			{ err: 'regex parse error:\n    (?<=a)\nerror: look-around', code: 2 },
		])
		await expect(collect(run(spawn))).rejects.toBeInstanceOf(RipgrepRejectedError)
	})

	it('reports a binary that cannot start', async () => {
		const { spawn } = fakeSpawn([{ startError: new Error('spawn rg EACCES') }])
		await expect(collect(run(spawn))).rejects.toBeInstanceOf(RipgrepUnavailableError)
	})

	it('kills the process when the consumer stops early', async () => {
		const { spawn, launches } = fakeSpawn([{ out: ['a\0b\0c\0'], hang: true }])
		const seen: string[] = []
		for await (const record of run(spawn)) {
			seen.push(record)
			if (seen.length === 2) break
		}
		expect(seen).toEqual(['a', 'b'])
		expect(launches[0]?.killed).toBe(true)
	})

	it('kills the process and throws the reason when the signal aborts', async () => {
		const { spawn, launches } = fakeSpawn([{ out: ['a\0'], hang: true }])
		const controller = new AbortController()
		const reason = new Error('search budget spent')
		const records: string[] = []
		await expect(
			(async () => {
				for await (const record of run(spawn, { signal: controller.signal })) {
					records.push(record)
					controller.abort(reason)
				}
			})(),
		).rejects.toBe(reason)
		expect(records).toEqual(['a'])
		expect(launches[0]?.killed).toBe(true)
		expect(launches[0]?.signals).toEqual(['SIGTERM'])
	})

	it('forces a process that ignores SIGTERM once the grace period passes, on the fake clock', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		try {
			const { spawn, launches } = fakeSpawn([{ out: ['a\0'], hang: true, ignoreTerm: true }])
			const controller = new AbortController()
			const reason = new Error('search budget spent')
			const records: string[] = []
			const outcome = (async () => {
				for await (const record of run(spawn, { signal: controller.signal })) {
					records.push(record)
					controller.abort(reason)
				}
			})().then(
				() => undefined,
				(error: unknown) => error,
			)
			await vi.advanceTimersByTimeAsync(RIPGREP_KILL_GRACE_MS - 1)
			expect(launches[0]?.signals).toEqual(['SIGTERM'])
			await vi.advanceTimersByTimeAsync(1)
			expect(launches[0]?.signals).toEqual(['SIGTERM', 'SIGKILL'])
			expect(await outcome).toBe(reason)
			expect(records).toEqual(['a'])
		} finally {
			vi.useRealTimers()
		}
	})

	it('does not force a process that exited on SIGTERM', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		try {
			const { spawn, launches } = fakeSpawn([{ out: ['a\0'], hang: true }])
			const controller = new AbortController()
			const outcome = (async () => {
				for await (const _ of run(spawn, { signal: controller.signal })) controller.abort()
			})().then(
				() => undefined,
				(error: unknown) => error,
			)
			await outcome
			await vi.advanceTimersByTimeAsync(RIPGREP_KILL_GRACE_MS * 2)
			expect(launches[0]?.signals).toEqual(['SIGTERM'])
		} finally {
			vi.useRealTimers()
		}
	})

	it('stops and says so when the output passes its byte cap', async () => {
		const ends: object[] = []
		const { spawn, launches } = fakeSpawn([{ out: ['aaaa\0bbbb\0cccc\0'], hang: true }])
		const seen = await collect(run(spawn, { maxBytes: 8, onEnd: (end: object) => ends.push(end) }))
		expect(seen).toEqual(['aaaa', 'bbbb', 'cccc'])
		expect(launches[0]?.killed).toBe(true)
		expect(ends).toEqual([{ outputCapped: true, retriedOnOneThread: false }])
	})

	it('does not start when the signal is already aborted', async () => {
		const spawn = vi.fn()
		const controller = new AbortController()
		controller.abort(new Error('gone'))
		await expect(
			collect(run(spawn as unknown as SpawnLike, { signal: controller.signal })),
		).rejects.toThrow('gone')
		expect(spawn).not.toHaveBeenCalled()
	})
})

describe('the arguments of a search', () => {
	const scope = { pattern: '**/*.ts', includeHidden: true, includeIgnored: false }
	const content = { ...scope, regexp: 'needle', caseSensitive: true, multiline: false }

	it('lists files, reads no config, sets no file size cap and honours the ignore files', () => {
		const args = contentSearchArgs(content)
		expect(args).toEqual(
			expect.arrayContaining([
				'--no-config',
				'--color=never',
				'--null',
				'--no-messages',
				'--files-with-matches',
				'--engine=auto',
				'--case-sensitive',
				'--hidden',
			]),
		)
		expect(args).not.toContain('--no-ignore')
		expect(args.some((arg) => arg.startsWith('--max-filesize'))).toBe(false)
		expect(args.slice(-4)).toEqual(['-e', 'needle', '--', '.'])
	})

	it('puts the pattern after -e so a leading dash is a pattern', () => {
		expect(contentSearchArgs({ ...content, regexp: '--files' }).slice(-4)).toEqual([
			'-e',
			'--files',
			'--',
			'.',
		])
	})

	it('maps the options: ignore case, include_ignored, no hidden files, multiline', () => {
		const args = contentSearchArgs({
			...content,
			caseSensitive: false,
			includeHidden: false,
			includeIgnored: true,
			multiline: true,
		})
		expect(args).toContain('--ignore-case')
		expect(args).not.toContain('--hidden')
		expect(args).toContain('--no-ignore')
		expect(args).toEqual(expect.arrayContaining(['--multiline', '--multiline-dotall']))
		expect(args).toContain('(?m)needle')
	})

	it('names a dot-entry in the pattern, so hidden entries are listed for it', () => {
		const args = listArgs(
			{ pattern: '.github/**', includeHidden: false, includeIgnored: false },
			null,
		)
		expect(args).toContain('--hidden')
	})

	it('never searches a version-control folder, as a removal that cannot whitelist', () => {
		const args = contentSearchArgs(content)
		const globs = args.flatMap((arg, index) => (args[index - 1] === '--glob' ? [arg] : []))
		expect(globs).toEqual(expect.arrayContaining(['!.git', '!.hg', '!.svn']))
		expect(globs.every((glob) => glob.startsWith('!'))).toBe(true)
	})

	it('narrows by file type, never by a glob that would override .gitignore', () => {
		const args = contentSearchArgs(content, '.', ripgrepNameGlobFor('**/*.ts'))
		expect(args).toEqual(expect.arrayContaining(['--type-add', 'namzu:*.ts', '--type', 'namzu']))
		expect(args.filter((arg) => arg === '--glob').length).toBe(
			args.filter((arg) => arg.startsWith('!')).length,
		)
	})

	it('lists with a depth bound and a target', () => {
		const args = listArgs(scope, 1, 'src')
		expect(args).toEqual(expect.arrayContaining(['--files', '--max-depth', '1']))
		expect(args.slice(-2)).toEqual(['--', 'src'])
	})

	it.each([
		['**/*.ts', '*.ts'],
		['*.{js,jsx}', '*.{js,jsx}'],
		['**/**/name', 'name'],
		['src/*.ts', undefined],
		['**/*', undefined],
		['*', undefined],
		['', undefined],
		['a\\b', undefined],
	])('turns %s into the name glob %s', (pattern, expected) => {
		expect(ripgrepNameGlobFor(pattern)).toBe(expected)
	})
})
