/**
 * What a call records beside its words so a host can open its step: the page a fetch read, the
 * notebook cell a change touched and the note a memory call was to keep.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { GuardedFetchProvider } from '../../connector/web/guarded-fetch.js'
import { InMemoryMemoryStore } from '../../store/memory/memory.js'
import type { ToolContext } from '../../types/tool/index.js'
import { generateSessionId, generateTurnId } from '../../utils/id.js'
import { admitToolFacts } from '../admit-facts.js'
import { NotebookEditTool } from '../builtins/notebook-edit.js'
import { WebFetchTool } from '../builtins/web.js'
import { buildMemoryTools } from '../memory/index.js'

const context = (extra: Partial<ToolContext> = {}): ToolContext => ({
	sessionId: generateSessionId(),
	turnId: generateTurnId(),
	workingDirectory: process.cwd(),
	abortSignal: new AbortController().signal,
	env: {},
	log() {},
	...extra,
})

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
	for (const clean of cleanups.splice(0)) await clean()
})

/** A real server on the loopback, so what is linked is the address the text really came from. */
async function site(): Promise<string> {
	const server: Server = createServer((request, response) => {
		if (request.url === '/old') {
			response.writeHead(302, { location: '/page' })
			response.end()
			return
		}
		const found = request.url === '/page'
		response.writeHead(found ? 200 : 404, { 'content-type': 'text/html' })
		response.end(found ? '<h1>Guide</h1><p>Words.</p>' : 'nothing here')
	})
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
	cleanups.push(
		() =>
			new Promise<void>((done) => {
				server.closeAllConnections()
				server.close(() => done())
			}),
	)
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const fetchPage = (url: string) =>
	WebFetchTool.execute(
		{ url, prompt: 'read it' },
		context({ web: { fetch: new GuardedFetchProvider({ allowPrivateAddresses: true }) } }),
	)

describe('a fetched page', () => {
	it('records the address the text came from, after a redirect', async () => {
		const origin = await site()
		const result = await fetchPage(`${origin}/old`)
		expect(result.facts).toEqual({ kind: 'page', url: `${origin}/page` })
	})

	it('records no address for an answer that is only a notice', async () => {
		const origin = await site()
		const result = await fetchPage(`${origin}/missing`)
		expect(result.output).toContain('404')
		expect(result.facts).toBeUndefined()
	})

	it('is named by its whole address, however long', () => {
		const url = `https://example.test/${'a'.repeat(300)}`
		expect(WebFetchTool.presentCall?.({ url, prompt: 'p' })).toEqual({
			kind: 'generic',
			label: url,
		})
	})

	it('reads back no address a person could not safely follow', () => {
		for (const url of [
			'javascript:alert(1)',
			'file:///etc/passwd',
			'https://a b',
			`https://example.test/${'a'.repeat(2_000)}`,
		])
			expect(admitToolFacts({ kind: 'page', url })).toBeUndefined()
	})
})

describe('a changed notebook cell', () => {
	it('is carried only to a bound, without splitting a letter, and says it was cut', async () => {
		const folder = mkdtempSync(join(tmpdir(), 'namzu-cell-'))
		cleanups.push(() => rmSync(folder, { recursive: true, force: true }))
		writeFileSync(
			join(folder, 'n.ipynb'),
			JSON.stringify({
				cells: [{ cell_type: 'code', id: 'one', metadata: {}, outputs: [], source: ['x'] }],
				metadata: {},
				nbformat: 4,
				nbformat_minor: 5,
			}),
		)
		const source = `${'a'.repeat(19_999)}😀${'b'.repeat(100)}`
		const result = await NotebookEditTool.execute(
			{ notebook_path: 'n.ipynb', cell_id: 'one', new_source: source },
			context({ workingDirectory: folder }),
		)
		if (result.facts?.kind !== 'edit') throw new Error(result.error ?? 'no facts')
		expect(result.facts.cell).toEqual({
			change: 'replaced',
			type: 'code',
			source: 'a'.repeat(19_999),
			truncated: true,
		})
		expect(admitToolFacts(result.facts)).toEqual(result.facts)
	})
})

const secret = `${'sk-ant-'}${'a1B2c3D4e5F6g7H8i9J0k1L2'}`
const note = { title: 'Build', summary: 'how to build', content: 'Use pnpm.' }

function memory() {
	const store = new InMemoryMemoryStore()
	const run = (name: string, input: Record<string, unknown>) => {
		const found = buildMemoryTools(store).find((tool) => tool.name === name)
		if (!found) throw new Error(`no ${name}`)
		return found.execute(input, context())
	}
	return { store, run }
}

describe('a note kept for later', () => {
	it('is recorded as it was kept, whole or as the new words of a change', async () => {
		const { store, run } = memory()
		const saved = await run('save_memory', note)
		expect(saved.facts).toEqual({ kind: 'memory', note: 'Use pnpm.' })
		const [entry] = (await store.list()).entries
		const changed = await run('update_memory', { id: entry?.id, content: 'Use pnpm 9.' })
		expect(changed.facts).toEqual({ kind: 'memory', note: 'Use pnpm 9.' })
		// A change that wrote no new words has none to show.
		const renamed = await run('update_memory', { id: entry?.id, title: 'Building' })
		expect(renamed.success).toBe(true)
		expect(renamed.facts).toBeUndefined()
	})

	it('that was not kept is recorded with why, in words for a person', async () => {
		const { run } = memory()
		await run('save_memory', { ...note, name: 'build' })
		const twice = await run('save_memory', { ...note, content: 'Other.', name: 'build' })
		expect(twice.facts).toEqual({
			kind: 'memory',
			note: 'Other.',
			error: 'A note with this name already exists.',
		})
		const lost = await run('update_memory', { id: 'nothing-has-this', content: 'New words.' })
		expect(lost.facts).toEqual({
			kind: 'memory',
			note: 'New words.',
			error: 'No note has this name.',
		})
	})

	it('is never recorded when it holds a secret, so no screen or saved log shows it', async () => {
		const { store, run } = memory()
		const refused = await run('save_memory', { ...note, content: `key ${secret}` })
		const titled = await run('save_memory', { ...note, title: `key ${secret}` })
		const kept = await run('save_memory', note)
		const [entry] = (await store.list()).entries
		const changed = await run('update_memory', { id: entry?.id, content: `key ${secret}` })
		expect(kept.success).toBe(true)
		for (const result of [refused, titled, changed]) {
			expect(result.success).toBe(false)
			expect(result.facts).toBeUndefined()
		}
	})

	it('is read back only to a bound', () => {
		const read = admitToolFacts({ kind: 'memory', note: 'n'.repeat(30_000) })
		expect(read).toMatchObject({ truncated: true })
		expect(read?.kind === 'memory' && read.note).toHaveLength(20_000)
		expect(admitToolFacts({ kind: 'memory', note: '' })).toBeUndefined()
	})
})
