import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FolderCheckView } from '../shared/protocol.js'
import { type FolderCheckResult, folderCheckResult, useFolderCheck } from './folder-trust-dialog.js'
import { installMemoryPage } from './memory-page.test-support.js'

describe('the check of a picked folder', () => {
	let body: ReturnType<typeof installMemoryPage>
	beforeEach(() => {
		body = installMemoryPage()
	})
	afterEach(() => vi.unstubAllGlobals())

	it('is asked once for a folder however often the dialog is redrawn, and its answer is used', async () => {
		const answers: { token: string; answer: (view: FolderCheckView) => void }[] = []
		let seen: FolderCheckResult = { state: 'checking' }
		function Watch({ token }: { token: string }) {
			// A new function at every draw, as the window hands the dialog one.
			seen = useFolderCheck(token, (asked) => {
				return new Promise((answer) => answers.push({ token: asked, answer }))
			})
			return null
		}
		const root = createRoot(body as unknown as Element)
		const draw = (token: string) =>
			act(() => flushSync(() => root.render(createElement(Watch, { token }))))
		for (let redraw = 0; redraw < 5; redraw++) draw('first')
		expect(answers.map((item) => item.token)).toEqual(['first'])
		expect(seen.state).toBe('checking')

		await act(async () => answers[0]?.answer({ found: ['1 hook'] }))
		for (let redraw = 0; redraw < 3; redraw++) draw('first')
		expect(seen).toEqual({ state: 'done', view: { found: ['1 hook'] } })
		expect(answers).toHaveLength(1)

		// Another folder is asked about, and nothing is known of it until its own answer.
		draw('second')
		draw('second')
		expect(answers.map((item) => item.token)).toEqual(['first', 'second'])
		expect(seen.state).toBe('checking')
		await act(async () => answers[1]?.answer({ found: [] }))
		expect(seen).toEqual({ state: 'done', view: { found: [] } })
		act(() => flushSync(() => root.unmount()))
	})
})

describe('folderCheckResult', () => {
	it('is checking until main answers', () => {
		expect(folderCheckResult(undefined, false)).toEqual({ state: 'checking' })
	})
	it('is done with what was found', () => {
		const view = { found: ['1 hook'] }
		expect(folderCheckResult(view, false)).toEqual({ state: 'done', view })
	})
	it('is failed when main says the check could not run, or the call itself failed', () => {
		expect(folderCheckResult({ found: [], failed: true }, false).state).toBe('failed')
		expect(folderCheckResult(undefined, true).state).toBe('failed')
	})
})
