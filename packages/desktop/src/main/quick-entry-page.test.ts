import { describe, expect, it } from 'vitest'
import { quickEntryPage, quickEntryUrl } from './quick-entry-page.js'

it('is one box to type in, submitted by Enter and closed by Escape, with no outside address', () => {
	const page = quickEntryPage()
	expect(page).toContain('<textarea id="line" rows="1"')
	expect(page).toContain("event.key==='Escape'")
	// Shift+Enter is a new line, so only a bare Enter sends.
	expect(page).toContain("event.key==='Enter'&&!event.isComposing&&!event.shiftKey")
	expect(page).toContain('window.quickEntry.submit')
	expect(page).not.toMatch(/https?:\/\//)
	expect(decodeURIComponent(quickEntryUrl().split(',')[1] ?? '')).toBe(page)
})

it('wears the look the main window has: dark by default, light when the window is light', () => {
	expect(quickEntryPage()).toContain('color-scheme:dark;--bg:#181818')
	expect(quickEntryPage({ appearance: 'light' })).toContain('color-scheme:light;--bg:#ffffff')
	expect(quickEntryPage()).not.toContain('prefers-color-scheme')
})

it('uses the app font, with the embedded face when one is given', () => {
	expect(quickEntryPage()).toContain('"Geist"')
	expect(quickEntryPage({ fontData: 'data:font/woff2;base64,AAAA' })).toContain(
		'src:url("data:font/woff2;base64,AAAA")',
	)
})

it('says the brand name in its title and its hint, and Namzu without a brand', async () => {
	const { setBrandForTest } = await import('./brand.js')
	expect(quickEntryPage()).toContain('placeholder="Ask Namzu something, then press Enter"')
	setBrandForTest({
		productName: 'DT Harness',
		shortName: 'DT Harness',
		agentName: 'DT Harness',
		tenant: 'DT Harness',
		trust: 'unverified',
		source: 'local',
	} as never)
	try {
		const page = quickEntryPage()
		expect(page).toContain('<title>DT Harness Quick Entry</title>')
		expect(page).toContain('placeholder="Ask DT Harness something, then press Enter"')
		expect(page).not.toContain('Namzu')
	} finally {
		setBrandForTest(null)
	}
})

describe('what Enter sends', () => {
	/** The page's own script over plain values: its box, its files and what it hands over. */
	function open() {
		const listeners: Record<string, (event: object) => void> = {}
		const node = () => ({
			value: '',
			style: {},
			hidden: false,
			scrollHeight: 22,
			selectionStart: 0,
			selectionEnd: 0,
			focus() {},
			append() {},
			setAttribute() {},
			addEventListener: (type: string, heard: (event: object) => void) => {
				listeners[type] = heard
			},
		})
		const nodes = new Map<string, ReturnType<typeof node>>()
		const byId = (id: string) => {
			const known = nodes.get(id) ?? node()
			nodes.set(id, known)
			return known
		}
		const made: (ReturnType<typeof node> & { onclick?: () => void })[] = []
		const sent: { text: string; files: { name: string }[] }[] = []
		let answer = (_value?: object) => {}
		const quickEntry = {
			submit: (entry: (typeof sent)[number]) => {
				sent.push(entry)
				return new Promise<object | undefined>((done) => {
					answer = done
				})
			},
		}
		const script = /<script>([\s\S]*)<\/script>/.exec(quickEntryPage())?.[1] ?? ''
		new Function('window', 'document', 'addEventListener', script)(
			{ quickEntry },
			{ getElementById: byId, createElement: () => made[made.push(node()) - 1] },
			(type: string, heard: (event: object) => void) => {
				listeners[type] = heard
			},
		)
		const line = byId('line')
		const settled = () => new Promise<void>((done) => setImmediate(done))
		const problem = byId('problem') as ReturnType<typeof node> & { textContent?: string }
		return {
			line,
			sent,
			said: () => (problem.hidden ? '' : problem.textContent),
			/** Takes out the file drawn last. */
			removeFile: () =>
				made
					.filter((element) => element.onclick)
					.at(-1)
					?.onclick?.(),
			settled,
			answer: (value?: object) => {
				answer(value)
				return settled()
			},
			type: (words: string) => {
				line.value = words
				listeners.input?.({ inputType: 'insertText' })
			},
			enter: async (repeat = false) => {
				listeners.keydown?.({ key: 'Enter', target: line, repeat, preventDefault() {} })
				await settled()
			},
			/** Drops a file, whose bytes are there once the answer is called. */
			drop: (name: string) => {
				let read = (_bytes: ArrayBuffer) => {}
				const arrayBuffer = () =>
					new Promise<ArrayBuffer>((done) => {
						read = done
					})
				listeners.drop?.({
					dataTransfer: { files: [{ name, size: 2, arrayBuffer }] },
					preventDefault() {},
				})
				return () => {
					read(new ArrayBuffer(2))
					return settled()
				}
			},
		}
	}

	it('is what it was pressed on: words changed while a file is read go with the next Enter', async () => {
		const box = open()
		box.type('send this')
		const read = box.drop('a.txt')
		await box.enter()
		box.type('send this, no, wait')
		await read()
		expect(box.sent).toEqual([])
		expect(box.line.value).toBe('send this, no, wait')
		expect(box.said()).toMatch(/^Not sent: /)
		box.type('send this, no, wait a moment')
		expect(box.said()).toMatch(/^Not sent: /)
		box.type('send this, no, wait')
		await box.enter()
		expect(box.said()).toBe('')
		expect(box.sent).toMatchObject([{ text: 'send this, no, wait', files: [{ name: 'a.txt' }] }])
		await box.answer()
		expect(box.line.value).toBe('')
	})

	it('goes by itself once the file is read where nothing was changed, and once', async () => {
		const box = open()
		box.type('send this')
		const read = box.drop('a.txt')
		await box.enter()
		await box.enter(true)
		await read()
		await box.enter()
		expect(box.sent).toMatchObject([{ text: 'send this', files: [{ name: 'a.txt' }] }])
	})

	it('does not throw away words written while the message is handed over', async () => {
		const box = open()
		box.type('first')
		await box.enter()
		box.type('first and more')
		const read = box.drop('late.txt')
		await box.answer()
		expect(box.sent).toHaveLength(1)
		expect(box.said()).toBe('')
		// What was sent is gone from the box: the next Enter does not send it again.
		expect(box.line.value).toBe('and more')
		await read()
		await box.enter()
		expect(box.sent[1]).toMatchObject({ text: 'and more', files: [{ name: 'late.txt' }] })
		await box.answer()
		expect(box.line.value).toBe('')
	})

	it('keeps the whole of words that were changed before their end on the way', async () => {
		const box = open()
		box.type('first')
		await box.enter()
		box.type('at first')
		await box.answer()
		expect(box.line.value).toBe('at first')
	})

	it('no longer says that nothing was sent once the box is emptied', async () => {
		const box = open()
		box.type('send this')
		const read = box.drop('a.txt')
		await box.enter()
		box.type('send')
		await read()
		box.removeFile()
		expect(box.said()).toMatch(/^Not sent: /)
		box.type('')
		expect(box.said()).toBe('')
	})

	it('is not sent by an Enter that is still held down', async () => {
		const box = open()
		box.type('words')
		await box.enter(true)
		expect(box.sent).toEqual([])
	})
})
