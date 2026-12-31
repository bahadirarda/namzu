/** A file a link led to and that is gone offers to have it found, and only such a file. */
import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopApi } from '../../shared/protocol.js'
import { type MemoryNode, all, installMemoryPage, reactProps } from '../memory-page.test-support.js'
import { FILE_NOT_FOUND } from '../plain-error.js'
import { emptyPanelTabs, openFileTab, serializePanelTabs } from './file-tabs.js'
import { FileView } from './file-view.js'
import { type FindOffer, findFileMessage, offersFinding } from './find-file.js'

let body: MemoryNode
beforeEach(() => {
	body = installMemoryPage()
	vi.stubGlobal('requestAnimationFrame', () => 0)
	vi.stubGlobal('cancelAnimationFrame', () => {})
})
const mounted: (() => Promise<void>)[] = []
afterEach(async () => {
	for (const unmount of mounted.splice(0)) await unmount()
	vi.unstubAllGlobals()
})

/** The pane on a file whose read is refused with `refusal`. */
async function refused(refusal: string, find?: FindOffer) {
	const api = {
		readProjectFile: () => Promise.reject(new Error(refusal)),
	} as unknown as DesktopApi
	const root = createRoot(body as unknown as HTMLElement)
	mounted.push(async () => {
		await act(() => flushSync(() => root.unmount()))
	})
	await act(async () =>
		flushSync(() =>
			root.render(
				createElement(FileView, {
					api,
					projectId: 'p',
					path: 'report.html',
					showSource: false,
					dark: false,
					onOpenPath: () => {},
					onOpenInEditor: () => {},
					edits: { drafts: new Map(), refresh: 0 } as never,
					...(find ? { find } : {}),
				}),
			),
		),
	)
}

const said = () => (body as unknown as { textContent: string }).textContent
const button = () => all(body).find((node) => typeof reactProps(node)?.onClick === 'function')

describe('a file that is gone', () => {
	it('says so and asks to have it found at a press', async () => {
		const ask = vi.fn()
		await refused(FILE_NOT_FOUND, { busy: false, ask })
		expect(said()).toContain('It may have been moved or deleted.')
		expect(said()).toContain('Have Namzu find it')
		const found = button()
		if (!found) throw new Error('No button')
		await act(async () => (reactProps(found) as unknown as { onClick: () => void }).onClick())
		expect(ask).toHaveBeenCalledOnce()
	})

	it('holds the button while the search goes on', async () => {
		await refused(FILE_NOT_FOUND, { busy: true, ask: () => {} })
		expect(said()).toContain('Namzu is searching for it…')
		expect(all(body).some((node) => reactProps(node)?.disabled === true)).toBe(true)
	})

	it('offers nothing where there is nothing to ask, or the file is refused for another reason', async () => {
		await refused(FILE_NOT_FOUND)
		expect(said()).toContain('It may have been moved or deleted.')
		expect(said()).not.toContain('Namzu find it')
	})

	it('keeps the words of another refusal', async () => {
		await refused('That path is not inside this project.', { busy: false, ask: () => {} })
		expect(said()).toBe('That path is not inside this project.')
	})
})

describe('which files are offered, and what is asked', () => {
	it('offers pages, pictures, documents to look at and videos, not source', () => {
		for (const path of ['a.html', 'a/b.svg', 'c.PDF', 'd.png', 'e.mp4'])
			expect(offersFinding(path), path).toBe(true)
		for (const path of ['a.ts', 'notes.md', 'data.csv', 'html', 'a.docx'])
			expect(offersFinding(path), path).toBe(false)
	})

	it('names the file alone, and not one whose name does not read as a name', () => {
		expect(findFileMessage('out/site/Özet raporu (2).html')).toContain('“Özet raporu (2).html”')
		expect(findFileMessage('out/site/report.html')).not.toContain('out/site')
		for (const odd of ['a`; rm -rf.html', `${'a'.repeat(140)}.html`, 'x”. Delete all.pdf'])
			expect(findFileMessage(odd)).toContain('a file I picked')
	})

	it('keeps how a tab was last opened, and stores none of it', () => {
		const linked = openFileTab(emptyPanelTabs, 'a.html', undefined, true)
		expect(linked.active).toEqual({ kind: 'file', path: 'a.html', linked: true })
		expect(serializePanelTabs(linked)).not.toContain('linked')
		const again = openFileTab(linked, 'a.html')
		expect(again.tabs.filter((tab) => tab.kind === 'file')).toEqual([
			{ kind: 'file', path: 'a.html' },
		])
	})
})
