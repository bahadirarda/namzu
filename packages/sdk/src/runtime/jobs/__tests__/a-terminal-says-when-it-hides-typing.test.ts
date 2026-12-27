import { describe, expect, it, vi } from 'vitest'

import { terminalMode } from '../terminal-command.js'

/**
 * A password prompt reads whole lines with the echo off, in any language. A
 * program that reads key by key turns the echo off too and is not one.
 */

const stty = vi.hoisted(() => ({ settings: '' }))

vi.mock('node:child_process', async (actual) => ({
	...(await actual<typeof import('node:child_process')>()),
	execFile: (
		_program: string,
		_args: readonly string[],
		_options: unknown,
		done: (error: Error | null, stdout: string) => void,
	) => done(null, stty.settings),
}))

describe('how a terminal is reading', () => {
	it.each([
		['lflags: icanon isig iexten -echo echoe;', { lines: true, hidden: true }],
		['lflags: icanon isig iexten echo echoe;', { lines: true, hidden: false }],
		['lflags: -icanon isig iexten -echo echoe;', { lines: false, hidden: false }],
	])('reads %s', async (settings, expected) => {
		stty.settings = settings

		await expect(terminalMode('/dev/ttys999', 'darwin')).resolves.toEqual(expected)
	})
})
