/**
 * `/effort`, its chooser, `--effort` and the model picker with the levels OpenRouter
 * lists for a model: the app, the real session and the real driver over a fake
 * service with a made-up list.
 */

import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	type DetectedProvider,
	PROVIDER_REGISTRY,
	type Preferences,
} from '../../integrations/providers/index.js'
import { type Screen, renderToScreen } from './support/screen.js'

const MODEL = 'acme/flash-1'
const OTHER = 'acme/pro-1'
const preferences: Preferences = {
	version: 3,
	providers: [{ id: 'openrouter', model: MODEL }],
	subagents: { active: [] },
}
const detected: readonly DetectedProvider[] = [
	{
		entry: PROVIDER_REGISTRY.openrouter,
		source: { kind: 'env', envName: 'OPENROUTER_API_KEY' },
		apiKey: 'not-a-real-key',
		alternatives: [],
	},
]

vi.mock('../../integrations/trust/store.js', () => ({ isTrusted: () => true, trustDir: () => {} }))
vi.mock('../../integrations/updates.js', () => ({ checkUpdates: async () => [] }))
vi.mock('../../runtime/python-download.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../runtime/python-download.js')>()),
	startPythonDownload: () => {},
}))
vi.mock('../agent.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../agent.js')>()),
	probeAgentSession: async () => ({ preferences, detected, needsRepickReason: null }),
}))
const { App } = await import('../App.js')

const row = (id: string, levels: readonly string[]) => ({
	id,
	name: id,
	context_length: 100_000,
	supported_parameters: ['reasoning', 'reasoning_effort', 'tools'],
	reasoning: { supported_efforts: levels, default_effort: 'high', default_enabled: true },
})

/** Levels highest first, as the service sends them. */
const LISTING = {
	data: [row(MODEL, ['max', 'high', 'low', 'none']), row(OTHER, ['xhigh', 'high'])],
}

let cwd: string
let listingFailures = 0
const chat: Array<{ reasoning?: unknown; messages: unknown }> = []
const screens: Screen[] = []

beforeEach(() => {
	cwd = mkdtempSync(join(tmpdir(), 'namzu-listed-levels-'))
	mkdirSync(join(cwd, 'home'))
	vi.stubEnv('NAMZU_HOME', join(cwd, 'home'))
	listingFailures = 0
	chat.length = 0
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: unknown, init?: RequestInit) => {
			if (String(url).endsWith('/models')) {
				if (listingFailures > 0) {
					listingFailures--
					return new Response('down', { status: 503 })
				}
				return Response.json(LISTING)
			}
			if (!String(url).endsWith('/chat/completions')) return new Response('{}', { status: 404 })
			chat.push(JSON.parse(String(init?.body)))
			return new Response(
				`data: ${JSON.stringify({
					id: 'gen-1',
					choices: [{ index: 0, delta: { content: 'Reply landed.' }, finish_reason: 'stop' }],
				})}\n\ndata: [DONE]\n\n`,
				{ headers: { 'Content-Type': 'text/event-stream' } },
			)
		}),
	)
})

afterEach(async () => {
	for (const screen of screens.splice(0)) await screen.unmount()
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
	vi.unstubAllEnvs()
	removeTempDir(cwd)
})

const text = (screen: Screen) => screen.viewport().join('\n')

// Real session construction and a real turn: a loaded machine needs longer than one second.
async function shows(screen: Screen, wanted: string) {
	await vi.waitFor(
		async () => {
			await screen.waitForRender()
			expect(text(screen)).toContain(wanted)
		},
		{ timeout: 30_000 },
	)
}

async function submit(screen: Screen, line: string) {
	screen.press(line)
	await screen.waitForRender()
	screen.press('\r')
	await screen.waitForRender()
}

async function open(launchSettings?: { effort: 'max' | 'medium' }) {
	const screen = await renderToScreen(
		<App ctx={{ cwd, version: '0.0.0-test', sessionOptions: {}, launchSettings }} />,
		{ cols: 120, rows: 40 },
	)
	screens.push(screen)
	await shows(screen, 'Type a message')
	// The box takes a line before the session is there; the footer names the model once it is.
	await shows(screen, MODEL)
	return screen
}

/** The words of the chooser's slider, before the stop that is not a level. */
function levelRow(screen: Screen): string[] {
	const row = screen.viewport().find((line) => line.includes('┆ ')) ?? ''
	return (row.split('┆')[0] ?? '').trim().split(/\s+/)
}

describe('the listed levels in the terminal', () => {
	it('are what /effort offers and takes, and the chosen one goes out', async () => {
		const screen = await open()
		await submit(screen, '/effort')
		await shows(screen, `Select Reasoning Level for ${MODEL}`)
		expect(levelRow(screen)).toEqual(['default', 'none', 'low', 'high', 'max'])
		screen.press('\x1b')
		await shows(screen, 'Type a message')

		await submit(screen, '/effort medium')
		await shows(screen, 'Usage: /effort [none|low|high|max|default]')
		await submit(screen, '/effort low')
		await shows(screen, 'Set effort level to low (this conversation)')
		await submit(screen, 'Say something')
		await shows(screen, 'Reply landed.')
		expect(chat.some((body) => JSON.stringify(body.reasoning) === '{"effort":"low"}')).toBe(true)
	}, 90_000)

	it('are what a model picked with /model is offered', async () => {
		// The chooser opens by itself only soon after a pick: not for a slow machine to decide.
		vi.spyOn(Date, 'now').mockReturnValue(Date.now())
		const screen = await open()
		await submit(screen, '/model')
		await shows(screen, 'Choose a model')
		await shows(screen, OTHER)
		screen.press('\x1b[F')
		await screen.waitForRender()
		screen.press('\r')
		await shows(screen, `Select Reasoning Level for ${OTHER}`)
		expect(levelRow(screen)).toEqual(['default', 'high', 'xhigh'])
	}, 90_000)

	it('take --effort when the model lists the level', async () => {
		const screen = await open({ effort: 'max' })
		await submit(screen, 'Say something')
		await shows(screen, 'Reply landed.')
		expect(chat.some((body) => JSON.stringify(body.reasoning) === '{"effort":"max"}')).toBe(true)
	}, 90_000)

	it('say which --effort the model does not list', async () => {
		const screen = await open({ effort: 'medium' })
		await shows(screen, `--effort medium is not offered by ${MODEL}; using the provider default.`)
	}, 90_000)

	it('are offered after a list that failed once', async () => {
		listingFailures = 1
		const screen = await open()
		await submit(screen, '/effort')
		await shows(screen, 'could not be read')
		await submit(screen, '/effort')
		await shows(screen, `Select Reasoning Level for ${MODEL}`)
		expect(levelRow(screen)).toEqual(['default', 'none', 'low', 'high', 'max'])
	}, 90_000)
})
