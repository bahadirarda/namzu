import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderToScreen } from './support/screen.js'

const clipboard = vi.hoisted(() => ({
	answer: (_text: string): void => {},
	reads: 0,
}))

vi.mock('../../integrations/clipboard/text-read.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../integrations/clipboard/text-read.js')>()),
	readClipboardContent: () => {
		clipboard.reads += 1
		return new Promise((resolve) => {
			clipboard.answer = (text) => resolve({ kind: 'text', text })
		})
	},
}))

const { Composer } = await import('../Composer.js')

const mounted: { unmount: () => Promise<void> }[] = []
afterEach(async () => {
	for (const screen of mounted.splice(0)) await screen.unmount()
})

async function open(props: { disabled?: boolean } = {}) {
	clipboard.reads = 0
	const onSubmit = vi.fn()
	const click: { current: (() => void) | null } = { current: null }
	const screen = await renderToScreen(
		<Composer history={[]} onSubmit={onSubmit} clipboardPasteRef={click} {...props} />,
		{ cols: 80, rows: 20 },
	)
	mounted.push(screen)
	const drawn = async () => {
		await screen.waitForRender()
		return screen.viewport().join('\n')
	}
	return { screen, onSubmit, click, drawn }
}

describe('a right click on the message box', () => {
	it('puts the clipboard at the cursor, with its line breaks as text', async () => {
		const { screen, onSubmit, click, drawn } = await open()
		screen.press('see ')
		await drawn()
		click.current?.()
		clipboard.answer('first\r\nsecond')
		await vi.waitFor(async () => expect(await drawn()).toContain('second'))
		expect(await drawn()).toContain('see first')
		expect(onSubmit).not.toHaveBeenCalled()
	})

	it('does not send on Enter before the text has arrived', async () => {
		const { screen, onSubmit, click, drawn } = await open()
		screen.press('look')
		await drawn()
		click.current?.()
		screen.press('\r')
		await drawn()
		expect(onSubmit).not.toHaveBeenCalled()
		clipboard.answer(' here')
		await vi.waitFor(async () => expect(await drawn()).toContain('look here'))
	})

	it('drops the paste when the person types on', async () => {
		const { screen, click, drawn } = await open()
		click.current?.()
		screen.press('typed')
		await drawn()
		clipboard.answer('late')
		await Promise.resolve()
		expect(await drawn()).toContain('typed')
		expect(await drawn()).not.toContain('late')
	})

	it('reads nothing while the box takes no input', async () => {
		const { click, drawn } = await open({ disabled: true })
		await drawn()
		click.current?.()
		expect(clipboard.reads).toBe(0)
	})
})
