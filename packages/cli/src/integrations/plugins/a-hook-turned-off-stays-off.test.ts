import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { assembleHooks } from '../../config/hook-layers.js'
import { hookOffKey, hooksOffPath, setHookOff } from '../../config/hooks-off.js'
import type { HookEntry, HooksConfig } from '../../config/schema.js'
import { createCliPluginRuntime } from './runtime.js'

/**
 * A hook turned off from `/hooks` is off in the next session too, and nothing else is turned off
 * with it. The hooks here are real commands, each leaving a line when it runs.
 */

let root: string
let ran: string

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-hooks-off-')))
	ran = join(root, 'ran')
	mkdirSync(join(root, 'home'))
	mkdirSync(join(root, 'project'))
	vi.stubEnv('NAMZU_HOME', join(root, 'home'))
})

afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(root)
})

/** A generous limit: the outcome is whether the command ran, never how fast. */
const entry = (name: string): HookEntry => ({ command: `echo ${name} >> ran`, timeoutMs: 60_000 })

/** One session: started, told to run its `session_end` hooks, closed. Returns which ran, by name: they run side by side. */
async function session(
	hooks: HooksConfig,
	held: readonly string[] = [],
): Promise<readonly string[]> {
	writeFileSync(ran, '')
	const project = join(root, 'project')
	writeFileSync(join(project, 'ran'), '')
	const runtime = await createCliPluginRuntime(undefined, project, hooks)
	if (!runtime) throw new Error('no runtime')
	for (const key of held) runtime.holdHook(key, true)
	await runtime.manager.executeHooks('session_end', {
		sessionId: '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b' as never,
		endReason: 'exit',
	})
	await runtime.close()
	return readFileSync(join(project, 'ran'), 'utf8').split('\n').filter(Boolean).sort()
}

const key = (name: string) => hookOffKey('config', 'session_end', entry(name))

describe('a hook turned off', () => {
	const two: HooksConfig = { session_end: [entry('first'), entry('second')] }

	it('is passed over by the next session and runs again once turned on', async () => {
		expect(await session(two)).toEqual(['first', 'second'])

		setHookOff(key('first'), true)
		expect(await session(two)).toEqual(['second'])
		expect(await session(two)).toEqual(['second'])

		setHookOff(key('first'), false)
		expect(await session(two)).toEqual(['first', 'second'])
	})

	it('is another hook once its words change', async () => {
		setHookOff(key('first'), true)

		expect(await session({ session_end: [entry('first-edited')] })).toEqual(['first-edited'])
	})

	it('can be held off for the open session alone', async () => {
		expect(await session(two, [key('second')])).toEqual(['first'])
		expect(await session(two)).toEqual(['first', 'second'])
		expect(existsSync(hooksOffPath())).toBe(false)
	})

	it('is never one the organisation manages', async () => {
		const theirs = entry('managed')
		const { hooks } = assembleHooks(
			[{ label: 'managed.yaml', managed: true, hooks: { session_end: [theirs] } }],
			{ disableHooks: false, managedOnly: false },
		)
		setHookOff(hookOffKey('config', 'session_end', theirs), true)

		expect(await session(hooks as HooksConfig)).toEqual(['managed'])
	})

	it('runs, and is said to, when the record cannot be read', async () => {
		writeFileSync(hooksOffPath(), 'not json')

		const runtime = await createCliPluginRuntime(undefined, join(root, 'project'), two)
		expect(runtime?.takePluginHookWarnings().join('\n')).toContain('so they run')
		await runtime?.close()
		expect(await session(two)).toEqual(['first', 'second'])
		// Nothing writes over a record it could not read.
		expect(() => setHookOff(key('first'), true)).toThrow()
		expect(readFileSync(hooksOffPath(), 'utf8')).toBe('not json')
	})

	it('stays off when the record stops reading during the run', async () => {
		setHookOff(key('first'), true)
		expect(await session(two)).toEqual(['second'])

		writeFileSync(hooksOffPath(), 'half a fi')

		expect(await session(two)).toEqual(['second'])
	})
})
