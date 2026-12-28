import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import {
	EditMessageAction,
	ForkMessageAction,
	MessageActions,
	RewindMessageAction,
	wholeWriter,
} from './message-actions.js'
import { MessageFooter } from './message.js'

const render = (props: Parameters<typeof MessageActions>[0]) =>
	renderToStaticMarkup(createElement(MessageActions, props))

// Owner decision (2026-12-06): a reply's row reads Copy, then its other buttons, then Retry; its time closes the row.
it('keeps the settled row: Copy reply, then Retry, nothing else', () => {
	const html = render({ text: 'hello', onRetry: () => {} })
	expect(html.indexOf('aria-label="Retry"')).toBeGreaterThan(-1)
	expect(html.indexOf('aria-label="Copy reply"')).toBeLessThan(html.indexOf('aria-label="Retry"'))
	expect(html).toContain('class="message-actions"')
})

it('has no Retry without a handler, and Copy is disabled for empty text', () => {
	const html = render({ text: '' })
	expect(html).not.toContain('aria-label="Retry"')
	expect(html).toMatch(/aria-label="Copy reply"[^>]*disabled/)
})

it('can rename and disable Retry, rename Copy and carry quiet items after Copy', () => {
	const html = render({
		text: 'x',
		onRetry: () => {},
		retryLabel: 'Retry with GPT-5',
		retryDisabled: true,
		copyLabel: 'Copy',
		className: 'message-actions-wrap',
		after: createElement('span', null, 'tail'),
	})
	expect(html).toContain('aria-label="Retry with GPT-5"')
	expect(html).toContain('aria-label="Copy"')
	expect(html).toContain('class="message-actions message-actions-wrap"')
	expect(html.indexOf('aria-label="Copy"')).toBeLessThan(html.indexOf('tail'))
})

it('puts a reply row as Copy, the quiet buttons, Retry and then the time', () => {
	const html = renderToStaticMarkup(
		createElement(
			MessageFooter,
			{ time: { at: Date.now(), source: 'host' }, direction: 'received' },
			createElement(
				MessageActions,
				{ text: 'x', onRetry: () => {} },
				createElement(ForkMessageAction, { onFork: () => {}, label: 'Branch from here' }),
			),
		),
	)
	const at = (needle: string) => html.indexOf(needle)
	expect(at('aria-label="Copy reply"')).toBeLessThan(at('aria-label="Branch from here"'))
	expect(at('aria-label="Branch from here"')).toBeLessThan(at('aria-label="Retry"'))
	expect(at('aria-label="Retry"')).toBeLessThan(at('<time'))
	expect(html).toContain('Just now')
})

it("puts the person's own row as the time, Copy, Fork, Rewind and Edit", () => {
	const html = renderToStaticMarkup(
		createElement(
			MessageFooter,
			{ time: { at: Date.now(), source: 'host' }, direction: 'sent' },
			createElement(MessageActions, { text: 'x', copyLabel: 'Copy message' }),
			createElement(ForkMessageAction, { onFork: () => {} }),
			createElement(RewindMessageAction, { onRestore: () => {}, disabled: false }),
			createElement(EditMessageAction, { onEdit: () => {} }),
		),
	)
	const order = [
		'<time',
		'aria-label="Copy message"',
		'aria-label="Fork from here"',
		'aria-label="Rewind to here"',
		'aria-label="Edit message"',
	].map((needle) => html.indexOf(needle))
	expect(order.every((index) => index >= 0)).toBe(true)
	expect([...order].sort((a, b) => a - b)).toEqual(order)
})

it('keeps a disabled Rewind reachable, so its reason can show on hover and focus', () => {
	const html = renderToStaticMarkup(
		createElement(RewindMessageAction, {
			onRestore: () => {},
			disabled: true,
			reason: 'Namzu is working.',
		}),
	)
	expect(html).toContain('aria-label="Rewind to here"')
	expect(html).toContain('aria-disabled="true"')
	expect(html).not.toMatch(/ disabled(=|>)/)
})

it('copies the whole of a message of which only the start is held, not the start', async () => {
	const written: string[] = []
	vi.stubGlobal('window', {
		namzu: { copyText: async (value: string) => void written.push(value) },
	})
	const read = vi.fn(async (id: string) => `all of ${id}`)
	await wholeWriter(read, 'message-1')()
	expect(written).toEqual(['all of message-1'])
	expect(read).toHaveBeenCalledWith('message-1')
	vi.unstubAllGlobals()
})
