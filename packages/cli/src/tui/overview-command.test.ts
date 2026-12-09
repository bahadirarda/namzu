import { describe, expect, it } from 'vitest'

import type { ThreadView } from '../integrations/threads/controller.js'
import {
	OVERVIEW_USAGE,
	overviewProjectOf,
	overviewThreadLines,
	parseOverviewCommand,
} from './overview-command.js'
import { CLI_LOCAL_COMMANDS, type SlashContext, listedCommands } from './slashCommands.js'

describe('/overview', () => {
	it('reads keywords, never flags', () => {
		expect(parseOverviewCommand('')).toEqual({ kind: 'become' })
		expect(parseOverviewCommand('threads')).toEqual({ kind: 'threads' })
		expect(parseOverviewCommand('stop fix-footer')).toEqual({ kind: 'stop', name: 'fix-footer' })
		expect(parseOverviewCommand('--threads')).toEqual({ kind: 'usage', text: OVERVIEW_USAGE })
		expect(parseOverviewCommand('stop')).toEqual({ kind: 'usage', text: OVERVIEW_USAGE })
	})

	it('gives a folder the same project id every time, and a name from the folder', () => {
		expect(overviewProjectOf('/work/site')).toEqual(overviewProjectOf('/work/site'))
		expect(overviewProjectOf('/work/site').id).not.toBe(overviewProjectOf('/work/other').id)
		expect(overviewProjectOf('/work/site').name).toBe('site')
	})

	it('lists threads, not other teammates, with what each waits for and what it used', () => {
		expect(overviewThreadLines([])).toEqual([
			'No threads yet. Ask for some work and it will show up here.',
		])
		const view = (
			name: string,
			state: ThreadView['state'],
			note?: string,
			tokens = 0,
		): ThreadView => ({
			name,
			title: name,
			projectId: 'p',
			state,
			...(note ? { note } : {}),
			startedAt: 0,
			paths: [],
			after: [],
			worktree: false,
			usage: { tokens, costUsd: tokens > 0 ? 0.5 : 0, turns: 1 },
			followsHelper: true,
		})
		const lines = overviewThreadLines([
			view('a', 'working', undefined, 12_000),
			view('longer', 'queued', 'Waiting for a to finish'),
		])
		expect(lines[0]).toBe('a       working  (12k tokens, $0.50)')
		expect(lines[1]).toBe('longer  Waiting for a to finish')
	})

	it('reads pause, resume and restart as keywords too', () => {
		expect(parseOverviewCommand('pause a')).toEqual({ kind: 'pause', name: 'a' })
		expect(parseOverviewCommand('resume a')).toEqual({ kind: 'resume', name: 'a' })
		expect(parseOverviewCommand('restart a')).toEqual({ kind: 'restart', name: 'a' })
		expect(parseOverviewCommand('restart')).toEqual({ kind: 'usage', text: OVERVIEW_USAGE })
	})

	it('is in the menu only while the setting is on, and refuses to run while it is off', () => {
		const ctx = (on: boolean) => ({ coordinatorOn: () => on }) as unknown as SlashContext
		const names = (on: boolean) => listedCommands(CLI_LOCAL_COMMANDS, ctx(on)).map((c) => c.name)
		expect(names(true)).toContain('overview')
		expect(names(false)).not.toContain('overview')
		const command = CLI_LOCAL_COMMANDS.find((c) => c.name === 'overview')
		expect(command?.unavailable?.(ctx(false))).toContain('under Projects')
		expect(command?.unavailable?.(ctx(true))).toBeUndefined()
	})
})
