import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import { Operator } from './operator.js'

const operators: Operator[] = []
afterEach(async () => {
	await Promise.all(operators.splice(0).map((owner) => owner.close()))
})

function operator() {
	const owner = new Operator(
		{
			program: process.execPath,
			// This engine offers no agents, as an engine without delegated work does.
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
		},
		() => {},
	)
	operators.push(owner)
	return owner
}

it('answers the thread poll of an engine without agents as expected, not as a fault', async () => {
	const owner = operator()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const refused = owner.listAgents(session.id)
	await expect(refused).rejects.toBeInstanceOf(ExpectedHostAnswer)
	await expect(refused).rejects.toThrow('Delegated work is unavailable.')
})

it('answers a thread poll that outlives the quit as expected, not as a fault', async () => {
	const owner = operator()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	expect(owner.threadMarks(project.id)).toBeDefined()
	await owner.close()
	expect(() => owner.threadMarks(project.id)).toThrow(ExpectedHostAnswer)
	await expect(owner.listAgents(session.id)).rejects.toBeInstanceOf(ExpectedHostAnswer)
})
