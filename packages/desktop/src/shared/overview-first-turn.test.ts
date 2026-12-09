import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { OVERVIEW_FIRST_TURN_PREFIX } from './workflow-protocol.js'

/** The engine's own copy of the sentinel, which this app starts the first turn with. */
const ENGINE_FIRST_TURN = fileURLToPath(
	new URL('../../../cli/src/integrations/threads/first-turn.ts', import.meta.url),
)

describe('the Overview first turn sentinel', () => {
	it('is the same string in the app and in the engine, so the app’s request is the engine’s turn', async () => {
		const engine = (await import(/* @vite-ignore */ ENGINE_FIRST_TURN)) as {
			OVERVIEW_FIRST_TURN_PREFIX: string
		}
		expect(OVERVIEW_FIRST_TURN_PREFIX).toBe(engine.OVERVIEW_FIRST_TURN_PREFIX)
	}, 30_000)

	it('starts with a control character, so no message a person types can be taken for it', () => {
		expect(OVERVIEW_FIRST_TURN_PREFIX.startsWith('\u0001')).toBe(true)
	})
})
