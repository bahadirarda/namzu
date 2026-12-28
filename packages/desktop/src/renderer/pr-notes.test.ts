// Where the notes of a pull request's threads and of a review's findings stand in Changes: under
// which file and line, against which comparisons, and which of them the bar still steps to. The two
// providers run with React's calls stood in for; what they hand to the diffs is read from them.
import type { ReactElement } from 'react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrReviewView, ReviewThreadView } from '../shared/pr-review-protocol.js'
import type { PrPanelControl } from './composer-pr-panel.js'
import { type DiffNote, type DiffNoteGroup, DiffNotesBars } from './diff-notes.js'
import { PrThreadsProvider, placedThreads } from './pr-threads.js'
import type { ReviewFindings } from './review-findings.js'
import { ReviewFindingsNotes } from './review-findings.js'
import { unsavedWorkPage } from './unsaved-work.js'

const hooks = vi.hoisted(() => ({
	index: 0,
	kept: [] as unknown[],
	effects: [] as (() => void)[],
	context: undefined as unknown,
}))
vi.mock('react', async (original) => ({
	...(await original<typeof import('react')>()),
	useContext: () => hooks.context,
	useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
	useRef(initial: unknown) {
		const at = hooks.index++
		hooks.kept[at] ??= { current: initial }
		return hooks.kept[at]
	},
	useState(initial: unknown) {
		const at = hooks.index++
		if (!(at in hooks.kept)) hooks.kept[at] = initial
		return [
			hooks.kept[at],
			(value: unknown) => {
				hooks.kept[at] = typeof value === 'function' ? value(hooks.kept[at]) : value
			},
		]
	},
	useEffect(setup: () => void, dependencies: readonly unknown[]) {
		const at = hooks.index++
		const before = hooks.kept[at] as readonly unknown[] | undefined
		if (before && dependencies.every((value, position) => value === before[position])) return
		hooks.kept[at] = dependencies
		hooks.effects.push(setup)
	},
}))
vi.mock('./use-pull-request.js', () => ({ useProjectMoves: () => 0, noteProjectCommit: () => {} }))

beforeEach(() => {
	hooks.index = 0
	hooks.kept = []
	hooks.effects = []
	hooks.context = undefined
})

const thread = (id: string, more: Partial<ReviewThreadView>): ReviewThreadView => ({
	id,
	path: 'web/src/cart.ts',
	line: 4,
	comments: [{ author: 'kim', body: 'Look here' }],
	...more,
})
const review: PrReviewView = {
	ok: true,
	number: 7,
	url: 'https://github.com/acme/shop/pull/7',
	prefix: 'web/',
	failing: [],
	running: 0,
	threads: [
		thread('new', {}),
		thread('old', { side: 'old', line: 9 }),
		thread('outdated', { outdated: true }),
		thread('outside', { path: 'api/server.ts' }),
		thread('summary', { id: undefined, path: undefined, line: undefined }),
	],
	standing: { state: 'open', draft: false, head: 'a'.repeat(40), base: 'main' },
}

interface Group {
	group: DiffNoteGroup | undefined
}
const shownOn = (note: DiffNote | undefined, comparison: string, defaultBranch?: string) =>
	note?.shows(comparison, defaultBranch)

describe('a pull request’s threads', () => {
	it('are placed by the project’s own paths, those with a line that still stands', () => {
		expect(placedThreads(review).map((item) => [item.id, item.path, item.line])).toEqual([
			['new', 'src/cart.ts', 4],
			['old', 'src/cart.ts', 9],
		])
		expect(placedThreads({ ok: false, reason: 'no' })).toEqual([])
	})

	async function threads() {
		const control: PrPanelControl = {
			read: async () => review,
			openLink: () => {},
			stale: () => {},
			act: async () => ({ ok: true }),
		}
		const draw = (...asked: [(number | undefined)?]) => {
			const number = asked.length ? asked[0] : 7
			hooks.index = 0
			const element = PrThreadsProvider({
				projectId: 'shop',
				number,
				control,
				children: null,
			}) as ReactElement<Group>
			for (const effect of hooks.effects.splice(0)) effect()
			return element.props.group
		}
		draw()
		await new Promise((done) => setImmediate(done))
		return draw
	}

	it('show a removed line only against the base branch, and none on a single commit', async () => {
		const notes = (await threads())()?.notes ?? []
		const [added, removed] = notes
		expect([added?.side, removed?.side]).toEqual(['new', 'old'])
		expect(shownOn(added, 'uncommitted')).toBe(true)
		expect(shownOn(added, 'commit abc')).toBe(false)
		expect(shownOn(removed, 'branch main')).toBe(true)
		expect(shownOn(removed, 'branch origin/main')).toBe(true)
		expect(shownOn(removed, 'all', 'main')).toBe(true)
		expect(shownOn(removed, 'all', 'release')).toBe(false)
		expect(shownOn(removed, 'uncommitted')).toBe(false)
	})

	it('stay where they are once resolved, and are stepped to no more', async () => {
		const draw = await threads()
		const before = draw()
		expect(before?.says(before.notes.length, undefined)).toBe('2 unresolved')
		const first = before?.notes[0]?.render() as ReactElement<{ onResolve: () => void }>
		first.props.onResolve()
		await new Promise((done) => setImmediate(done))
		const after = draw()
		expect(after?.notes.map((note) => [note.key, note.settled])).toEqual([
			['new', true],
			['old', false],
		])
		expect(after?.says(1, undefined)).toBe('1 unresolved')
	})

	it('keep a reply being written while no pull request is known, and past a closed pane', async () => {
		type Note = ReactElement<{
			writing?: { open: boolean; text: string }
			onWrite: (next: { open: boolean; text: string } | undefined) => void
		}>
		const note = (draw: Awaited<ReturnType<typeof threads>>) => draw()?.notes[0]?.render() as Note
		const draw = await threads()
		note(draw).props.onWrite({ open: true, text: 'Half written' })
		expect(unsavedWorkPage.list()).toEqual([
			{ what: 'A reply on a review comment', savable: false },
		])

		// One look that fails: the number is unknown, and no thread is drawn.
		expect(draw(undefined)).toBeUndefined()
		expect(note(draw).props.writing?.text).toBe('Half written')

		// The pane is closed and opened again: none of its own state is left.
		hooks.index = 0
		hooks.kept = []
		hooks.effects = []
		const again = await threads()
		expect(note(again).props.writing?.text).toBe('Half written')
		note(again).props.onWrite(undefined)
		expect(unsavedWorkPage.list()).toEqual([])
	})
})

describe('a review’s findings', () => {
	function placed(comparison: ReviewFindings['comparison']) {
		const found = [
			{ file: 'src/cart.ts', line: 4, title: 'Leak', summary: 's' },
			{ file: 'src/cart.ts', title: 'No line', summary: 's' },
			{ file: 'src/sum.ts', line: 2, title: 'Gone', summary: 's' },
		]
		hooks.context = {
			findings: found,
			comparison,
			status: (finding: { title: string }) => (finding.title === 'Gone' ? 'dismissed' : 'open'),
			barClosed: false,
		}
		const element = ReviewFindingsNotes({ children: createElement('div') }) as ReactElement<Group>
		return element.props.group?.notes ?? []
	}

	it('stand at their lines, a commit’s only on that commit', () => {
		const onFiles = placed({ kind: 'uncommitted' })
		expect(onFiles.map((note) => [note.path, note.line])).toEqual([['src/cart.ts', 4]])
		expect(shownOn(onFiles[0], 'uncommitted')).toBe(true)
		expect(shownOn(onFiles[0], 'commit abc')).toBe(false)

		const onCommit = placed({ kind: 'commit', sha: 'abc' } as ReviewFindings['comparison'])
		expect(shownOn(onCommit[0], 'commit abc')).toBe(true)
		expect(shownOn(onCommit[0], 'uncommitted')).toBe(false)
	})
})

describe('the bar over the diffs', () => {
	beforeEach(() => vi.stubGlobal('requestAnimationFrame', () => 0))
	afterEach(() => vi.unstubAllGlobals())

	it('steps past a note that is dealt with', () => {
		const note = (key: string, path: string, settled: boolean): DiffNote => ({
			key,
			path,
			side: 'new',
			line: 1,
			shows: () => true,
			settled,
			render: () => null,
		})
		const notes = [
			note('done', 'a.ts', true),
			note('open', 'b.ts', false),
			note('also', 'c.ts', false),
		]
		hooks.context = [
			{ id: 'threads', notes, says: () => '', previous: 'Previous', next: 'Next' },
		] satisfies DiffNoteGroup[]
		const opened: string[] = []
		const bars = DiffNotesBars({
			paths: ['a.ts', 'b.ts', 'c.ts'],
			comparisonFor: () => 'uncommitted',
			open: (path) => opened.push(path),
			root: () => null,
		}) as ReactElement<{ children: ReactElement[] }>
		const [bar] = bars.props.children as ReactElement<Record<string, unknown>>[]
		const drawn = (bar?.type as (props: object) => ReactElement<{ children: unknown[] }>)(
			bar?.props ?? {},
		)
		const next = drawn.props.children.find(
			(child) => (child as ReactElement<{ title?: string }> | null)?.props?.title === 'Next',
		) as ReactElement<{ onClick: () => void }>
		next.props.onClick()
		expect(opened).toEqual(['b.ts'])
	})
})
