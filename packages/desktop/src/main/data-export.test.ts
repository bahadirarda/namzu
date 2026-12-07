import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { describe, expect, it, vi } from 'vitest'
import { exportCutoff, exportFileName } from '../shared/export-protocol.js'
import {
	type ExportConversation,
	type ExportRun,
	type ExportSource,
	WrittenExports,
	partName,
	previewExport,
	runExport,
	zipSegment,
} from './data-export.js'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 8, 12)

const conversation = (over: Partial<ExportConversation> & { id: string }): ExportConversation => ({
	runtimeSessionId: `rt-${over.id}`,
	projectId: 'p1',
	title: `Title ${over.id}`,
	updatedAt: NOW - DAY,
	pinned: false,
	otherEngine: false,
	...over,
})

async function world(conversations: ExportConversation[]) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-export-test-'))
	const home = join(root, 'home')
	const project = join(root, 'shop')
	const out = join(root, 'out')
	await mkdir(join(home, 'projects', 'shop'), { recursive: true })
	await mkdir(project, { recursive: true })
	await mkdir(out, { recursive: true })
	await writeFile(join(project, 'AGENTS.md'), 'Use the shop style.\n')
	// A tool server's variable lives in the settings file; the export never reads it.
	await writeFile(
		join(home, 'config.yaml'),
		'mcpServers:\n  a:\n    env:\n      KEY: sk-live-never-in-zip\n',
	)
	for (const c of conversations) {
		await writeFile(join(home, 'projects', 'shop', `${c.runtimeSessionId}.jsonl`), 'x'.repeat(100))
	}
	const first = conversations[0]
	if (first) {
		await mkdir(join(home, 'projects', 'shop', first.runtimeSessionId, 'plans'), {
			recursive: true,
		})
		await writeFile(
			join(home, 'projects', 'shop', first.runtimeSessionId, 'plans', 'plan.md'),
			'# The plan\n',
		)
	}
	const source: ExportSource = {
		conversations: () => conversations,
		projects: () => [{ id: 'p1', name: 'Shop', path: project }],
		markdown: async (id) => `# ${id}\n\nHello`,
	}
	return { root, home, out, source }
}

const baseRun = (
	w: Awaited<ReturnType<typeof world>>,
	over: Partial<ExportRun> = {},
): ExportRun => ({
	source: w.source,
	namzuHome: w.home,
	range: 'all',
	now: NOW,
	signal: new AbortController().signal,
	onProgress: () => undefined,
	choosePath: async () => join(w.out, 'namzu-export-20261208.zip'),
	random: () => 'fixed',
	...over,
})

describe('ranges and names', () => {
	it('cuts at 30 and 90 days, and everything starts at zero', () => {
		expect(exportCutoff('last-30', NOW)).toBe(NOW - 30 * DAY)
		expect(exportCutoff('last-90', NOW)).toBe(NOW - 90 * DAY)
		expect(exportCutoff('all', NOW)).toBe(0)
	})
	it('numbers a name that is taken, then falls back to the time', () => {
		const day = new Date(2026, 11, 8, 9, 5, 7)
		expect(exportFileName(day, () => false)).toBe('namzu-export-20261208.zip')
		const taken = new Set(['namzu-export-20261208.zip', 'namzu-export-20261208-2.zip'])
		expect(exportFileName(day, (n) => taken.has(n))).toBe('namzu-export-20261208-3.zip')
		expect(exportFileName(day, () => true)).toBe('namzu-export-20261208-090507.zip')
	})
	it('keeps a zip folder name to safe characters', () => {
		expect(zipSegment('../a b')).toBe('__a_b')
		expect(zipSegment('')).toBe('_')
	})
})

describe('the preview', () => {
	it('counts only what the range holds and sizes it from the files on disk', async () => {
		const w = await world([
			conversation({ id: 'new' }),
			conversation({ id: 'old', updatedAt: NOW - 60 * DAY }),
			conversation({ id: 'other', otherEngine: true }),
		])
		const month = await previewExport(w.source, w.home, 'last-30', NOW)
		expect(month).toMatchObject({ conversations: 1, plans: 1, projects: 1, otherEngine: 1 })
		expect(month.bytes).toBe(100 + '# The plan\n'.length)
		const all = await previewExport(w.source, w.home, 'all', NOW)
		expect(all.conversations).toBe(2)
		expect((await previewExport(w.source, w.home, 'last-90', NOW)).conversations).toBe(2)
	})
	it('says nothing is there for an empty range', async () => {
		const w = await world([conversation({ id: 'old', updatedAt: NOW - 400 * DAY })])
		expect((await previewExport(w.source, w.home, 'last-30', NOW)).conversations).toBe(0)
	})
})

describe('writing the zip', () => {
	it('writes the files, renames the temp name away and reports the result', async () => {
		const w = await world([
			conversation({ id: 'a' }),
			conversation({ id: 'b', title: 'Other engine', otherEngine: true }),
		])
		const progress: number[] = []
		const outcome = await runExport(baseRun(w, { onProgress: (p) => progress.push(p.done) }))
		expect(outcome).toMatchObject({ status: 'done', conversations: 1, leftOutCount: 1 })
		if (outcome.status !== 'done') return
		expect(outcome.leftOut).toEqual([{ name: 'Other engine', reason: 'other-engine' }])
		expect(await readdir(w.out)).toEqual(['namzu-export-20261208.zip'])
		const zip = await JSZip.loadAsync(await readFile(outcome.path))
		const names = Object.keys(zip.files)
			.filter((name) => !name.endsWith('/'))
			.sort()
		expect(names).toEqual([
			'conversations/a/conversation.json',
			'conversations/a/conversation.md',
			'conversations/a/plan.md',
			'manifest.json',
			'projects.json',
			'projects/p1/instructions.md',
		])
		expect(await zip.file('conversations/a/conversation.md')?.async('string')).toContain('Hello')
		const manifest = JSON.parse((await zip.file('manifest.json')?.async('string')) ?? '{}')
		expect(manifest).toMatchObject({ version: 1, range: 'all', counts: { conversations: 1 } })
		expect(progress[0]).toBe(0)
		expect(progress.at(-1)).toBe(2)
	})

	it('never carries a tool server variable or a sign-in', async () => {
		const w = await world([conversation({ id: 'a' })])
		const outcome = await runExport(baseRun(w))
		if (outcome.status !== 'done') throw new Error('expected done')
		const zip = await JSZip.loadAsync(await readFile(outcome.path))
		for (const name of Object.keys(zip.files)) {
			const text = await zip.file(name)?.async('string')
			expect(text ?? '').not.toContain('sk-live-never-in-zip')
		}
	})

	it('writes nothing before a place is chosen, and nothing after a cancel there', async () => {
		const w = await world([conversation({ id: 'a' })])
		const markdown = vi.fn(async () => 'x')
		const outcome = await runExport(
			baseRun(w, { source: { ...w.source, markdown }, choosePath: async () => undefined }),
		)
		expect(outcome).toEqual({ status: 'cancelled' })
		expect(markdown).not.toHaveBeenCalled()
		expect(await readdir(w.out)).toEqual([])
	})

	it('a cancel while writing leaves neither the file nor its temp name', async () => {
		const w = await world([conversation({ id: 'a' }), conversation({ id: 'b' })])
		const controller = new AbortController()
		const outcome = await runExport(
			baseRun(w, {
				signal: controller.signal,
				source: {
					...w.source,
					markdown: async (id) => {
						controller.abort()
						return `# ${id}`
					},
				},
			}),
		)
		expect(outcome).toEqual({ status: 'cancelled' })
		expect(await readdir(w.out)).toEqual([])
	})

	it('a place that cannot be written fails with the code and leaves nothing', async () => {
		const w = await world([conversation({ id: 'a' })])
		const target = join(w.out, 'missing-folder', 'x.zip')
		const outcome = await runExport(baseRun(w, { choosePath: async () => target }))
		expect(outcome).toMatchObject({ status: 'failed', code: 'write', detail: 'ENOENT' })
		expect(await readdir(w.out)).toEqual([])
	})

	it('refuses a range over the limit and leaves no file', async () => {
		const w = await world([conversation({ id: 'a' }), conversation({ id: 'b' })])
		const outcome = await runExport(baseRun(w, { limits: { bytes: 50, files: 1000 } }))
		expect(outcome).toEqual({ status: 'too-large' })
		expect(await readdir(w.out)).toEqual([])
		const files = await runExport(baseRun(w, { limits: { bytes: 1e9, files: 3 } }))
		expect(files).toEqual({ status: 'too-large' })
	})

	it('names a conversation the engine could not read and goes on', async () => {
		const w = await world([conversation({ id: 'a' }), conversation({ id: 'b' })])
		const outcome = await runExport(
			baseRun(w, {
				source: {
					...w.source,
					markdown: async (id) => {
						if (id === 'a') throw new Error('gone')
						return '# b'
					},
				},
			}),
		)
		expect(outcome).toMatchObject({ status: 'done', conversations: 1 })
		if (outcome.status === 'done')
			expect(outcome.leftOut).toEqual([{ name: 'Title a', reason: 'unreadable' }])
	})

	it('puts the temp file next to the target', () => {
		expect(partName(join('/x', 'y.zip'), 'r')).toBe(join('/x', '.y.zip.r.part'))
	})
})

describe('Show in folder', () => {
	it('reveals only a file this app wrote, and only while it exists', async () => {
		const w = await world([])
		const file = join(w.out, 'a.zip')
		await writeFile(file, 'z')
		const written = new WrittenExports(2)
		expect(await written.revealable(file)).toBeUndefined()
		written.remember(file)
		expect(await written.revealable(file)).toBe(file)
		expect(await written.revealable(join(w.out, 'other.zip'))).toBeUndefined()
		expect(await written.revealable(7)).toBeUndefined()
		written.remember('b')
		written.remember('c')
		expect(await written.revealable(file)).toBeUndefined()
	})
})
