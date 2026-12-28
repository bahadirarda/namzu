import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type MemoryNode, all, installMemoryPage } from './memory-page.test-support.js'
import { OutputCardsContext } from './output-card.js'
import { ReplyImage } from './reply-picture.js'

let body: MemoryNode
beforeEach(() => {
	vi.useFakeTimers()
	body = installMemoryPage()
})
afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

/** A reply with one picture file, drawn as blocks that a change in its text makes anew. */
function reply() {
	const read = vi.fn(async () => ({ image: 'data:image/png;base64,AAAA' }))
	const root = createRoot(body as unknown as HTMLElement)
	const context = { api: { readSessionOutput: read }, sessionId: 's' }
	const draw = (block: string | undefined) =>
		act(async () => {
			flushSync(() =>
				root.render(
					createElement(
						OutputCardsContext.Provider,
						{ value: context as never },
						block
							? createElement('p', { key: block }, createElement(ReplyImage, { src: 'chart.png' }))
							: null,
					),
				),
			)
		})
	const picture = () =>
		all(body)
			.find((node) => node.tagName === 'IMG')
			?.attributes.get('src')
	return { read, draw, picture, unmount: () => act(async () => flushSync(() => root.unmount())) }
}

/** The host takes its time from now on. */
const neverAnswers = () => new Promise<never>(() => {})

describe('a picture in a reply', () => {
	it('stays drawn while the block that replaces its own reads the file again', async () => {
		const r = reply()
		await r.draw('first')
		expect(r.picture()).toBe('data:image/png;base64,AAAA')
		r.read.mockImplementation(neverAnswers)
		await r.draw('second')
		expect(r.picture()).toBe('data:image/png;base64,AAAA')
		expect(r.read).toHaveBeenCalledTimes(2)
		await r.unmount()
	})

	it('is not kept for one drawn later, as its file may have changed', async () => {
		const r = reply()
		await r.draw('first')
		await r.draw(undefined)
		await act(() => vi.advanceTimersByTimeAsync(0))
		r.read.mockImplementation(neverAnswers)
		await r.draw('later')
		expect(r.picture()).toBeUndefined()
		await r.unmount()
	})
})
