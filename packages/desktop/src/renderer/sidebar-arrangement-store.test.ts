import { afterEach, expect, it, vi } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import type { SidebarArrangement } from '../shared/sidebar-arrangement.js'

afterEach(() => {
	vi.unstubAllGlobals()
	vi.resetModules()
})

const saved: SidebarArrangement = {
	pinned: ['old', 'p'],
	projects: [],
	sections: [
		{ id: 's', name: 'Work', conversations: ['other', 'old'], projects: [] },
		{ id: 't', name: 'Later', conversations: ['kept'], projects: [] },
	],
}

/** The store of one window, fed as main feeds it. */
async function window_() {
	const set = vi.fn(async (next: SidebarArrangement) => next)
	let told: ((event: DesktopEvent) => void) | undefined
	vi.stubGlobal('window', {
		namzu: {
			sidebarArrangement: async () => saved,
			setSidebarArrangement: set,
			onEvent: (listener: (event: DesktopEvent) => void) => {
				told = listener
				return () => {}
			},
		},
	})
	const store = await import('./sidebar-arrangement-store.js')
	const { renderToStaticMarkup } = await import('react-dom/server')
	const { createElement } = await import('react')
	/** What a component drawn now would read. */
	const read = () => {
		let seen: SidebarArrangement | undefined
		renderToStaticMarkup(
			createElement(() => {
				seen = store.useSidebarArrangement()
				return null
			}),
		)
		return seen as SidebarArrangement
	}
	return { store, set, read, tell: (event: DesktopEvent) => told?.(event) }
}

it('gives a conversation with a new id the places the old id had', async () => {
	const h = await window_()
	h.store.arrangeSidebar(() => saved)
	h.set.mockClear()
	h.store.replaceArrangedConversation('old', 'new')
	const expected = {
		pinned: ['new', 'p'],
		projects: [],
		sections: [
			{ id: 's', name: 'Work', conversations: ['other', 'new'], projects: [] },
			{ id: 't', name: 'Later', conversations: ['kept'], projects: [] },
		],
	}
	expect(h.read()).toEqual(expected)
	expect(h.set).toHaveBeenCalledExactlyOnceWith(expected)
})

it('saves nothing for a new id of a conversation that was arranged nowhere', async () => {
	const h = await window_()
	h.store.arrangeSidebar(() => saved)
	h.set.mockClear()
	h.store.replaceArrangedConversation('elsewhere', 'new')
	expect(h.set).not.toHaveBeenCalled()
})

it('keeps a change for this window when the save fails', async () => {
	const h = await window_()
	h.set.mockRejectedValueOnce(new Error('full'))
	h.store.arrangeSidebar((now) => ({ ...now, pinned: ['a'] }))
	await Promise.resolve()
	expect(h.read().pinned).toEqual(['a'])
})
