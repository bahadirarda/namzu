import {
	MCPHttpStatusError,
	type ToolContext,
	type ToolDefinition,
	type ToolResult,
	type Toolset,
} from '@namzu/sdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { type McpCallSignIn, signInThroughQuestions, signingInOnRefusal } from './call-sign-in.js'

const login = vi.hoisted(() => vi.fn())

vi.mock('../../commands/mcp-oauth-login.js', () => ({ loginMcpServer: login }))

const need = { server: 'drive', url: 'https://drive.example/mcp' }
const context = () => ({ abortSignal: new AbortController().signal }) as ToolContext
const unsigned = () => new MCPHttpStatusError('tools/call', 401, 'Unauthorized', '')
const done: ToolResult = { success: true, output: 'done' }
const marked: ToolResult = {
	success: false,
	output: '',
	error: 'Could not read the resource',
	data: { code: 'mcp_sign_in_required' },
}

/** A server whose call gives each of `outcomes` in turn: a result, or a thrown error. */
function connected(signIn: McpCallSignIn, ...outcomes: (ToolResult | Error)[]) {
	const execute = vi.fn(async () => {
		const next = outcomes.shift() ?? done
		if (next instanceof Error) throw next
		return next
	})
	const toolset = { tools: () => [{ name: 'read', execute }] } as unknown as Toolset
	const [wrapped] = signingInOnRefusal([toolset], need, signIn)
	const run = (given = context()) => {
		const tool = wrapped?.tools()[0]
		if (!tool) throw new Error('no tool')
		return tool.execute({}, given)
	}
	return { run, execute }
}

describe('a call the server refuses for lack of a sign-in', () => {
	it('is not ended while the person is still signing in, when the tool names no time', () => {
		const tool = (timeoutMs?: number) =>
			({
				name: 'mcp__drive__read_resource',
				execute: async () => done,
				...(timeoutMs === undefined ? {} : { timeoutMs }),
			}) as unknown as ToolDefinition
		const wrapped = (definition: ToolDefinition) =>
			signingInOnRefusal(
				[{ tools: () => [definition] } as unknown as Toolset],
				need,
				async () => true,
			)[0]?.tools()[0]
		// Longer than the five minutes the sign-in itself waits.
		expect(wrapped(tool())?.timeoutMs).toBeGreaterThan(5 * 60_000)
		expect(wrapped(tool(9_000_000))?.timeoutMs).toBe(9_000_000)
	})

	it.each([
		['thrown', unsigned()],
		['answered and marked', marked],
	])('is made once more after the person signs in (%s)', async (_how, refusal) => {
		const signIn = vi.fn(async () => true)
		const server = connected(signIn, refusal)

		await expect(server.run()).resolves.toEqual(done)

		expect(signIn).toHaveBeenCalledOnce()
		expect(server.execute).toHaveBeenCalledTimes(2)
	})

	it('stays as it was when the person says no', async () => {
		const thrown = connected(async () => false, unsigned())
		const answered = connected(async () => false, marked)

		await expect(thrown.run()).rejects.toThrow('401')
		await expect(answered.run()).resolves.toEqual(marked)
		expect(thrown.execute).toHaveBeenCalledOnce()
	})

	it('says how to sign in where no browser can be opened', async () => {
		const server = connected(async () => 'no-browser', unsigned())

		await expect(server.run()).rejects.toThrow('namzu mcp login drive')
		expect(server.execute).toHaveBeenCalledOnce()
	})

	it('leaves every other failure alone', async () => {
		const signIn = vi.fn(async () => true)
		const server = connected(signIn, new MCPHttpStatusError('tools/call', 500, 'Broken', ''))

		await expect(server.run()).rejects.toThrow('500')
		expect(signIn).not.toHaveBeenCalled()
	})

	it('puts one question for calls refused at the same time', async () => {
		let answer: (signed: boolean) => void = () => undefined
		const signIn = vi.fn(
			() =>
				new Promise<boolean>((resolve) => {
					answer = resolve
				}),
		)
		const server = connected(signIn, unsigned(), unsigned())

		const both = Promise.all([server.run(), server.run()])
		await vi.waitFor(() => expect(server.execute).toHaveBeenCalledTimes(2))
		answer(true)

		await expect(both).resolves.toEqual([done, done])
		expect(signIn).toHaveBeenCalledOnce()
	})
})

describe('the question that asks for it', () => {
	const answers = (option: string) =>
		vi.fn(async () => ({ kind: 'answer' as const, selectedOptionIds: [option] }))
	const signal = new AbortController().signal

	beforeEach(() => {
		login.mockReset()
	})

	it('signs in only when the person chooses to', async () => {
		const no = signInThroughQuestions(() => answers('no') as never)
		await expect(no(need, signal)).resolves.toBe(false)
		expect(login).not.toHaveBeenCalled()

		const yes = signInThroughQuestions(() => answers('yes') as never)
		await expect(yes(need, signal)).resolves.toBe(true)
		expect(login.mock.calls[0]?.[0]).toMatchObject({ name: 'drive', endpoint: need.url })
	})

	it('does not sign in where nobody can be asked', async () => {
		await expect(signInThroughQuestions(() => undefined)(need, signal)).resolves.toBe(false)
		expect(login).not.toHaveBeenCalled()
	})

	it('tells a page that could not be opened from a sign-in that did not finish', async () => {
		const through = signInThroughQuestions(
			() => answers('yes') as never,
			() => false,
		)
		login.mockImplementationOnce(async (options: { openAuthorization: (url: string) => void }) => {
			options.openAuthorization('https://drive.example/authorize')
			throw new Error('stopped waiting')
		})
		await expect(through(need, signal)).resolves.toBe('no-browser')

		login.mockRejectedValueOnce(new Error('the server refused'))
		await expect(through(need, signal)).resolves.toBe(false)
	})
})
