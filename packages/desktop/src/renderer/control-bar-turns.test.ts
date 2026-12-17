import { expect, it } from 'vitest'
import { MicrophoneTurns } from './control-bar-turns.js'
it('distinguishes fresh sustained microphone activity from quiet, stale and single impulses', () => {
	const turns = new MicrophoneTurns()
	for (const at of [50, 100, 150]) turns.sample(0.001, at)
	expect(turns.recent(150)).toBeUndefined()
	turns.sample(0.1, 200)
	expect(turns.recent(200)).toBeUndefined()
	for (const at of [800, 850, 900, 950]) turns.sample(0.03, at)
	expect(turns.recent(1200)).toBe(1)
	expect(turns.recent(5480)).toBe(1)
	expect(turns.recent(6951)).toBeUndefined()
	for (const at of [7000, 7050, 7100]) turns.sample(0.06, at)
	expect(turns.recent(7300)).toBe(2)
})

it('invalidates an old turn immediately when a separate utterance starts', () => {
	const turns = new MicrophoneTurns()
	for (const at of [100, 132, 164]) turns.sample(0.03, at)
	expect(turns.recent(164)).toBe(1)
	turns.sample(0.03, 850)
	expect(turns.recent(850)).toBeUndefined()
	turns.sample(0.03, 882)
	turns.sample(0.03, 914)
	expect(turns.recent(914)).toBe(2)
})
