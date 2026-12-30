import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ConversationView } from '../shared/protocol.js'
import { installMemoryPage } from './memory-page.test-support.js'
import { useRestoreBox } from './use-restore-box.js'

/** When the box of the conversation a start brings back is in use, and what it holds. */

let body: ReturnType<typeof installMemoryPage>
beforeEach(() => {
	body = installMemoryPage()
})
afterEach(() => {
	vi.unstubAllGlobals()
})

const SAVED = { id: 'talk', projectId: 'p', title: 'Talk', updatedAt: '' } as ConversationView

function mount(start: { saved?: ConversationView; folderKnown?: boolean; written?: string }) {
	const reads: { tab: string; answer: (words: string) => void; refuse: () => void }[] = []
	const api = {
		draft: (tab: string) =>
			new Promise<string>((answer, refuse) => {
				reads.push({ tab, answer, refuse: () => refuse(new Error('gone')) })
			}),
	}
	const words = {
		current: (start.written === undefined ? {} : { talk: start.written }) as Record<string, string>,
	}
	let owner = ''
	function Pane({ held }: { held: boolean }) {
		owner = useRestoreBox({
			held,
			saved: 'saved' in start ? start.saved : SAVED,
			folderKnown: start.folderKnown ?? true,
			api,
			words,
			setWords: (tab, text) => {
				words.current[tab] = text
			},
		})
		return null
	}
	const root = createRoot(body as unknown as Element)
	const draw = (held: boolean) => act(async () => root.render(createElement(Pane, { held })))
	return { reads, words, draw, owner: () => owner, close: () => act(async () => root.unmount()) }
}

it('names the tab once its stored words are in the box, not before', async () => {
	const pane = mount({})
	await pane.draw(true)
	expect(pane.reads.map((read) => read.tab)).toEqual(['talk'])
	expect(pane.owner()).toBe('')
	await act(async () => pane.reads[0]?.answer('half a note'))
	expect(pane.owner()).toBe('talk')
	expect(pane.words.current.talk).toBe('half a note')
	// The conversation has been read: the pane's own box takes over.
	await pane.draw(false)
	expect(pane.owner()).toBe('')
	await pane.close()
})

it('leaves words that reached the box first as they are', async () => {
	const pane = mount({ written: 'newer words' })
	await pane.draw(true)
	await act(async () => pane.reads[0]?.answer('older words'))
	expect(pane.words.current.talk).toBe('newer words')
	expect(pane.owner()).toBe('talk')
	await pane.close()
})

it('has no box when the words cannot be read, or the answer comes after the restore', async () => {
	const refused = mount({})
	await refused.draw(true)
	await act(async () => refused.reads[0]?.refuse())
	expect(refused.owner()).toBe('')
	await refused.close()

	const late = mount({})
	await late.draw(true)
	await late.draw(false)
	await act(async () => late.reads[0]?.answer('half a note'))
	expect(late.words.current.talk).toBeUndefined()
	await late.close()
})

it('has no box for a tab with its own screen, or without a folder or a saved view', async () => {
	for (const start of [
		{ saved: { ...SAVED, palId: 'pal' } },
		{ folderKnown: false },
		{ saved: undefined },
	]) {
		const pane = mount(start)
		await pane.draw(true)
		expect(pane.reads).toEqual([])
		expect(pane.owner()).toBe('')
		await pane.close()
	}
})
