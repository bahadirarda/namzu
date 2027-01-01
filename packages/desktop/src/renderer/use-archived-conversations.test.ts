import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ConversationView } from '../shared/protocol.js'
import { installMemoryPage } from './memory-page.test-support.js'
import { useArchivedConversations } from './use-archived-conversations.js'

let body: ReturnType<typeof installMemoryPage>
beforeEach(() => {
	body = installMemoryPage()
})
afterEach(() => vi.unstubAllGlobals())

it('waits for a project that came back, whose archive was read before it went', async () => {
	const answers: ((rows: ConversationView[]) => void)[] = []
	const api = {
		archivedConversations: () =>
			new Promise<ConversationView[]>((answer) => {
				answers.push(answer)
			}),
	}
	const answerAll = () =>
		act(async () => {
			for (const answer of answers.splice(0)) answer([])
		})
	let archive: ReturnType<typeof useArchivedConversations> | undefined
	function Sidebar({ ids }: { ids: string[] }) {
		archive = useArchivedConversations(
			api,
			ids.map((id) => ({ id })),
			'recents',
		)
		return null
	}
	const root = createRoot(body as unknown as Element)
	const show = (...ids: string[]) =>
		act(async () => flushSync(() => root.render(createElement(Sidebar, { ids }))))
	const answered = () => [...(archive?.answered ?? [])]

	await show('a', 'b')
	await answerAll()
	expect(answered()).toEqual(['a', 'b'])
	await show('a')
	expect(answered()).toEqual(['a'])
	await show('a', 'b')
	expect(answered()).toEqual(['a'])
	// It goes again before it answered: that answer says nothing about the next time.
	await show('a')
	await answerAll()
	await show('a', 'b')
	expect(answered()).toEqual(['a'])
	await answerAll()
	expect(answered()).toEqual(['a', 'b'])
	// It is back before the answer from before arrives: that one still is not for its return.
	await show('a')
	await show('a', 'b')
	await show('a')
	await show('a', 'b')
	const [before, now] = answers.splice(0)
	await act(async () => before?.([]))
	expect(answered()).toEqual(['a'])
	await act(async () => now?.([]))
	expect(answered()).toEqual(['a', 'b'])
	act(() => flushSync(() => root.unmount()))
})

it('holds what a project that came back answers now, not the rows read before it went', async () => {
	const answers: ((rows: ConversationView[]) => void)[] = []
	const api = {
		archivedConversations: () =>
			new Promise<ConversationView[]>((answer) => {
				answers.push(answer)
			}),
	}
	const row = (id: string, title: string) =>
		({ id, title, updatedAt: '2026-12-01T10:00:00.000Z' }) as ConversationView
	const answer = (rows: ConversationView[]) =>
		act(async () => {
			answers.shift()?.(rows)
		})
	let archive: ReturnType<typeof useArchivedConversations> | undefined
	function Sidebar({ ids }: { ids: string[] }) {
		archive = useArchivedConversations(
			api,
			ids.map((id) => ({ id })),
			'recents',
		)
		return null
	}
	const root = createRoot(body as unknown as Element)
	const show = (...ids: string[]) =>
		act(async () => flushSync(() => root.render(createElement(Sidebar, { ids }))))
	const shown = () =>
		archive?.load.status === 'ready' ? archive.load.rows.map((each) => each.title) : []

	await show('a')
	await answer([row('x', 'Old name'), row('gone', 'Brought back elsewhere')])
	expect(shown()).toEqual(['Old name', 'Brought back elsewhere'])
	await show()
	await show('a')
	await answer([row('x', 'New name')])
	expect(shown()).toEqual(['New name'])
	// Archived here while the next read was out: the answer is older than that row.
	await show()
	await show('a')
	act(() => archive?.add({ ...row('y', 'Just archived'), projectId: 'a' }))
	await answer([row('x', 'New name')])
	expect(shown()).toContain('Just archived')
	act(() => flushSync(() => root.unmount()))
})
