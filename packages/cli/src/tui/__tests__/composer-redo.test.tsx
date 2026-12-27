import type { MessageAttachment } from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'

import { Composer } from '../Composer.js'
import { renderToScreen } from './support/screen.js'

/** Alt+Shift+Z puts back what undo took out: the text, and what is attached to it. */

const image: MessageAttachment = { data: 'aGVsbG8=', mediaType: 'image/png' }
const LEFT = '\x1b[D'
const BACKSPACE = '\x7f'
const UNDO = '\x1f'
const REDO = '\x1bZ'

async function open(draft?: { readonly text: string; readonly attachments: MessageAttachment[] }) {
	const onSubmit = vi.fn()
	const screen = await renderToScreen(
		<Composer
			history={[]}
			onSubmit={onSubmit}
			{...(draft ? { draftToRestore: { token: 1, ...draft } } : {})}
		/>,
		{ cols: 100, rows: 24 },
	)
	await screen.waitForRender()
	const press = async (...keys: string[]) => {
		for (const key of keys) {
			screen.press(key)
			await screen.waitForRender()
		}
	}
	const shown = () => screen.viewport().join('\n')
	const sent = async () => {
		await press('\r')
		expect(onSubmit).toHaveBeenCalledOnce()
		return onSubmit.mock.calls[0] as [string, readonly MessageAttachment[] | undefined]
	}
	return { press, shown, sent, unmount: () => screen.unmount() }
}

/** `look at [Image #1] now`, the image attached, and the marker then deleted. */
async function deletedMarker() {
	const composer = await open({ text: 'look at [Image #1] now', attachments: [image] })
	expect(composer.shown()).toContain('[Image #1]')
	await composer.press(LEFT, LEFT, LEFT, LEFT, BACKSPACE)
	expect(composer.shown()).not.toContain('Image #1')
	return composer
}

describe('redo in the message box', () => {
	it('takes the image out again with the marker it undid', async () => {
		const composer = await deletedMarker()
		try {
			await composer.press(UNDO)
			expect(composer.shown()).toContain('[Image #1]')
			await composer.press(REDO)
			expect(composer.shown()).not.toContain('Image #1')

			const [text, attachments] = await composer.sent()
			expect(text).toBe('look at  now')
			expect(attachments).toBeUndefined()
		} finally {
			await composer.unmount()
		}
	})

	it('and undo brings the image back once more', async () => {
		const composer = await deletedMarker()
		try {
			await composer.press(UNDO, REDO, UNDO)

			const [text, attachments] = await composer.sent()
			expect(text).toBe('look at [Image #1] now')
			expect(attachments).toEqual([image])
		} finally {
			await composer.unmount()
		}
	})

	it('puts back a pasted block whole', async () => {
		const composer = await open()
		const pasted = Array.from({ length: 14 }, (_, n) => `line ${n}`).join('\n')
		try {
			await composer.press(`\x1b[200~${pasted}\x1b[201~`, UNDO)
			expect(composer.shown()).not.toContain('Pasted text')
			await composer.press(REDO)
			expect(composer.shown()).toContain('[Pasted text #1')

			const [text] = await composer.sent()
			expect(text).toBe(pasted)
		} finally {
			await composer.unmount()
		}
	})
})
