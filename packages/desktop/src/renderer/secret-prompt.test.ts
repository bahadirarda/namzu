import { type ReactElement, act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SecretPromptView } from '../shared/protocol.js'
import { type MemoryNode, all, installMemoryPage, reactProps } from './memory-page.test-support.js'
import { SecretPromptCard, useSecretPrompts } from './secret-prompt.js'

/** The box for a command's password: whose conversation it is in, and where the answer goes. */

const prompt = (requestId: string): SecretPromptView => ({
	requestId,
	prompt: `Password for ${requestId}:`,
	program: 'ssh',
	command: 'ssh host',
})

let body: MemoryNode
beforeEach(() => {
	body = installMemoryPage()
})
const mounted: (() => Promise<void>)[] = []
afterEach(async () => {
	for (const unmount of mounted.splice(0)) await unmount()
	vi.unstubAllGlobals()
})

type CardProps = { prompt: SecretPromptView; onAnswer: (answer: string | null) => void }

async function boxes(read?: (sessionId: string) => Promise<readonly SecretPromptView[]>) {
	const answers: [string, string, string | null][] = []
	const answer = async (session: string, request: string, value: string | null) => {
		answers.push([session, request, value])
	}
	let state: ReturnType<typeof useSecretPrompts> | undefined
	function Host({ session }: { session: string }) {
		state = useSecretPrompts(answer, session, read)
		return null
	}
	const root = createRoot(body as unknown as HTMLElement)
	mounted.push(async () => {
		await act(() => flushSync(() => root.unmount()))
	})
	const show = (session: string) =>
		act(async () => flushSync(() => root.render(createElement(Host, { session }))))
	await show('one')
	return {
		answers,
		show,
		hear: (event: Parameters<NonNullable<typeof state>['hear']>[0]) =>
			act(async () => state?.hear(event)),
		card: () => (state?.card as ReactElement<CardProps> | undefined)?.props,
	}
}

describe('a password box', () => {
	it('stands only in the conversation whose command asks, and answers that one', async () => {
		const view = await boxes()
		await view.hear({ kind: 'secret-prompt', sessionId: 'two', prompt: prompt('r2') })
		expect(view.card()).toBeUndefined()
		await view.hear({ kind: 'secret-prompt', sessionId: 'one', prompt: prompt('r1') })
		expect(view.card()?.prompt.requestId).toBe('r1')
		await view.show('two')
		expect(view.card()?.prompt.requestId).toBe('r2')
		await act(async () => view.card()?.onAnswer('typed'))
		expect(view.answers).toEqual([['two', 'r2', 'typed']])
		expect(view.card()).toBeUndefined()
		await view.show('one')
		expect(view.card()?.prompt.requestId).toBe('r1')
	})

	it('takes down the box of a program that stopped waiting, and shows the next', async () => {
		const view = await boxes()
		await view.hear({ kind: 'secret-prompt', sessionId: 'one', prompt: prompt('r1') })
		await view.hear({ kind: 'secret-prompt', sessionId: 'one', prompt: prompt('r3') })
		await view.hear({ kind: 'secret-closed', sessionId: 'one', requestId: 'r1' })
		expect(view.card()?.prompt.requestId).toBe('r3')
		await act(async () => view.card()?.onAnswer(null))
		expect(view.answers).toEqual([['one', 'r3', null]])
		expect(view.card()).toBeUndefined()
	})

	it('is read again by a window that loaded while a command waited', async () => {
		const view = await boxes(async (session) => (session === 'one' ? [prompt('r1')] : []))
		expect(view.card()?.prompt.requestId).toBe('r1')
		await view.show('two')
		expect(view.card()).toBeUndefined()
	})

	it('takes an Escape handed to the card itself, from outside it, as a cancel', async () => {
		const answers: (string | null)[] = []
		const root = createRoot(body as unknown as HTMLElement)
		mounted.push(async () => {
			await act(() => flushSync(() => root.unmount()))
		})
		await act(async () =>
			flushSync(() =>
				root.render(
					createElement(SecretPromptCard, {
						prompt: prompt('r1'),
						onAnswer: (value) => answers.push(value),
					}),
				),
			),
		)
		const card = all(body).find((node) => node.attributes.has('data-secret-prompt'))
		if (!card) throw new Error('No card was drawn.')
		const key = { key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn() }
		await act(async () => reactProps(card).onKeyDown?.(key))
		expect(answers).toEqual([null])
		expect(key.preventDefault).toHaveBeenCalled()
	})

	it('hides what is typed and takes no focus by itself', () => {
		const html = renderToStaticMarkup(
			createElement(SecretPromptCard, { prompt: prompt('r1'), onAnswer: () => {} }),
		)
		expect(html).toContain('type="password"')
		expect(html.toLowerCase()).not.toContain('autofocus')
		expect(html).toContain('Password for r1:')
		expect(html).toContain('ssh host')
	})
})
