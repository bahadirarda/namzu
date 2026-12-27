/**
 * `/add dir` can remember the folder for the project, and `/permissions dirs` takes it back:
 * from the running conversation and from the project's local settings.
 */

import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	realpathSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { render } from 'ink-testing-library'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { createSessionDirectories } from '../../context/directories.js'
import type { Preferences } from '../../integrations/providers/index.js'
import { trustDir } from '../../integrations/trust/store.js'
import { fakeAgentSession } from '../__fixtures__/agent-session.js'

const PREFS: Preferences = { version: 3, providers: [{ id: 'openai' }], subagents: { active: [] } }
const live = vi.hoisted(() => ({ cwd: '', folders: [] as string[] }))

vi.mock('../../integrations/updates.js', () => ({ checkUpdates: async () => [] }))
vi.mock('../agent.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../agent.js')>()),
	probeAgentSession: async () => ({ preferences: PREFS, needsRepickReason: null, detected: [] }),
	createAgentSession: async () =>
		fakeAgentSession({ directories: createSessionDirectories(live.cwd, live.folders) }),
}))

const { App } = await import('../App.js')

const roots: string[] = []
const mounted: { unmount: () => void }[] = []
const homeBefore = process.env.NAMZU_HOME

afterEach(() => {
	for (const harness of mounted.splice(0)) harness.unmount()
	process.env.NAMZU_HOME = homeBefore
	live.folders.length = 0
	for (const root of roots.splice(0)) removeTempDir(root)
})

const flat = (frame: string | undefined) => (frame ?? '').replace(/\s+/g, ' ')

async function open() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-remember-folder-')))
	roots.push(root)
	const home = join(root, 'home')
	const cwd = join(root, 'project')
	const shared = join(root, 'shared')
	for (const dir of [home, cwd, shared]) mkdirSync(dir)
	process.env.NAMZU_HOME = home
	live.cwd = cwd
	trustDir(cwd)
	const harness = render(<App ctx={{ cwd, version: '0.0.0-test' }} />)
	mounted.push(harness)
	const shows = (text: string) =>
		vi.waitFor(() => expect(flat(harness.lastFrame())).toContain(text))
	const press = async (input: string) => {
		// A question that has just been drawn reads keys a turn of the loop later.
		for (let turn = 0; turn < 10; turn++)
			await new Promise<void>((resolve) => setImmediate(resolve))
		const before = harness.frames.length
		harness.stdin.write(input)
		// Ink handles the key and draws on the next turns of the loop.
		for (let turn = 0; turn < 20 && harness.frames.length === before; turn++)
			await new Promise<void>((resolve) => setImmediate(resolve))
	}
	const settings = join(cwd, '.namzu', 'settings.local.json')
	const saved = () =>
		existsSync(settings)
			? (JSON.parse(readFileSync(settings, 'utf8')) as { additionalDirectories?: string[] })
					.additionalDirectories
			: undefined
	/** What the conversations have saved to bring back on a resume. */
	const conversationSaved = (): string[] =>
		(readdirSync(home, { recursive: true }) as string[])
			.filter((name) => name.endsWith('added-folders.json'))
			.flatMap(
				(name) =>
					(JSON.parse(readFileSync(join(home, name), 'utf8')) as { folders: string[] }).folders,
			)
	await shows('Type a message')
	return { harness, shows, press, shared, saved, conversationSaved }
}

describe('a folder added with /add dir', () => {
	it('is remembered when the person says so, and /permissions dirs takes it back', async () => {
		const { shows, press, shared, saved } = await open()
		await press(`/add dir ${shared}`)
		await shows('/add dir')
		await press('\r')
		await shows('Yes, and remember for this project')
		// The digit only moves there: keeping it for later takes Enter.
		await press('2')
		expect(live.folders).toEqual([])
		await press('\r')
		await shows('Remembered for this project')
		expect(saved()).toEqual([shared])
		expect(live.folders).toEqual([shared])

		await press('/permissions dirs')
		await shows('/permissions dirs')
		await press('\r')
		await shows('Folders the file tools can reach')
		await press('\u001b[B')
		await press('\r')
		await shows('Remove this folder?')
		// The first choice keeps it.
		await press('\r')
		await shows('Folders the file tools can reach')
		expect(live.folders).toEqual([shared])

		await press('\r')
		await shows('Remove this folder?')
		await press('\u001b[B')
		await press('\r')
		await shows('the file tools no longer reach')
		expect(live.folders).toEqual([])
		expect(saved()).toBeUndefined()
	})

	it('is not saved on a plain yes', async () => {
		const { shows, press, shared, saved } = await open()
		await press(`/add dir ${shared}`)
		await shows('/add dir')
		await press('\r')
		await shows('Yes, and remember for this project')
		await press('\r')
		await shows(`Added ${shared}`)
		expect(live.folders).toEqual([shared])
		expect(saved()).toBeUndefined()
	})

	it('is taken out of what a saved conversation brings back', async () => {
		const { shows, press, shared, conversationSaved } = await open()
		// A conversation is written once something was said in it.
		await press('hello')
		await press('\r')
		await shows('hello')
		await press(`/add dir ${shared}`)
		await shows('/add dir')
		await press('\r')
		await shows('Yes, and remember for this project')
		await press('\r')
		await vi.waitFor(() => expect(conversationSaved()).toEqual([shared]))

		await press('/permissions dirs')
		await shows('/permissions dirs')
		await press('\r')
		await shows('Folders the file tools can reach')
		await press('\u001b[B')
		await press('\r')
		await shows('Remove this folder?')
		await press('\u001b[B')
		await press('\r')
		await shows('the file tools no longer reach')
		expect(conversationSaved()).toEqual([])
	})

	it('is not kept a second time with the conversation when the project remembers it', async () => {
		const { shows, press, shared, saved, conversationSaved } = await open()
		await press('hello')
		await press('\r')
		await shows('hello')
		await press(`/add dir ${shared}`)
		await shows('/add dir')
		await press('\r')
		await shows('Yes, and remember for this project')
		await press('2')
		await press('\r')
		await shows(`Added ${shared}`)
		expect(saved()).toEqual([shared])
		expect(conversationSaved()).toEqual([])
	})
})
