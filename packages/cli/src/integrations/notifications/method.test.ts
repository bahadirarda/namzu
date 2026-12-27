import { describe, expect, it, vi } from 'vitest'

import { resolveNotificationMethod } from './method.js'
import { writeAgentTerminalNotification, writeTerminalNotification } from './terminal.js'

describe('the automatic notification method', () => {
	it.each([
		[{ TERM_PROGRAM: 'ghostty' }, 'ghostty'],
		[{ TERM: 'xterm-ghostty' }, 'ghostty'],
		[{ TERM: 'xterm-kitty' }, 'kitty'],
		[{ KITTY_WINDOW_ID: '1' }, 'kitty'],
		[{ TERM_PROGRAM: 'iTerm.app' }, 'osc9'],
		[{ TERM_PROGRAM: 'WezTerm' }, 'osc9'],
		[{ TERM_PROGRAM: 'WarpTerminal' }, 'osc9'],
		[{ ITERM_SESSION_ID: 'w0t0p0' }, 'osc9'],
		[{ TERM_PROGRAM: 'Apple_Terminal' }, 'bel'],
		[{ TERM_PROGRAM: 'vscode' }, 'bel'],
		[{ WT_SESSION: 'guid', TERM: 'xterm-256color' }, 'bel'],
		[{ VTE_VERSION: '7600' }, 'bel'],
		[{ TERM: 'xterm-256color' }, 'bel'],
		[{}, 'bel'],
	])('resolves %o to %s', (env, method) => {
		expect(resolveNotificationMethod('auto', env)).toEqual({ method, passthrough: false })
	})

	it('lets TERM_PROGRAM decide over what an outer terminal left behind', () => {
		expect(
			resolveNotificationMethod('auto', { TERM_PROGRAM: 'vscode', ITERM_SESSION_ID: 'w0' }).method,
		).toBe('bel')
	})

	it('reads the terminal outside tmux and wraps the request for it', () => {
		const env = { TERM_PROGRAM: 'tmux', TMUX: '/tmp/t,1,0', GHOSTTY_RESOURCES_DIR: '/g' }
		const write = vi.fn()
		writeTerminalNotification({ kind: 'idle-prompt' }, 'auto', { isTTY: true, write, env })
		expect(write).toHaveBeenCalledWith(
			'\x1bPtmux;\x1b\x1b]777;notify;Namzu;waiting for your input\x07\x1b\\',
		)
	})

	it('rings an unwrapped bell inside tmux where the terminal shows no notice', () => {
		const write = vi.fn()
		writeAgentTerminalNotification('done', 'auto', {
			isTTY: true,
			write,
			env: { TERM_PROGRAM: 'tmux', TMUX: '/tmp/t,1,0' },
		})
		expect(write).toHaveBeenCalledWith('\x07')
	})

	it('sends a named method as it is, inside tmux too', () => {
		const write = vi.fn()
		writeTerminalNotification({ kind: 'idle-prompt' }, 'osc9', {
			isTTY: true,
			write,
			env: { TMUX: '/tmp/t,1,0', TERM_PROGRAM: 'Apple_Terminal' },
		})
		expect(write).toHaveBeenCalledWith('\x1b]9;Namzu: waiting for your input\x07')
	})
})
