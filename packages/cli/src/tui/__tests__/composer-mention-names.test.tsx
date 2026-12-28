import { render } from 'ink-testing-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Composer } from '../Composer.js'

/** The box asks for the names `@` offers when `@` opens, and when it holds a conversation's name. */

const mounted: { unmount: () => void }[] = []
// Ink draws at most once per ~33 ms; move the fake clock past a draw.
const settle = () => vi.advanceTimersByTimeAsync(70)

beforeEach(() => {
	vi.useFakeTimers()
})
afterEach(() => {
	for (const harness of mounted) harness.unmount()
	mounted.length = 0
	vi.useRealTimers()
})

async function typed(history: string[], keys: string[]) {
	const onMentionOpen = vi.fn()
	const harness = render(
		<Composer history={history} onSubmit={vi.fn()} onMentionOpen={onMentionOpen} />,
	)
	mounted.push(harness)
	await settle()
	for (const key of keys) {
		harness.stdin.write(key)
		await settle()
	}
	return onMentionOpen
}

describe('asking for the names `@` offers', () => {
	it('is not done by plain typing', async () => {
		expect(await typed([], ['h', 'i'])).not.toHaveBeenCalled()
	})

	it('is done when `@` opens', async () => {
		expect(await typed([], ['@'])).toHaveBeenCalled()
	})

	it('is done when a recalled message names a conversation', async () => {
		const up = '\u001B[A'
		const asked = await typed(['go on with @"Release (conversation)" now'], [up])
		expect(asked).toHaveBeenCalled()
	})
})
