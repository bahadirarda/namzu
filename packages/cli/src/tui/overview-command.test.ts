import { describe, expect, it } from 'vitest'

import type { TeamMemberView } from '../integrations/teams/view.js'
import {
	OVERVIEW_USAGE,
	overviewProjectOf,
	overviewThreadLines,
	parseOverviewCommand,
} from './overview-command.js'
import { CLI_LOCAL_COMMANDS, type SlashContext, listedCommands } from './slashCommands.js'

const member = (name: string, state: TeamMemberView['state']): TeamMemberView => ({
	name,
	viewId: `v-${name}`,
	state,
	color: 'blue',
	since: 0,
})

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

	it('lists the threads with their state, and says so when there are none', () => {
		expect(overviewThreadLines([], 0)).toEqual([
			'No threads yet. Ask for some work and it will show up here.',
		])
		const lines = overviewThreadLines([member('a', 'working'), member('longer', 'idle')], 0)
		expect(lines[0]).toMatch(/^a {7}working/u)
		expect(lines[1]).toMatch(/^longer {2}/u)
	})

	it('is in the menu only while the setting is on, and refuses to run while it is off', () => {
		const ctx = (on: boolean) => ({ coordinatorOn: () => on }) as unknown as SlashContext
		const names = (on: boolean) => listedCommands(CLI_LOCAL_COMMANDS, ctx(on)).map((c) => c.name)
		expect(names(true)).toContain('overview')
		expect(names(false)).not.toContain('overview')
		const command = CLI_LOCAL_COMMANDS.find((c) => c.name === 'overview')
		expect(command?.unavailable?.(ctx(false))).toContain('Experimental')
		expect(command?.unavailable?.(ctx(true))).toBeUndefined()
	})
})
