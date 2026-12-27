import { existsSync, rmSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
	hookOffKey,
	hooksOffPath,
	isHookOff,
	pluginHookOwner,
	setHookOff,
} from '../config/hooks-off.js'
import type { HookRow, HooksReport } from '../config/hooks-report.js'
import { type HooksHost, changeHook, hookFixed, hookMark, listedHookRows } from './hooks-flow.js'

/** What Space does on a row of `/hooks`, and which record each kind of row is written to. */

beforeEach(() => {
	rmSync(hooksOffPath(), { force: true })
})

function row(over: Partial<HookRow> = {}): HookRow {
	return {
		id: 'r',
		event: 'session_end',
		type: 'command',
		runs: 'echo hi',
		origin: { kind: 'config', scope: 'user', label: 'config.yaml' } as HookRow['origin'],
		state: 'runs',
		offKey: 'k',
		...over,
	}
}

const turnedOff = {
	state: 'off' as const,
	why: { code: 'turned-off' as const, text: 'You turned it off.' },
}

const approval = {
	key: 'folder-key',
	fingerprint: 'print',
	state: 'approved',
} as unknown as NonNullable<HookRow['approval']>

function host() {
	const calls: unknown[][] = []
	const made = {
		answer: vi.fn((...args: unknown[]) => calls.push(['answer', ...args])),
		apply: vi.fn((...args: unknown[]) => calls.push(['apply', ...args])),
	}
	return { calls, host: made as unknown as HooksHost }
}

describe('changing a hook from the list', () => {
	it("writes a person's own hook to the record of turned-off hooks, and takes it out again", () => {
		const t = host()
		const own = row()

		expect(changeHook(t.host, [own], own)).toBe(true)
		expect(isHookOff('k')).toBe(true)

		const off = row(turnedOff)
		expect(changeHook(t.host, [off], off)).toBe(true)
		expect(isHookOff('k')).toBe(false)
		expect(t.calls).toEqual([])
	})

	it('changes nothing on a managed hook, or one waiting for approval', () => {
		const t = host()
		const managed = row({ alwaysOn: true })
		const waiting = row({
			state: 'off',
			why: { code: 'needs-approval', text: 'Not approved yet.' } as HookRow['why'],
			approval: { ...approval, state: 'waiting' } as NonNullable<HookRow['approval']>,
		})

		expect(hookFixed(managed)).toBe('Managed (always on)')
		expect(hookMark(waiting)).toBe('[!]')
		expect(changeHook(t.host, [managed], managed)).toBe(false)
		expect(changeHook(t.host, [waiting], waiting)).toBe(false)
		expect(t.calls).toEqual([])
		expect(existsSync(hooksOffPath())).toBe(false)
	})

	it("answers a folder's hook in the approvals and holds it off the open session", () => {
		const t = host()
		const folder = row({ approval })

		expect(changeHook(t.host, [folder], folder)).toBe(true)

		expect(t.calls).toEqual([
			['answer', 'off', approval],
			['apply', 'k', true],
		])
		expect(existsSync(hooksOffPath())).toBe(false)
	})

	it("leaves the person's own copy running when the folder's copy of it is turned off", () => {
		const t = host()
		const folder = row({ approval })

		changeHook(t.host, [folder, row({ id: 'mine' })], folder)

		expect(t.calls).toEqual([
			['answer', 'off', approval],
			['apply', 'k', false],
		])
	})
})

describe('what a turned-off hook is kept by', () => {
	it('gives the same words their own switch for each file, skill, agent and installation', () => {
		const entry = { command: 'echo same' }
		const owners = [
			'config',
			'carried:skill a',
			'carried:skill b',
			'carried:agent a',
			pluginHookOwner({ installId: 'x', installScope: 'user' }),
			pluginHookOwner({ installId: 'x', installScope: 'project', projectPath: '/one' }),
			pluginHookOwner({ installId: 'x', installScope: 'project', projectPath: '/two' }),
		] as const

		const keys = owners.map((owner) => hookOffKey(owner, 'session_end', entry))

		expect(new Set(keys).size).toBe(owners.length)
	})
})

describe('the hooks of a plugin loaded for this session', () => {
	const entry = { command: 'echo plugin' }
	const view = { plugin: 'tryout', event: 'session_end', entry }
	const key = hookOffKey('plugin:tryout', 'session_end', entry)

	it('are listed as off once turned off', () => {
		const report = { hooks: [] } as unknown as HooksReport
		expect(listedHookRows(report, [view], new Set()).map((each) => each.state)).toEqual(['runs'])

		setHookOff(key, true)

		const [listed] = listedHookRows(report, [view], new Set([key]))
		expect(listed).toMatchObject({ offKey: key, state: 'off', why: { code: 'turned-off' } })
		expect(listed && hookMark(listed)).toBe('[ ]')
		expect(listed && hookFixed(listed)).toBeUndefined()
	})

	it('are not switched on by being turned on for one conversation when they are turned off', () => {
		const report = {
			hooks: [
				row({
					offKey: key,
					state: 'off',
					why: { code: 'plugin-disabled', text: 'The plugin is off.' } as HookRow['why'],
				}),
			],
		} as unknown as HooksReport

		expect(listedHookRows(report, [view], new Set()).map((each) => each.state)).toEqual(['runs'])
		expect(listedHookRows(report, [view], new Set([key]))).toMatchObject([turnedOff])
	})
})
