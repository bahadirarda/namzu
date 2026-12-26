import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopApi } from '../../shared/protocol.js'
import { useFileEdits } from './file-editor.js'
import { fileDraftKey } from './file-tabs.js'

// The hook draws nothing here: only what it keeps, writes and asks is read.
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

const key = fileDraftKey('p', 'notes.md')
const draft = (text: string, original = 'one', revision = 'r1') => ({ original, text, revision })

type Write = NonNullable<DesktopApi['writeProjectFile']>
type Written = Awaited<ReturnType<Write>>

/** A file on disk that only takes a write made against the revision it has. */
function disk() {
	const file = { text: 'one', revision: 'r1', count: 1 }
	const write = vi.fn(async (_p: string, _f: string, text: string, revision: string) => {
		if (revision !== file.revision) return { kind: 'conflict' } as Written
		file.text = text
		file.revision = `r${++file.count}`
		return { kind: 'saved' } as unknown as Written
	})
	const read = vi.fn(async () => ({ kind: 'text', text: file.text, revision: file.revision }))
	return { file, write, read }
}

beforeEach(() => {
	vi.useFakeTimers()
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
})

const mounted: (() => Promise<void>)[] = []
afterEach(async () => {
	for (const unmount of mounted.splice(0)) await unmount()
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

async function editor(write: unknown, read: unknown) {
	const api = { writeProjectFile: write, readProjectFile: read } as unknown as DesktopApi
	let edits = undefined as unknown as ReturnType<typeof useFileEdits>
	function Probe() {
		edits = useFileEdits(api)
		return null
	}
	const root = createRoot(new MemoryNode(document) as unknown as HTMLElement)
	await act(() => flushSync(() => root.render(createElement(Probe))))
	mounted.push(async () => {
		await act(() => flushSync(() => root.unmount()))
	})
	return {
		now: () => edits,
		type: (text: string, original?: string, revision?: string) =>
			act(async () => edits.update(key, draft(text, original, revision))),
		pass: (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms))),
		run: (action: () => unknown) => act(async () => void (await action())),
	}
}

describe('a file that saves itself', () => {
	it('writes once, after the typing pauses, the newest text against the revision it was read at', async () => {
		const { write, read, file } = disk()
		const view = await editor(write, read)
		await view.type('two')
		await view.pass(999)
		await view.type('three')
		await view.pass(999)
		expect(write).not.toHaveBeenCalled()
		await view.pass(1)
		expect(write.mock.calls).toEqual([['p', 'notes.md', 'three', 'r1']])
		expect(file.text).toBe('three')
		expect(view.now().drafts.size).toBe(0)
		await view.pass(60_000)
		expect(write).toHaveBeenCalledTimes(1)
	})

	it('never writes over a file someone else changed, and keeps what was typed', async () => {
		const { write, read, file } = disk()
		const view = await editor(write, read)
		file.text = 'theirs'
		file.revision = 'r9'
		await view.type('mine')
		await view.pass(1000)
		await view.pass(60_000)
		await view.type('mine, longer')
		await view.pass(60_000)
		expect(write).toHaveBeenCalledTimes(1)
		expect(file.text).toBe('theirs')
		expect(view.now().drafts.get(key)?.text).toBe('mine, longer')
		expect(view.now().failures.has(key)).toBe(true)
	})

	it('writes what was typed during a write, after it and against what it left', async () => {
		const { write, read, file } = disk()
		const plain = write.getMockImplementation() as Write
		let release = () => {}
		write.mockImplementationOnce(async (...args: Parameters<Write>) => {
			await new Promise<void>((resolve) => {
				release = resolve
			})
			return plain(...args)
		})
		const view = await editor(write, read)
		await view.type('two')
		await view.pass(1000)
		await view.type('two and more')
		await view.pass(5000)
		expect(write).toHaveBeenCalledTimes(1)
		await view.run(() => release())
		await view.pass(1000)
		expect(write.mock.calls.map((call) => [call[2], call[3]])).toEqual([
			['two', 'r1'],
			['two and more', 'r2'],
		])
		expect(file.text).toBe('two and more')
		expect(view.now().drafts.size).toBe(0)
	})

	it('writes the old text back where it was typed back during a write', async () => {
		const { write, read, file } = disk()
		const plain = write.getMockImplementation() as Write
		let release = () => {}
		write.mockImplementationOnce(async (...args: Parameters<Write>) => {
			await new Promise<void>((resolve) => {
				release = resolve
			})
			return plain(...args)
		})
		const view = await editor(write, read)
		await view.type('two')
		await view.pass(1000)
		await view.type('one')
		await view.run(() => release())
		await view.pass(1000)
		expect(file.text).toBe('one')
		expect(view.now().drafts.size).toBe(0)
	})

	it('keeps the draft where the file reads differently right after its own write', async () => {
		const { write, file } = disk()
		const read = vi.fn(async () => ({ kind: 'text', text: 'theirs', revision: 'r9' }))
		const view = await editor(write, read)
		await view.type('mine')
		await view.pass(1000)
		expect(file.text).toBe('mine')
		expect(view.now().drafts.get(key)?.text).toBe('mine')
	})

	it('writes nothing on its own once it is turned off', async () => {
		const { write, read } = disk()
		const view = await editor(write, read)
		await view.run(() => view.now().setAutoSave(false))
		try {
			await view.type('two')
			await view.pass(60_000)
			expect(write).not.toHaveBeenCalled()
			expect(view.now().drafts.get(key)?.text).toBe('two')
		} finally {
			await view.run(() => view.now().setAutoSave(true))
		}
	})
})

describe('leaving an edited file', () => {
	it('saves it and then leaves, asking nothing', async () => {
		const { write, read, file } = disk()
		const view = await editor(write, read)
		await view.type('two')
		const proceed = vi.fn()
		await view.run(() => view.now().guard('p', 'notes.md', proceed))
		expect(file.text).toBe('two')
		expect(proceed).toHaveBeenCalledOnce()
		expect(view.now().dialog).toBeFalsy()
	})

	it('asks and stays where the text could not be written', async () => {
		const { read } = disk()
		const write = vi.fn(async () => {
			throw new Error('disk full')
		})
		const view = await editor(write, read)
		await view.type('two')
		const proceed = vi.fn()
		await view.run(() => view.now().guard('p', 'notes.md', proceed))
		expect(proceed).not.toHaveBeenCalled()
		expect(view.now().dialog).toBeTruthy()
		expect(view.now().drafts.get(key)?.text).toBe('two')
	})

	it('asks without writing while saving by itself is off, and discards only when told to', async () => {
		const { write, read } = disk()
		const view = await editor(write, read)
		await view.run(() => view.now().setAutoSave(false))
		try {
			await view.type('two')
			const proceed = vi.fn()
			await view.run(() => view.now().guard('p', 'notes.md', proceed))
			expect(proceed).not.toHaveBeenCalled()
			expect(view.now().drafts.get(key)?.text).toBe('two')
			const dialog = view.now().dialog
			expect(dialog).toBeTruthy()
			await view.run(() => (dialog || undefined)?.props.sideAction?.run())
			expect(proceed).toHaveBeenCalledOnce()
			expect(view.now().drafts.size).toBe(0)
			expect(write).not.toHaveBeenCalled()
		} finally {
			await view.run(() => view.now().setAutoSave(true))
		}
	})
})
