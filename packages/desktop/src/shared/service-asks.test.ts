import { describe, expect, it } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from './projection.js'
import { readServiceAsk, serviceAskText } from './service-asks.js'

const asking = (thread: ThreadState, id: string, message = 'Which folder?') =>
	applyEvent(thread, {
		kind: 'permission',
		request: {
			id,
			sessionId: 's',
			projectId: 'p',
			calls: [],
			question: { questions: [{ id: `q-${id}` }], elicitation: { server: 'drive', message } },
		},
	} as never)

const answered = (thread: ThreadState, requestId: string) =>
	applyEvent(thread, { kind: 'permission-cleared', sessionId: 's', requestId } as never)

const lines = (thread: ThreadState) =>
	(thread.serviceAsks ?? []).map((line) => [line.id, serviceAskText(line)])

describe('the line a conversation shows while a connected service asks', () => {
	it('stands while the request is open and after it is answered, until the next message', () => {
		const open = asking(emptyThread(), 'a')
		expect(lines(open)).toEqual([['a', 'drive requests information: Which folder?']])

		const done = answered(open, 'a')
		expect(lines(done)).toEqual([['a', 'drive requested information: Which folder?']])

		const next = applyEvent(done, { kind: 'prompt', sessionId: 's', prompt: 'Go on', at: 1 })
		expect(next.serviceAsks).toBeUndefined()
	})

	it('has one line for a request asked again in the same words', () => {
		const again = asking(answered(asking(emptyThread(), 'a'), 'a'), 'b')

		expect(lines(again)).toEqual([['b', 'drive requests information: Which folder?']])
	})

	it('takes the server’s words as one short line, and nothing without a server', () => {
		expect(
			readServiceAsk({ server: 'drive\n\u202E', message: ` a\n\tb ${'c'.repeat(900)}` }),
		).toEqual({
			server: 'drive',
			message: `a b ${'c'.repeat(900)}`.slice(0, 300),
		})
		expect(readServiceAsk({ message: 'x' })).toBeUndefined()
		expect(readServiceAsk('drive')).toBeUndefined()
	})
})
