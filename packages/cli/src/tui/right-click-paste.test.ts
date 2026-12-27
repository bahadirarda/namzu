import { describe, expect, it, vi } from 'vitest'

import {
	type PasteTerminal,
	createPendingPaste,
	queryWindowsHost,
	rightClickPasteState,
} from './right-click-paste.js'

const terminal = (over: Partial<PasteTerminal> = {}): PasteTerminal => ({
	platform: 'linux',
	env: {},
	wsl: false,
	fullscreen: true,
	reports: true,
	...over,
})

describe('whether a right click pastes', () => {
	it('does on Windows and Linux without being asked, and on a Mac only when asked', () => {
		for (const platform of ['win32', 'linux'] as const)
			expect(rightClickPasteState(undefined, terminal({ platform }))).toEqual({ on: true })
		expect(rightClickPasteState('auto', terminal({ platform: 'darwin' }))).toEqual({ on: false })
		expect(rightClickPasteState('on', terminal({ platform: 'darwin' }))).toEqual({ on: true })
	})

	it('never does when it is off', () => {
		expect(rightClickPasteState('off', terminal({ platform: 'win32' }))).toEqual({ on: false })
	})

	it.each([
		['outside the full-screen view', { fullscreen: false }],
		['with mouse reporting off', { reports: false }],
		['over SSH', { env: { SSH_CONNECTION: '1 2 3 4' } }],
		['in the VS Code terminal', { env: { TERM_PROGRAM: 'vscode' } }],
		['in VS Code around WSL', { wsl: true, windowsHost: 'vscode' as const }],
		['on Android', { platform: 'android' as const }],
	])('stays out %s, whatever is asked for', (_where, over) => {
		for (const setting of ['auto', 'on'] as const) {
			const state = rightClickPasteState(setting, terminal(over))
			expect(state.on).toBe(false)
			expect(state.unavailable).toBeTruthy()
		}
	})

	it('waits to know the Windows terminal around WSL before doing it by itself', () => {
		const unknown = terminal({ wsl: true })
		expect(rightClickPasteState('auto', unknown).on).toBe(false)
		expect(rightClickPasteState('auto', unknown).unavailable).toContain('unknown')
		expect(rightClickPasteState('on', unknown)).toEqual({ on: true })
		expect(rightClickPasteState('auto', terminal({ wsl: true, env: { WT_SESSION: 'x' } }))).toEqual(
			{
				on: true,
			},
		)
		expect(rightClickPasteState('auto', terminal({ wsl: true, windowsHost: 'other' }))).toEqual({
			on: true,
		})
	})

	it.each([
		[{ code: 0, out: 'TERM_PROGRAM=vscode\r\n' }, 'vscode'],
		[{ code: 0, out: 'TERM_PROGRAM=Other\r\n' }, 'other'],
		[{ code: 1, out: '' }, 'other'],
		[{ code: 9, out: '' }, 'unknown'],
		[{ code: null, out: '', spawnFailed: true }, 'unknown'],
		[{ code: null, out: '', timedOut: true }, 'unknown'],
	])('reads what Windows answers: %o is %s', async (answer, host) => {
		const run = vi.fn(async () => ({
			code: answer.code,
			stdout: Buffer.from(answer.out),
			timedOut: 'timedOut' in answer,
			spawnFailed: 'spawnFailed' in answer,
		}))
		expect(await queryWindowsHost(run)).toBe(host)
	})
})

describe('a paste on its way', () => {
	const gate = () => {
		let answer: (text: string) => void = () => {}
		const read = vi.fn(
			() =>
				new Promise<{ kind: 'text'; text: string }>((resolve) => {
					answer = (text) => resolve({ kind: 'text', text })
				}),
		)
		return { read, answer: (text: string) => answer(text) }
	}

	it('reads once however often it is clicked, and hands the text over', async () => {
		const paste = createPendingPaste()
		const { read, answer } = gate()
		const applied: string[] = []
		paste.start(
			read,
			(text) => applied.push(text),
			() => {},
		)
		paste.start(
			read,
			(text) => applied.push(text),
			() => {},
		)
		expect(read).toHaveBeenCalledTimes(1)
		expect(paste.pending()).toBe(true)
		answer('copied')
		await vi.waitFor(() => expect(applied).toEqual(['copied']))
		expect(paste.pending()).toBe(false)
	})

	it('drops what arrives after it was cancelled', async () => {
		const paste = createPendingPaste()
		const { read, answer } = gate()
		const applied: string[] = []
		paste.start(
			read,
			(text) => applied.push(text),
			() => {},
		)
		paste.cancel()
		expect(paste.pending()).toBe(false)
		answer('late')
		await Promise.resolve()
		await Promise.resolve()
		expect(applied).toEqual([])
	})

	it('says nothing for an empty clipboard and reports one that cannot be read', async () => {
		const paste = createPendingPaste()
		const applied: string[] = []
		const failed = vi.fn()
		paste.start(
			async () => ({ kind: 'empty' }),
			(text) => applied.push(text),
			failed,
		)
		await vi.waitFor(() => expect(paste.pending()).toBe(false))
		expect(failed).not.toHaveBeenCalled()
		paste.start(
			async () => ({ kind: 'failed' }),
			(text) => applied.push(text),
			failed,
		)
		await vi.waitFor(() => expect(failed).toHaveBeenCalledTimes(1))
		expect(applied).toEqual([])
	})
})
