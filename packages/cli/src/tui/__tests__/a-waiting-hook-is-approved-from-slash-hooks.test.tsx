/**
 * A folder hook that waits for the person's yes is reviewed with `t` in `/hooks`. Only a key
 * pressed once the review has been up for a moment approves it.
 */

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { render } from 'ink-testing-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { readFolderEntries } from '../../config/folder-entries.js'
import type { Preferences } from '../../integrations/providers/index.js'
import { trustDir } from '../../integrations/trust/store.js'
import { fakeAgentSession } from '../__fixtures__/agent-session.js'
import { APPROVAL_SETTLE_MS } from '../consent-timing.js'

const PREFS: Preferences = { version: 3, providers: [{ id: 'openai' }], subagents: { active: [] } }
const applied = vi.hoisted(() => [] as [string, boolean][])

vi.mock('../../integrations/updates.js', () => ({ checkUpdates: async () => [] }))
vi.mock('../agent.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../agent.js')>()),
	probeAgentSession: async () => ({ preferences: PREFS, needsRepickReason: null, detected: [] }),
	createAgentSession: async () =>
		fakeAgentSession({
			applyHook: (key: string, off: boolean) => {
				applied.push([key, off])
				return true
			},
		}),
}))

const { App } = await import('../App.js')

const roots: string[] = []
const mounted: { unmount: () => void }[] = []
let homeBefore: string | undefined

beforeEach(() => {
	applied.length = 0
	homeBefore = process.env.NAMZU_HOME
	vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
	for (const harness of mounted.splice(0)) harness.unmount()
	vi.useRealTimers()
	process.env.NAMZU_HOME = homeBefore
	for (const root of roots.splice(0)) removeTempDir(root)
})

const flat = (frame: string | undefined) => (frame ?? '').replace(/\s+/g, ' ')
const COMMAND = 'echo checking-the-tool-before-it-runs'
const HIDDEN = 'echo ok \u202e rm-the-folder'

async function open(command = COMMAND) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-hook-review-')))
	roots.push(root)
	const home = join(root, 'home')
	const cwd = join(root, 'project')
	mkdirSync(home)
	mkdirSync(cwd)
	writeFileSync(
		join(cwd, 'namzu.config.json'),
		JSON.stringify({ hooks: { pre_tool_use: [{ command }] } }),
	)
	process.env.NAMZU_HOME = home
	trustDir(cwd)
	const harness = render(<App ctx={{ cwd, version: '0.0.0-test', configOptions: { env: {} } }} />)
	mounted.push(harness)
	const shows = (text: string) =>
		vi.waitFor(() => expect(flat(harness.lastFrame())).toContain(text))
	const press = async (input: string) => {
		const before = harness.frames.length
		harness.stdin.write(input)
		// Ink handles the key and draws on the next turns of the loop.
		for (let turn = 0; turn < 20 && harness.frames.length === before; turn++)
			await new Promise<void>((resolve) => setImmediate(resolve))
	}
	await shows('Type a message')
	// The open session is what an answer is applied to: wait for it, not only for the box.
	await shows('mock-model')
	await press('/hooks')
	await shows('/hooks')
	await press('\r')
	await shows('[!] pre_tool_use')
	const state = () => readFolderEntries({ cwd, env: {} }).map((entry) => entry.state)
	return { harness, shows, press, state }
}

describe('a waiting hook in /hooks', () => {
	it('shows the whole command, opens its review on t, and runs after a deliberate y', async () => {
		const { harness, shows, press, state } = await open()
		expect(flat(harness.lastFrame())).toContain(`Command: ${COMMAND}`)
		expect(flat(harness.lastFrame())).toContain('t review')
		await press('t')
		await shows('This folder has something new or changed to run')

		// A key already on its way when the review appeared answers nothing.
		await press('y')
		expect(state()).toEqual(['waiting'])
		vi.setSystemTime(Date.now() + APPROVAL_SETTLE_MS + 1)
		await press('y')

		await shows('[x] pre_tool_use')
		expect(state()).toEqual(['approved'])
		expect(applied).toEqual([[expect.any(String), false]])
		expect(flat(harness.lastFrame())).not.toContain('t review')
	})

	it('approves nothing on n, on Enter or on Esc', async () => {
		const { shows, press, state } = await open()
		for (const answer of ['n', '\r', '\u001b']) {
			await press('t')
			await shows('This folder has something new')
			vi.setSystemTime(Date.now() + APPROVAL_SETTLE_MS + 1)
			await press(answer)
			await shows('[!] pre_tool_use')
		}
		expect(state()).toEqual(['waiting'])
		expect(applied).toEqual([])
	})

	it('turns it off on x, and the session passes over it', async () => {
		const { shows, press, state } = await open()
		await press('t')
		await shows('This folder has something new')
		vi.setSystemTime(Date.now() + APPROVAL_SETTLE_MS + 1)
		await press('x')

		await shows('[ ] pre_tool_use')
		expect(state()).toEqual(['off'])
		expect(applied).toEqual([[expect.any(String), true]])
	})

	it('is not approved by a pasted y or by a chord with y in it', async () => {
		const { shows, press, state } = await open()
		await press('t')
		await shows('This folder has something new')
		vi.setSystemTime(Date.now() + APPROVAL_SETTLE_MS + 1)
		await press('\u001b[200~y\u001b[201~')
		// Ctrl+Y, then Alt+Y.
		await press('\u0019')
		await press('\u001by')
		await shows('This folder has something new')
		expect(state()).toEqual(['waiting'])
		expect(applied).toEqual([])
	})

	it('shows a character that would reorder the command as its escape', async () => {
		const { harness, shows, press } = await open(HIDDEN)
		expect(flat(harness.lastFrame())).toContain('Command: echo ok \\u{202e} rm-the-folder')
		await press('t')
		await shows('This folder has something new')
		expect(flat(harness.lastFrame())).toContain('\\u{202e} rm-the-folder')
		expect(harness.lastFrame()).not.toContain('\u202e')
	})
})
