import { describe, expect, it } from 'vitest'
import { threadsAtWorkNames } from './thread-work.js'

const thread = (name: string, state: string, startedAt: number) => ({ name, state, startedAt })

describe('the threads at work, by name', () => {
	it('names each thread that closing the engine would cut short', () => {
		const names = threadsAtWorkNames({
			threads: [
				thread('a', 'working', 1),
				thread('b', 'needs-you', 2),
				thread('c', 'queued', 3),
				{ ...thread('d', 'waiting-limit', 4), continuesAt: 9 },
				thread('e', 'done', 5),
			],
		})
		expect(names).toEqual(['a:1', 'b:2', 'c:3', 'd:4'])
		expect(threadsAtWorkNames(undefined)).toEqual([])
	})

	it('tells a thread started again from the one before it, at the same count', () => {
		const before = threadsAtWorkNames({ threads: [thread('a', 'working', 1)] })
		const again = threadsAtWorkNames({ threads: [thread('a', 'working', 7)] })
		const other = threadsAtWorkNames({ threads: [thread('b', 'working', 1)] })
		expect(again).toHaveLength(before.length)
		expect(again).not.toEqual(before)
		expect(other).not.toEqual(before)
	})
})
