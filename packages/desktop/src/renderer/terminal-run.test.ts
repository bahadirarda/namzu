import { describe, expect, it, vi } from 'vitest'
import type { TerminalAttachView } from '../shared/terminal-view.js'
import { TerminalSession, type TerminalSessionApi } from './terminal-session.js'

// The host's answers and the program's output are given by hand: nothing here waits on a clock.

type Event = Parameters<Parameters<TerminalSessionApi['onTerminalEvent']>[0]>[0]

async function session(writer = true) {
	let answer!: (view: TerminalAttachView) => void
	let emit!: (event: Event) => void
	const write = vi.fn((_tab: string, _viewer: string, _data: string) => Promise.resolve())
	const created = new TerminalSession(
		{
			attachTerminal: () =>
				new Promise<TerminalAttachView>((resolve) => {
					answer = resolve
				}),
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
	const settle = async () => {
		for (let turn = 0; turn < 5; turn++) await Promise.resolve()
	}
	let offset = 0
	return {
		created,
		typed: () => write.mock.calls.map((call) => call[2]),
		attached: async () => {
			answer({
				mode: 'replay',
				screen: '',
				data: '',
				start: 0,
				end: 0,
				writer,
				truncated: false,
				status: 'running',
			})
			await settle()
		},
		prints: async (data: string) => {
			emit({ tabId: 'tab-1', kind: 'data', offset, data } as Event)
			offset += data.length
			await settle()
		},
		ends: async () => {
			emit({ tabId: 'tab-1', kind: 'exit', exitCode: 0 } as unknown as Event)
			await settle()
		},
		settle,
	}
}

describe('a line run in a new terminal', () => {
	it('waits for the program to print, and is typed exactly once', async () => {
		const view = await session()
		view.created.run('pnpm test')
		await view.attached()
		expect(view.typed()).toEqual([])
		await view.prints('$ ')
		await view.prints('more')
		await view.prints('$ ')
		expect(view.typed()).toEqual(['pnpm test\r'])
		view.created.dispose()
	})

	it('is not typed into what the person has started typing', async () => {
		const view = await session()
		view.created.run('rm -r build')
		await view.attached()
		view.created.term.input('ls')
		await view.prints('$ ')
		expect(view.typed()).toEqual(['ls'])
		view.created.dispose()
	})

	it('is never typed where the terminal ended first', async () => {
		const view = await session()
		view.created.run('rm -r build')
		await view.attached()
		await view.ends()
		await view.prints('$ ')
		expect(view.typed()).toEqual([])
		view.created.dispose()
	})

	it('is not typed by a view that does not hold the keyboard', async () => {
		const view = await session(false)
		view.created.run('rm -r build')
		await view.attached()
		await view.prints('$ ')
		expect(view.typed()).toEqual([])
		view.created.dispose()
	})
})
