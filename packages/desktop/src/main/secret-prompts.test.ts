import { describe, expect, it } from 'vitest'
import { SecretPrompts } from './secret-prompts.js'

/** A password on its way from a window to the engine that asked: to that one, and held nowhere. */

function relay() {
	const said: unknown[] = []
	const prompts = new SecretPrompts((event) => said.push(event))
	const engine = () => {
		const answered: [string | number, unknown][] = []
		return {
			answered,
			answer: (id: string | number, result: unknown) => void answered.push([id, result]),
		}
	}
	const params = (requestId: string) => ({
		requestId,
		prompt: 'Password:',
		program: 'ssh',
		command: 'ssh host',
	})
	return { said, prompts, engine, params }
}

describe('password prompts between the engine and the window', () => {
	it('answers the engine that asked, once, and only for its own conversation', () => {
		const { said, prompts, engine, params } = relay()
		const one = engine()
		const two = engine()
		prompts.ask(one, 'f1', 'first', params('r1'))
		prompts.ask(two, 'f2', 'second', params('r2'))
		prompts.answer('second', 'r1', 'typed')
		expect([one.answered, two.answered]).toEqual([[], []])
		prompts.answer('first', 'r1', 'typed')
		prompts.answer('first', 'r1', 'again')
		expect(one.answered).toEqual([['f1', { answer: 'typed' }]])
		expect(two.answered).toEqual([])
		expect(prompts.of('first')).toEqual([])
		expect(prompts.of('second').map((prompt) => prompt.requestId)).toEqual(['r2'])
		// What the windows are told never carries what was typed.
		expect(JSON.stringify(said)).not.toContain('typed')
		expect(said.at(-1)).toEqual({ kind: 'secret-closed', sessionId: 'first', requestId: 'r1' })
	})

	it('declines for the person who declined, and sends nothing longer than a password', () => {
		const { prompts, engine, params } = relay()
		const client = engine()
		prompts.ask(client, 'f1', 's', params('r1'))
		prompts.answer('s', 'r1', null)
		prompts.ask(client, 'f2', 's', params('r2'))
		prompts.answer('s', 'r2', 'x'.repeat(8 * 1024 + 1))
		expect(client.answered).toEqual([
			['f1', {}],
			['f2', {}],
		])
	})

	it('refuses a request it cannot tell from another', () => {
		const { prompts, engine, params } = relay()
		const client = engine()
		prompts.ask(client, 'f1', 's', params('r1'))
		prompts.ask(client, 'f2', 's', params('r1'))
		prompts.ask(client, 'f3', 's', { prompt: 'Password:' })
		expect(client.answered).toEqual([
			['f2', {}],
			['f3', {}],
		])
		expect(prompts.of('s')).toHaveLength(1)
	})

	it('tells every waiting program when nobody is left, and drops those of a gone engine', () => {
		const { prompts, engine, params } = relay()
		const one = engine()
		const two = engine()
		prompts.ask(one, 'f1', 'a', params('r1'))
		prompts.ask(two, 'f2', 'b', params('r2'))
		prompts.drop((held) => held.client === one)
		expect(prompts.of('a')).toEqual([])
		expect(one.answered).toEqual([])
		prompts.declineAll()
		expect(two.answered).toEqual([['f2', {}]])
		expect(prompts.of('b')).toEqual([])
	})
})
