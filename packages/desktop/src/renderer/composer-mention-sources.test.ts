// The "@" list with names in it: agents, plugins, skills and earlier conversations beside the files,
// in what order and how many, and which answer of the engine is the one that shows.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopMentions } from '../shared/protocol.js'
import { mentionList } from './composer-mention-list.js'
import { useNamedMentions, withNamed } from './composer-mention-sources.js'
import { prepareIndex } from './file-panel/file-search.js'

const hooks = vi.hoisted(() => ({
	index: 0,
	kept: [] as unknown[],
	effects: [] as (() => void)[],
}))
vi.mock('react', async (original) => ({
	...(await original<typeof import('react')>()),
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
				hooks.kept[at] = value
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

const chat = (title: string, day = '01') => ({
	label: `${title} (conversation)`,
	title,
	updatedAt: `2026-12-${day}T10:00:00.000Z`,
})
const thing = (name: string) => ({ name, description: `about ${name}` })
const named: DesktopMentions = {
	agents: [thing('reviewer')],
	skills: [thing('pdf'), thing('release-notes'), thing('wiki:report'), thing('sheets')],
	plugins: [thing('repository-tools')],
	conversations: [chat('Report layout'), chat('Sign colour'), chat('Old talk'), chat('Older talk')],
}
const files = (query: string, paths = ['report.ts', 'more.ts', 'src/re.md']) =>
	mentionList({ state: 'ready', index: prepareIndex(paths), truncated: false }, query)
const rows = (query: string, list = files(query)) => {
	const shown = withNamed(list, named, query)
	return shown.kind === 'rows' ? shown.rows.map((row) => row.kind ?? row.path) : shown.kind
}
const names = (query: string) => {
	const shown = withNamed(files(query), named, query)
	return shown.kind === 'rows' ? shown.rows.map((row) => row.name) : []
}

describe('the @ list with names and files', () => {
	it('before anything is typed: agents, three conversations, the files, then a few plugins and skills', () => {
		expect(rows('')).toEqual([
			'agent',
			'conversation',
			'conversation',
			'conversation',
			'report.ts',
			'more.ts',
			'src/re.md',
			'plugin',
			'skill',
			'skill',
		])
	})

	it('for what is typed: names first, then the files that begin so, conversations and the other files', () => {
		expect(names('re')).toEqual([
			'reviewer',
			'repository-tools',
			'release-notes',
			'wiki:report',
			're.md',
			'report.ts',
			'Report layout',
			'more.ts',
		])
	})

	it('offers a name no file matches, and leaves the files alone where no name does', () => {
		expect(rows('colour')).toEqual(['conversation'])
		expect(withNamed(files('more'), named, 'more')).toEqual(files('more'))
		expect(withNamed(files('a'), undefined, 'a')).toEqual(files('a'))
		expect(withNamed({ kind: 'loading' }, named, '')).toEqual({ kind: 'loading' })
	})

	it('tells two conversations of one title apart by their day, and writes the label', () => {
		const shown = withNamed(
			{ kind: 'closed' },
			{
				...named,
				conversations: [
					chat('Plan', '03'),
					{ ...chat('Plan', '02'), label: 'Plan 7f3a (conversation)' },
				],
			},
			'plan',
		)
		expect(shown.kind === 'rows' && shown.rows.map((row) => [row.path, row.detail])).toEqual([
			['Plan (conversation)', '2026-12-03'],
			['Plan 7f3a (conversation)', '2026-12-02'],
		])
	})
})

describe('reading the names', () => {
	beforeEach(() => {
		hooks.kept = []
		hooks.effects = []
	})
	afterEach(() => vi.restoreAllMocks())

	function box() {
		const asked: { resolve: (value: DesktopMentions) => void; reject: (why: Error) => void }[] = []
		const load = () =>
			new Promise<DesktopMentions>((resolve, reject) => asked.push({ resolve, reject }))
		const draw = (of: string, start: number | undefined) => {
			hooks.index = 0
			const held = useNamedMentions(load, of, start)
			for (const effect of hooks.effects.splice(0)) effect()
			return held
		}
		const answered = () => new Promise((done) => setImmediate(done))
		return { asked, draw, answered }
	}
	const only = (name: string): DesktopMentions => ({ ...named, agents: [thing(name)] })

	it('takes the latest answer, keeps it for the next "@" and drops it when a read fails', async () => {
		const { asked, draw, answered } = box()
		expect(draw('project', 0)).toBeUndefined()
		draw('project', 4)
		asked[1]?.resolve(only('second'))
		asked[0]?.resolve(only('first'))
		await answered()
		expect(draw('project', 4)?.agents[0]?.name).toBe('second')

		// Held while the next is on its way, and never shown for another folder.
		expect(draw('project', 9)?.agents[0]?.name).toBe('second')
		expect(draw('elsewhere', 9)).toBeUndefined()

		draw('project', 12)
		asked.at(-1)?.reject(new Error('not allowed'))
		await answered()
		expect(draw('project', 12)).toBeUndefined()
	})
})
