import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SidebarArrangement } from '../shared/sidebar-arrangement.js'
import { arrangeSidebar, useSidebarArrangement } from './sidebar-arrangement-store.js'
import { carry } from './sidebar-carry.js'
import { SidebarOwnSections, sectionDropOut } from './sidebar-own-sections.js'
import type { SectionMenuEntry } from './sidebar-section-menu.js'
import { askSectionName } from './sidebar-section-moves.js'

// What the sections hand their headings, their dialogs and their drop targets is read and called
// here; how those are drawn is theirs.
const drawn = vi.hoisted(() => ({
	sections: new Map<string, Record<string, unknown>>(),
	confirm: undefined as undefined | Record<string, unknown>,
	name: undefined as undefined | Record<string, unknown>,
}))
vi.mock('./sidebar-section.js', () => ({
	SidebarSection: (props: Record<string, unknown>) => {
		drawn.sections.set(props.keyName as string, props)
		return null
	},
}))
vi.mock('./confirm-removal-dialog.js', () => ({
	ConfirmRemovalDialog: (props: Record<string, unknown>) => {
		drawn.confirm = props
		return null
	},
}))
vi.mock('./rename-conversation-dialog.js', () => ({
	MAX_TITLE_LENGTH: 200,
	RenameConversationDialog: (props: Record<string, unknown>) => {
		drawn.name = props
		return null
	},
}))

class MemoryNode {
	namespaceURI = 'http://www.w3.org/1999/xhtml'
	childNodes: MemoryNode[] = []
	nodeType = 1
	nodeName = 'DIV'
	tagName = 'DIV'
	constructor(readonly ownerDocument: unknown) {}
	get firstChild() {
		return this.childNodes[0] ?? null
	}
	addEventListener() {}
	removeEventListener() {}
}

const fixture: SidebarArrangement = {
	pinned: ['pinned'],
	projects: [],
	sections: [
		{ id: 'work', name: 'Work', conversations: ['a'], projects: ['x'] },
		{ id: 'empty', name: 'Empty', conversations: [], projects: [] },
	],
}

const mounted: (() => Promise<void>)[] = []
beforeEach(() => {
	const view = { HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	vi.stubGlobal('window', view)
	vi.stubGlobal('HTMLElement', class {})
	vi.stubGlobal('document', {
		nodeType: 9,
		activeElement: null,
		defaultView: view,
		addEventListener() {},
		removeEventListener() {},
	})
	arrangeSidebar(() => fixture)
})
afterEach(async () => {
	for (const unmount of mounted.splice(0)) await unmount()
	askSectionName(undefined)
	drawn.sections.clear()
	drawn.confirm = undefined
	drawn.name = undefined
	vi.unstubAllGlobals()
})

async function sidebar() {
	let now = fixture
	const unpin = vi.fn()
	function Probe() {
		now = useSidebarArrangement()
		return createElement(SidebarOwnSections, {
			arrangement: now,
			body: () => null,
			shows: () => false,
			attention: () => ({ waiting: false }),
			unpin,
			onCollapseOthers: () => {},
		})
	}
	const root = createRoot(new MemoryNode(document) as unknown as HTMLElement)
	await act(() => flushSync(() => root.render(createElement(Probe))))
	mounted.push(async () => {
		await act(() => flushSync(() => root.unmount()))
	})
	const entry = (section: string, id: string) => {
		const actions = drawn.sections.get(section)?.actions as {
			props: { entries: SectionMenuEntry[] }
		}
		return actions.props.entries.find((item) => item.id === id) as SectionMenuEntry
	}
	return {
		unpin,
		now: () => now,
		choose: (section: string, id: string, shiftKey = false) =>
			act(async () => entry(section, id).run({ shiftKey })),
		run: (action: () => unknown) => act(async () => void (await action())),
		drop: (section: string, event: unknown) =>
			act(async () => {
				const props = drawn.sections.get(section)?.sectionProps as {
					onDrop: (event: unknown) => void
				}
				props.onDrop(event)
			}),
	}
}

/** A drag of one sidebar row, as the row starts it. */
function dragged(item: { kind: 'conversations' | 'projects'; id: string; pinned?: boolean }) {
	const data = new Map<string, string>()
	const event = {
		dataTransfer: {
			get types() {
				return [...data.keys()]
			},
			setData: (type: string, value: string) => data.set(type, value),
			getData: (type: string) => data.get(type) ?? '',
			effectAllowed: '',
		},
		target: { addEventListener() {} },
		currentTarget: { contains: () => false },
		preventDefault: vi.fn(),
		stopPropagation() {},
	}
	carry(event as never, item)
	return event
}

const ids = (arrangement: SidebarArrangement) => arrangement.sections.map((section) => section.id)

describe('deleting a section', () => {
	it('asks first, and the confirmed delete removes the section alone', async () => {
		const view = await sidebar()
		await view.choose('work', 'delete')
		expect(view.now()).toEqual(fixture)
		expect(drawn.confirm).toMatchObject({
			description: '“Work” will be removed. The 2 items in it are kept.',
		})
		await view.run(() => (drawn.confirm?.onConfirm as () => unknown)())
		expect(ids(view.now())).toEqual(['empty'])
		expect(view.now().pinned).toEqual(['pinned'])
	})

	it('does not skip the question with Shift while something is in it', async () => {
		const view = await sidebar()
		await view.choose('work', 'delete', true)
		expect(ids(view.now())).toEqual(['work', 'empty'])
		expect(drawn.confirm).toBeDefined()
	})

	it('asks for an empty one too, unless Shift is held', async () => {
		const view = await sidebar()
		await view.choose('empty', 'delete')
		expect(ids(view.now())).toEqual(['work', 'empty'])
		expect(drawn.confirm).toMatchObject({
			description: '“Empty” will be removed. Nothing is in it.',
		})
		await view.run(() => (drawn.confirm?.onClose as () => unknown)())
		drawn.confirm = undefined
		await view.choose('empty', 'delete', true)
		expect(ids(view.now())).toEqual(['work'])
		expect(drawn.confirm).toBeUndefined()
	})
})

describe('naming a section', () => {
	it('makes one that holds what it was asked for, unpinned once', async () => {
		const view = await sidebar()
		const unpin = vi.fn()
		await view.run(() =>
			askSectionName({ kind: 'new', item: { kind: 'conversations', id: 'pinned', unpin } }),
		)
		expect(unpin).not.toHaveBeenCalled()
		await view.run(() => (drawn.name?.onSave as (name: string) => unknown)('Mine'))
		expect(unpin).toHaveBeenCalledOnce()
		expect(view.now().sections.at(-1)).toMatchObject({ name: 'Mine', conversations: ['pinned'] })
		expect(view.now().sections[0]).toEqual(fixture.sections[0])
	})

	it('renames the one asked for and keeps what is in it', async () => {
		const view = await sidebar()
		await view.choose('work', 'rename')
		expect(drawn.name).toMatchObject({ initialTitle: 'Work', required: true })
		await view.run(() => (drawn.name?.onSave as (name: string) => unknown)('Now'))
		expect(view.now().sections).toEqual([
			{ ...fixture.sections[0], name: 'Now' },
			fixture.sections[1],
		])
	})
})

describe('dragging onto the lists', () => {
	it('moves a dragged pinned conversation into the section and unpins it', async () => {
		const view = await sidebar()
		await view.drop('empty', dragged({ kind: 'conversations', id: 'pinned', pinned: true }))
		expect(view.unpin).toHaveBeenCalledExactlyOnceWith('pinned')
		expect(view.now().sections[1]?.conversations).toEqual(['pinned'])
	})

	it('changes nothing for a row dropped on the section it is in', async () => {
		const view = await sidebar()
		await view.drop('work', dragged({ kind: 'conversations', id: 'a' }))
		expect(view.now()).toEqual(fixture)
		expect(view.unpin).not.toHaveBeenCalled()
	})

	it('takes a row out of its section when dropped where it came from, and no other row', async () => {
		const view = await sidebar()
		const loose = dragged({ kind: 'conversations', id: 'loose' })
		await view.run(() => sectionDropOut(view.now()).onDrop(loose as never))
		expect(loose.preventDefault).not.toHaveBeenCalled()
		expect(view.now()).toEqual(fixture)
		await view.run(() =>
			sectionDropOut(view.now()).onDrop(dragged({ kind: 'projects', id: 'x' }) as never),
		)
		expect(view.now().sections[0]).toMatchObject({ conversations: ['a'], projects: [] })
	})
})
