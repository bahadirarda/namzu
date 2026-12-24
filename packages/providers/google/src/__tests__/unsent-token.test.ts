import { expect, it } from 'vitest'

import { GoogleProvider } from '../client.js'

const refused = Object.assign(new Error('connect ECONNREFUSED'), {
	code: 'ECONNREFUSED',
	syscall: 'connect',
})

it.each([
	['could not be asked for is a lost connection', refused, { kind: 'network', neverSent: true }],
	['was refused is a sign-in failure', new Error('invalid_grant'), { kind: 'auth' }],
])('a token that %s', async (_what, failure, reported) => {
	const provider = new GoogleProvider({
		projectId: 'p',
		getAccessToken: async () => {
			throw failure
		},
	})
	const reply = (async () => {
		for await (const _ of provider.chatStream({
			model: 'gemini-2.5-flash',
			messages: [{ role: 'user', content: 'hi' }],
		})) {
			// nothing arrives
		}
	})()

	await expect(reply).rejects.toMatchObject(reported)
})
