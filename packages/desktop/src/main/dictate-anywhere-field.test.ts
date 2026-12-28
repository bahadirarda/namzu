import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import {
	FRAME_PASSWORD_SCRIPT,
	OWN_FIELD_SCRIPT,
	OWN_PLACE_SCRIPT,
	ownDictationField,
} from './dictate-anywhere-field.js'
import { pillBounds } from './dictate-anywhere-window.js'

vi.mock('electron', () => ({
	BrowserWindow: class {},
	ipcMain: {},
	screen: {},
	session: {},
}))

/** A page with one focused element, as much of one as the two scripts ask about. */
function page(element: Record<string, unknown> | null, inside: string[] = []) {
	const document: Record<string, unknown> = { getSelection: () => null }
	const body = { tagName: 'BODY', ownerDocument: document }
	document.body = body
	const attributes: Record<string, string> = {}
	const field =
		element === null
			? body
			: {
					isConnected: true,
					closest: (selector: string) => (inside.includes(selector) ? {} : null),
					getAttribute: (name: string) => attributes[name] ?? null,
					ownerDocument: document,
					...element,
				}
	document.activeElement = field
	const world = { document }
	return {
		field: field as Record<string, unknown>,
		document,
		attributes,
		run: (code: string) => runInNewContext(code, world) as unknown,
	}
}

const input = (type: string, more: Record<string, unknown> = {}) => ({
	tagName: 'INPUT',
	type,
	value: 'Selam',
	selectionStart: 5,
	...more,
})

describe("what Namzu's own focused field is", () => {
	it('is text for a box that takes text, and nothing else', () => {
		for (const [element, kind] of [
			[{ tagName: 'TEXTAREA' }, 'text'],
			[input('text'), 'text'],
			[input('search'), 'text'],
			[{ tagName: 'DIV', isContentEditable: true }, 'text'],
			[input('password'), 'password'],
			[input('checkbox'), 'none'],
			[{ tagName: 'TEXTAREA', readOnly: true }, 'none'],
			[input('text', { disabled: true }), 'none'],
			[{ tagName: 'BUTTON', isContentEditable: false }, 'none'],
			[null, 'none'],
		] as const)
			expect(page(element).run(OWN_FIELD_SCRIPT), JSON.stringify(element)).toBe(kind)
	})

	it('is the terminal inside the terminal panel, whatever the box', () => {
		expect(page({ tagName: 'TEXTAREA' }, ['.xterm']).run(OWN_FIELD_SCRIPT)).toBe('terminal')
	})

	it('looks into a frame the page can read', () => {
		const inner = page(input('password'))
		expect(page({ tagName: 'IFRAME', contentDocument: inner.document }).run(OWN_FIELD_SCRIPT)).toBe(
			'password',
		)
	})

	it('looks into an open shadow root, and keeps the field found there', () => {
		const shown = page({ tagName: 'DIV' })
		const inside = (type: string) => ({
			...input(type),
			isConnected: true,
			closest: () => null,
			getAttribute: () => null,
			ownerDocument: shown.document,
		})
		shown.field.shadowRoot = { activeElement: inside('password') }
		expect(shown.run(OWN_FIELD_SCRIPT)).toBe('password')
		const text = inside('text')
		shown.field.shadowRoot = { activeElement: text }
		expect(shown.run(OWN_FIELD_SCRIPT)).toBe('text')
		expect(shown.run(OWN_PLACE_SCRIPT)).toEqual({ same: true, before: 'am' })
		shown.field.shadowRoot = { activeElement: inside('text') }
		expect(shown.run(OWN_PLACE_SCRIPT)).toEqual({ same: false })
	})

	it('is not in a framed field any more once the keyboard is back outside the frame', () => {
		const inner = page(input('text'))
		const shown = page({ tagName: 'IFRAME', contentDocument: inner.document })
		const frame = shown.document.activeElement
		expect(shown.run(OWN_FIELD_SCRIPT)).toBe('text')
		shown.document.activeElement = shown.document.body
		expect(shown.run(OWN_PLACE_SCRIPT)).toEqual({ same: false })
		shown.document.activeElement = frame
		expect(shown.run(OWN_PLACE_SCRIPT)).toMatchObject({ same: true })
	})

	it('asks a frame the page cannot read whether a password field has the keyboard', async () => {
		const outer = page({ tagName: 'IFRAME' })
		for (const [inside, kind] of [
			[input('password'), 'password'],
			[input('text'), 'none'],
			[null, 'none'],
		] as const) {
			const frame = page(inside)
			const field = await ownDictationField(
				{
					executeJavaScriptInIsolatedWorld: async (_world, scripts) =>
						outer.run(scripts[0]?.code ?? ''),
					focusedFrame: { executeJavaScript: async (code) => frame.run(code) },
					insertText: async () => {},
				},
				() => true,
			)
			expect(field.kind, JSON.stringify(inside)).toBe(kind)
		}
		expect(page(input('password')).run(FRAME_PASSWORD_SCRIPT)).toBe(true)
	})

	it('answers for the same field only, with what stands before its caret', () => {
		const shown = page(input('text', { value: 'Selam dostum', selectionStart: 6 }))
		shown.run(OWN_FIELD_SCRIPT)
		expect(shown.run(OWN_PLACE_SCRIPT)).toEqual({ same: true, before: 'm ' })
		shown.document.activeElement = shown.document.body
		expect(shown.run(OWN_PLACE_SCRIPT)).toEqual({ same: false })
	})

	it('does not type where the same box now holds another conversation', () => {
		const shown = page({ tagName: 'TEXTAREA', value: '', selectionStart: 0 })
		shown.attributes['data-draft-owner'] = 'project:p'
		shown.run(OWN_FIELD_SCRIPT)
		expect(shown.run(OWN_PLACE_SCRIPT)).toEqual({ same: true, before: '' })
		shown.attributes['data-draft-owner'] = 'session-2'
		expect(shown.run(OWN_PLACE_SCRIPT)).toEqual({ same: false })
	})

	it('does not type into a field that became a password field meanwhile', () => {
		const shown = page(input('text'))
		shown.run(OWN_FIELD_SCRIPT)
		shown.field.type = 'password'
		expect(shown.run(OWN_PLACE_SCRIPT)).toEqual({ same: false })
	})

	it('asks in a world of its own and inserts as an input method does', async () => {
		const answers: unknown[] = ['text', { same: true, before: 'a' }]
		const contents = {
			executeJavaScriptInIsolatedWorld: vi.fn(async (_world: number, _scripts: unknown) =>
				answers.shift(),
			),
			insertText: vi.fn(async () => {}),
		}
		const field = await ownDictationField(contents, () => true)
		expect(field.kind).toBe('text')
		expect(await field.place()).toEqual({ same: true, before: 'a' })
		await field.insert(' words')
		expect(contents.insertText).toHaveBeenCalledExactlyOnceWith(' words')
		expect(contents.executeJavaScriptInIsolatedWorld.mock.calls[0]?.[0]).not.toBe(0)
	})

	it('has moved once its window lost the keyboard, though the page keeps the element', async () => {
		let here = true
		const shown = page({ tagName: 'TEXTAREA', value: '', selectionStart: 0 })
		const field = await ownDictationField(
			{
				executeJavaScriptInIsolatedWorld: async (_world, scripts) =>
					shown.run(scripts[0]?.code ?? ''),
				insertText: async () => {},
			},
			() => here,
		)
		expect(await field.place()).toEqual({ same: true, before: '' })
		here = false
		expect(await field.place()).toEqual({ same: false, before: '' })
	})
})

describe('where the pill stands', () => {
	it('is centred, 16 px above the bottom of the work area of its display', () => {
		expect(
			pillBounds({ x: 1440, y: 25, width: 1920, height: 1055 }, { width: 72, height: 30 }),
		).toEqual({ x: 2364, y: 1034, width: 72, height: 30 })
	})
})
