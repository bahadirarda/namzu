import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installMemoryPage } from './memory-page.test-support.js'
import { SUGGESTING_TITLE, useTitleSuggestion } from './title-suggestion.js'

type Field = ReturnType<typeof useTitleSuggestion>

let body: ReturnType<typeof installMemoryPage>
beforeEach(() => {
	body = installMemoryPage()
})
afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

const press = (more: Partial<Record<'shiftKey' | 'ctrlKey' | 'composing', boolean>> = {}) => {
	const event = {
		key: 'Tab',
		shiftKey: more.shiftKey ?? false,
		ctrlKey: more.ctrlKey ?? false,
		metaKey: false,
		altKey: false,
		nativeEvent: { isComposing: more.composing ?? false },
		preventDefault: vi.fn(),
		stopPropagation: vi.fn(),
	}
	return event as typeof event & Parameters<Field['take']>[0]
}

function mount(suggest: (() => Promise<string | null>) | undefined) {
	const seen: { field?: Field } = {}
	const write = vi.fn()
	function Probe({ value, ask }: { value: string; ask: typeof suggest }) {
		seen.field = useTitleSuggestion(value, ask, write)
		return null
	}
	const root = createRoot(body as unknown as Element)
	const draw = (value: string, ...ask: [(typeof suggest | undefined)?]) =>
		act(async () =>
			root.render(createElement(Probe, { value, ask: ask.length ? ask[0] : suggest })),
		)
	return { draw, write, field: () => seen.field as Field }
}

it('asks once when the field is emptied, offers the name and lets Tab take it', async () => {
	let answer!: (title: string | null) => void
	const suggest = vi.fn(
		() =>
			new Promise<string | null>((resolve) => {
				answer = resolve
			}),
	)
	const { draw, write, field } = mount(suggest)
	await draw('Old name')
	expect(suggest).not.toHaveBeenCalled()
	await draw('')
	expect(field().placeholder).toBe(SUGGESTING_TITLE)
	expect(field().take(press())).toBe(false)
	await act(async () => answer('Retry test'))
	expect(field().placeholder).toBe('Retry test')
	expect(field().badge).not.toBeNull()
	for (const held of [{ shiftKey: true }, { ctrlKey: true }, { composing: true }])
		expect(field().take(press(held))).toBe(false)
	const tab = press()
	expect(field().take(tab)).toBe(true)
	expect(write).toHaveBeenCalledWith('Retry test')
	expect(tab.preventDefault).toHaveBeenCalled()
	// Typed over and emptied again: the same answer, not a second request.
	await draw('Retry')
	expect(field().placeholder).toBeUndefined()
	await draw('')
	expect(field().placeholder).toBe('Retry test')
	expect(suggest).toHaveBeenCalledTimes(1)
})

it('leaves the field blank when no name comes', async () => {
	const { draw, field } = mount(async () => {
		throw new Error('no model')
	})
	await draw('')
	expect(field().placeholder).toBeUndefined()
	expect(field().badge).toBeNull()
})

it('does not carry an answer into the next edit', async () => {
	const answers: ((title: string) => void)[] = []
	const suggest = () =>
		new Promise<string | null>((resolve) => {
			answers.push(resolve)
		})
	const { draw, field } = mount(suggest)
	await draw('')
	await draw('', undefined)
	await draw('', suggest)
	await act(async () => answers[0]?.('From the edit before'))
	expect(field().placeholder).toBe(SUGGESTING_TITLE)
})
