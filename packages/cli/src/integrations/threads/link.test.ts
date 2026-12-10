import { describe, expect, it } from 'vitest'
import { linkedThreadSession } from './link.js'

const agent = (sessionId: string, description: string, spawnedAt = '2026-12-10T10:00:00.000Z') => ({
	sessionId,
	description,
	spawnedAt,
})
const thread = { title: 'Rain poem', startedAt: Date.parse('2026-12-10T09:59:50.000Z') }

describe('finding the conversation of an older thread record', () => {
	it('matches the one saved agent whose brief names the thread', () => {
		expect(
			linkedThreadSession(
				[
					agent(
						'a',
						'You are a thread of the project "Garden": one piece of its work, "Rain poem"',
					),
					agent(
						'b',
						'You are a thread of the project "Garden": one piece of its work, "Garden note"',
					),
					agent('c', 'Summarise the folder'),
				],
				thread,
			),
		).toBe('a')
		expect(linkedThreadSession([agent('t', 'Rain poem')], thread)).toBe('t')
	})

	it('finds nothing when two agents match, or none does', () => {
		const brief = 'one piece of its work, "Rain poem"'
		expect(linkedThreadSession([agent('a', brief), agent('b', brief)], thread)).toBeUndefined()
		expect(linkedThreadSession([agent('a', 'something else')], thread)).toBeUndefined()
		expect(linkedThreadSession([], thread)).toBeUndefined()
	})

	it('ignores an agent that began before the thread was recorded', () => {
		expect(
			linkedThreadSession(
				[agent('old', 'one piece of its work, "Rain poem"', '2026-12-01T10:00:00.000Z')],
				thread,
			),
		).toBeUndefined()
	})

	it('ignores an agent that began after the thread record last changed', () => {
		expect(
			linkedThreadSession([agent('later', 'Rain poem', '2026-12-10T12:00:00.000Z')], {
				...thread,
				updatedAt: Date.parse('2026-12-10T10:30:00.000Z'),
			}),
		).toBeUndefined()
	})
})
