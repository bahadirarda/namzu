import { describe, expect, it, vi } from 'vitest'
import { commandMark } from '../shared/command-marks.js'
import type { TerminalAttachView, TerminalEvent } from '../shared/terminal-view.js'
import type { CommandProgress } from './command-runs.js'
import { TerminalSession } from './terminal-session.js'

// The host's answers and the program's output are given by hand, and the emulator says when it has
// read them: nothing here waits on a clock.

const mark = (edge: 'begin' | 'end', of = 'aaaa') => `\u001b]${commandMark(of, edge)}\u0007`

function session(
	answer: Partial<TerminalAttachView> = {},
	options: { fail?: boolean; tail?: string } = {},
) {
	let emit!: (event: TerminalEvent) => void
	const write = vi.fn((_tab: string, _viewer: string, _data: string) => Promise.resolve())
	const attach = vi.fn(async (_tab: string, _viewer: string, asked?: object) => {
		if (options.fail) throw new Error('gone')
		const replayed = asked && 'fromOffset' in asked
		// Asked with the keyboard, the host answers `answer`; asked without it, for the last stretch, `tail`.
		if (options.tail !== undefined && replayed && !('writer' in asked))
			return {
				mode: 'replay',
				screen: '',
				start: 0,
				data: options.tail,
				end: 0,
				writer: true,
				truncated: false,
				status: 'running',
			} satisfies TerminalAttachView
		const data = replayed ? (answer.data ?? '') : ''
		return {
			mode: 'replay',
			screen: '',
			start: 0,
			writer: true,
			truncated: false,
			status: 'running',
			cols: 80,
			rows: 24,
			...answer,
			data,
			end: data.length,
		} satisfies TerminalAttachView
	})
	const created = new TerminalSession(
		{
			attachTerminal: attach,
			detachTerminal: () => Promise.resolve(),
			writeTerminal: write,
			resizeTerminal: () => Promise.resolve(),
			onTerminalEvent: (listener) => {
				emit = listener
				return () => undefined
			},
		},
		'tab-1',
		{ theme: {}, fontFamily: 'monospace', fontSize: 13, mac: false, onFind: () => undefined },
	)
	const said: CommandProgress[] = []
	/** Resolves once the emulator has read everything given to it. */
	const read = async () => {
		for (let turn = 0; turn < 5; turn++) await Promise.resolve()
		await new Promise<void>((resolve) => created.term.write('', resolve))
	}
	let offset = answer.data?.length ?? 0
	return {
		created,
		attach,
		typed: () => write.mock.calls.map((call) => call[2]),
		follow: async () => {
			created.follow('aaaa', (progress) => said.push(progress))
			await read()
		},
		prints: async (data: string) => {
			emit({ tabId: 'tab-1', kind: 'data', offset, data })
			offset += data.length
			await read()
		},
		ends: async (exitCode?: number) => {
			emit({ tabId: 'tab-1', kind: 'exit', ...(exitCode === undefined ? {} : { exitCode }) })
			await read()
		},
		now: () => Object.assign({ running: true, output: '' }, ...said) as CommandProgress,
	}
}

describe('the output of a line run in a new terminal', () => {
	it('is what the terminal drew between the shell’s two marks', async () => {
		const view = session({ data: `$ make\r\n${mark('begin')}building\r\n` })
		await view.follow()
		expect(view.attach).toHaveBeenLastCalledWith('tab-1', expect.any(String), {
			fromOffset: 0,
			writer: true,
		})
		expect(view.now()).toEqual({ running: true, output: 'building' })
		await view.prints(`\u001b[31mtwo\u001b[0m\r\n10%\r100%\r\n${mark('end')}$ `)
		expect(view.now()).toEqual({ running: false, output: 'building\ntwo\n100%' })
		await view.prints('next command\r\n')
		expect(view.now().output).toBe('building\ntwo\n100%')
		view.created.dispose()
	})

	it('keeps a line wider than the terminal in one piece, and no other run’s mark ends it', async () => {
		const long = 'x'.repeat(100)
		const view = session()
		await view.follow()
		await view.prints(`${mark('begin')}${long}\r\n${mark('end', 'bbbb')}`)
		expect(view.now()).toEqual({ running: true, output: long })
		view.created.dispose()
	})

	it('ends with the shell, and says so where the host did not', async () => {
		const left = session()
		await left.follow()
		await left.prints(`${mark('begin')}bye\r\n`)
		await left.ends(0)
		expect(left.now()).toEqual({ running: false, output: 'bye' })
		const gone = session()
		await gone.follow()
		await gone.ends()
		expect(gone.now()).toEqual({ running: false, output: '', lost: true })
		const failed = session({}, { fail: true })
		await failed.follow()
		expect(failed.now()).toEqual({ running: false, output: '', lost: true })
		for (const view of [left, gone, failed]) view.created.dispose()
	})

	it('ends when its tab is closed, with nothing left to open', async () => {
		const view = session()
		await view.follow()
		await view.prints(`${mark('begin')}serving\r\n`)
		view.created.dispose()
		expect(view.now()).toEqual({ running: false, output: 'serving', closed: true })
	})

	it('is read from the first row again after the program resets the terminal', async () => {
		const view = session()
		await view.follow()
		await view.prints(`one\r\ntwo\r\nthree\r\n${mark('begin')}`)
		await view.prints('\u001bcfirst\r\nsecond\r\n')
		expect(view.now()).toEqual({ running: true, output: 'first\nsecond' })
		view.created.dispose()
	})

	it('ends where its end mark was printed before a picture of the screen was taken', async () => {
		// More was printed than the host replays, so the first answer is a picture, which keeps no marks.
		const ended = session(
			{ mode: 'snapshot', screen: 'built\r\n$ ' },
			{ tail: `built\r\n${mark('end')}$ ` },
		)
		await ended.follow()
		expect(ended.now()).toEqual({ running: false, output: 'built\n$ ' })
		await ended.prints('secret\r\n')
		expect(ended.now().output).toBe('built\n$ ')
		const going = session(
			{ mode: 'snapshot', screen: 'building\r\n' },
			{ tail: `building\r\n${mark('end', 'bbbb')}` },
		)
		await going.follow()
		expect(going.now()).toEqual({ running: true, output: 'building' })
		await going.prints(`done\r\n${mark('end')}`)
		expect(going.now()).toEqual({ running: false, output: 'building\ndone' })
		for (const view of [ended, going]) view.created.dispose()
	})

	it('is interrupted as Ctrl+C typed in the terminal is', async () => {
		const view = session()
		await view.follow()
		await view.prints(`${mark('begin')}serving\r\n`)
		view.created.interrupt()
		await view.prints('^C')
		expect(view.typed()).toEqual(['\u0003'])
		view.created.dispose()
	})

	it('is interrupted when it begins, where Stop came while its shell was starting', async () => {
		const view = session()
		await view.follow()
		view.created.interrupt()
		await view.prints('$ serve\r\n')
		expect(view.typed()).toEqual([])
		await view.prints(mark('begin'))
		expect(view.typed()).toEqual(['\u0003'])
		view.created.dispose()
	})

	it('is interrupted at once by a second Stop, where its shell never gets to the line', async () => {
		const view = session()
		await view.follow()
		view.created.interrupt()
		view.created.interrupt()
		await view.prints('a question from a start-up script: ')
		expect(view.typed()).toEqual(['\u0003'])
		view.created.dispose()
	})
})
