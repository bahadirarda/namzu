import { describe, expect, it } from 'vitest'
import {
	type FolderReader,
	madeBetween,
	madeInTurn,
	madeSince,
	namedInTexts,
	reportedCandidates,
	scanFolder,
	snapshotFolder,
	turnWork,
} from './made-files.js'

function reader(tree: Record<string, string[] | { size: number; modified: number }>): FolderReader {
	return {
		async list(dir) {
			const entry = tree[dir]
			if (!Array.isArray(entry)) throw new Error('not a folder')
			return entry.map((name) => {
				const path = `${dir}/${name}`
				const child = tree[path]
				return { name, directory: Array.isArray(child), file: !Array.isArray(child) }
			})
		},
		async stat(path) {
			const entry = tree[path]
			return entry && !Array.isArray(entry) ? entry : undefined
		},
	}
}

describe('listing result files', () => {
	const tree = {
		'/w': ['a.md', 'src', '.git', 'node_modules', 'notes.log', 'chart.png', '.hidden.md'],
		'/w/src': ['app.ts', 'out.html'],
		'/w/.git': ['x.md'],
		'/w/node_modules': ['y.md'],
		'/w/a.md': { size: 5, modified: 1 },
		'/w/notes.log': { size: 5, modified: 1 },
		'/w/chart.png': { size: 9, modified: 2 },
		'/w/.hidden.md': { size: 1, modified: 1 },
		'/w/src/app.ts': { size: 5, modified: 1 },
		'/w/src/out.html': { size: 7, modified: 3 },
	}
	it('keeps results only, and never enters tool folders', async () => {
		const found = await snapshotFolder('/w', reader(tree))
		expect([...found.keys()].sort()).toEqual(['/w/a.md', '/w/chart.png', '/w/src/out.html'])
	})
	it('stops at the depth and the count it was given', async () => {
		expect((await snapshotFolder('/w', reader(tree), { depth: 0 })).has('/w/src/out.html')).toBe(
			false,
		)
		expect((await snapshotFolder('/w', reader(tree), { entries: 2 })).size).toBeLessThanOrEqual(2)
	})
	it('reports what is new or changed, oldest first', async () => {
		const before = await snapshotFolder('/w', reader(tree))
		const after = new Map(before)
		after.set('/w/a.md', { size: 6, modified: 4 })
		after.set('/w/new.pdf', { size: 1, modified: 5 })
		after.delete('/w/chart.png')
		expect(madeBetween(before, after).map((file) => file.path)).toEqual(['/w/a.md', '/w/new.pdf'])
	})
	it('answers nothing for a folder it cannot read', async () => {
		expect((await snapshotFolder('/nowhere', reader({}))).size).toBe(0)
	})
	it('keeps only files written during the turn, not a listing taken after it began', async () => {
		const found = await snapshotFolder('/w', reader(tree))
		// Times 1, 2 and 3; a turn that began at 2003 allows 2000 of slack, so only time 3 is in.
		expect(madeSince(found, 2003).map((file) => file.path)).toEqual(['/w/src/out.html'])
		expect(madeSince(found, 5000).map((file) => file.path)).toEqual([])
		expect(madeSince(found, 0).map((file) => file.path)).toHaveLength(3)
	})
	it('counts only result files toward the limit and walks names in order', async () => {
		const names = ['z.ts', 'y.ts', 'x.ts', 'b.md', 'a.md']
		const flat = {
			'/w': names,
			...Object.fromEntries(names.map((name) => [`/w/${name}`, { size: 1, modified: 1 }])),
		}
		const scan = await scanFolder('/w', reader(flat), { entries: 2 })
		expect(scan.complete).toBe(true)
		expect([...scan.files.keys()]).toEqual(['/w/a.md', '/w/b.md'])
		expect((await scanFolder('/w', reader(flat), { entries: 1 })).complete).toBe(false)
	})
	it('says so when the folder limit cut the walk short', async () => {
		expect((await scanFolder('/w', reader(tree), { folders: 1 })).complete).toBe(false)
	})
})

describe('files a command names', () => {
	it('takes an absolute result file, and a bare name beside a printed folder', () => {
		const found = reportedCandidates([
			'cd "$NAMZU_SCRATCH" && python make.py && ls -l sample.xlsx',
			'/tmp/namzu-b43feccee9a1/p/s/scratchpad\n-rw-r--r-- 1 a a 6079 sample.xlsx',
		])
		expect(found).toContain('/tmp/namzu-b43feccee9a1/p/s/scratchpad/sample.xlsx')
	})
	it('keeps an absolute result file as it is and ignores code and logs', () => {
		const found = reportedCandidates([
			'wrote /home/a/out/deck.pptx and /home/a/out/run.log and /home/a/x.py',
		])
		expect(found).toEqual(['/home/a/out/deck.pptx'])
	})
	it('reads a Windows path', () => {
		const found = reportedCandidates(['saved C:\\Users\\a\\Temp\\n\\sample.xlsx'])
		expect(found).toEqual(['C:\\Users\\a\\Temp\\n\\sample.xlsx'])
	})
	it('does not read a URL, a relative path or a network share as a place on disk', () => {
		expect(
			reportedCandidates([
				'fetched https://example.com/files/a.pdf and ./out/b.xlsx and //host/share/c.docx',
				'\\\\host\\share\\d.xlsx',
			]),
		).toEqual([])
	})
	it('reads a path with spaces, printed, quoted or escaped', () => {
		const pdf = '/Users/a/Library/Application Support/x/scratch/s1/pdf/Teklif_01.pdf'
		for (const text of [
			pdf,
			`PDF: ${pdf}`,
			`saved "${pdf}" (5 pages)`,
			`python make.py '${pdf}'`,
			`Wrote ${pdf}.`,
			`open ${pdf.replace(/ /g, '\\ ')}`,
		])
			expect(reportedCandidates([text])).toContain(pdf)
		expect(reportedCandidates(['saved C:\\Users\\a b\\x.docx for you'])).toContain(
			'C:\\Users\\a b\\x.docx',
		)
	})
	it('is bounded', () => {
		const text = Array.from({ length: 200 }, (_, i) => `/tmp/a/f${i}.png`).join(' ')
		expect(reportedCandidates([text]).length).toBeLessThanOrEqual(24)
	})
})

describe('which files of a folder are a turn’s', () => {
	const files = new Map([
		['/w/report.md', { size: 1, modified: 10_000 }],
		['/w/Q3 plan.pdf', { size: 1, modified: 11_000 }],
		['/w/mine.md', { size: 1, modified: 12_000 }],
		['/w/later.md', { size: 1, modified: 30_000 }],
	])
	const turn = {
		startedAt: 10_000,
		endedAt: 20_000,
		ownFolder: false,
		ran: true,
		texts: ['cp a report.md', 'I wrote [the plan](Q3%20plan.pdf).'],
	}
	const paths = (work: Parameters<typeof madeInTurn>[1]) =>
		madeInTurn(files, work).map((file) => file.path)

	it('takes from the person’s folder only what the turn names, and nothing saved after its end', () => {
		expect(paths(turn)).toEqual(['/w/report.md', '/w/Q3 plan.pdf'])
		expect(paths({ ...turn, texts: [...turn.texts, 'see later.md'] })).not.toContain('/w/later.md')
	})
	it('takes what was written during the turn from Namzu’s own folder', () => {
		expect(paths({ ...turn, ownFolder: true, texts: [] })).toEqual([
			'/w/report.md',
			'/w/Q3 plan.pdf',
			'/w/mine.md',
		])
	})
	it('takes nothing for a turn that ran nothing that can write', () => {
		expect(paths({ ...turn, ran: false })).toEqual([])
		expect(paths({ ...turn, ran: false, ownFolder: true })).toEqual([])
	})
	it('reads a name only where it stands as a name of its own', () => {
		for (const text of [
			'report.md',
			'./out/report.md.',
			'"report.md" is ready',
			'C:\\w\\report.md',
		])
			expect(namedInTexts('/w/report.md', [text])).toBe(true)
		for (const text of ['old-report.md', 'report.md.bak', 'report.mdx', 'x.report.md', ''])
			expect(namedInTexts('/w/report.md', [text])).toBe(false)
	})
	it('reads a name a shell escapes, and one set off by underscores', () => {
		expect(namedInTexts('/w/Q3 plan (2).pdf', ['cp a.pdf Q3\\ plan\\ \\(2\\).pdf'])).toBe(true)
		for (const text of ['I wrote _report.md_.', '__report.md__'])
			expect(namedInTexts('/w/report.md', [text])).toBe(true)
		for (const text of ['old_report.md', 'report.md_old', '_report.md'])
			expect(namedInTexts('/w/report.md', [text])).toBe(false)
	})
	it('reads a turn’s commands, what they printed and its words', () => {
		// As the engine sends them: a finished command's result view holds only what it printed.
		const tool = (facts: object, output?: string) => ({
			facts,
			view: output === undefined ? { kind: 'generic', label: '' } : { kind: 'terminal', output },
		})
		const thread = {
			messages: [
				{ role: 'user', text: 'make it' },
				{ role: 'assistant', text: 'Done.' },
			],
			timeline: [
				{ kind: 'message', index: 0, turn: 1 },
				{ kind: 'tool', id: 'look', turn: 1 },
				{ kind: 'message', index: 1, turn: 1 },
				{ kind: 'tool', id: 'build', turn: 2 },
			],
			tools: {
				look: tool({ kind: 'read', path: '/w/report.md' }),
				build: tool({ kind: 'command', command: 'printf x > report.md' }, '?? mine.md'),
			},
		} as unknown as Parameters<typeof turnWork>[0]
		expect(turnWork(thread, 1)).toEqual({
			commands: [],
			printed: [],
			words: ['Done.'],
			ran: false,
		})
		expect(turnWork(thread, 2)).toEqual({
			commands: ['printf x > report.md'],
			printed: ['?? mine.md'],
			words: [],
			ran: true,
		})
	})
})
