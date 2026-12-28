import { EventEmitter, once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { ControlSession } from './control-session.js'
import { Operator } from './operator.js'
import { RuntimeClient } from './rpc-client.js'

const operators: Operator[] = []
afterEach(async () => {
	await Promise.all(operators.splice(0).map((owner) => owner.close()))
	vi.restoreAllMocks()
})

// The operator says a turn is over from inside the step that lets it go, so a stand-in that takes a
// request at any moment cannot tell whether the joined sentence would ever start.
it('starts the joined sentence once the operator has let the first task go', async () => {
	const signals = new EventEmitter()
	// The operator speaks before there is a bar's session to hear it.
	const bar: { task?: ControlSession } = {}
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, FIXTURE_COMPUTER_SESSION: '1', FIXTURE_TAKE_BACK: '1' },
		},
		(event) => {
			bar.task?.observe(event)
			if (event.kind === 'update' && event.update.kind === 'agent_thought_chunk')
				signals.emit('answered')
		},
	)
	operators.push(owner)
	const rpc = vi.spyOn(RuntimeClient.prototype, 'request')
	const project = await owner.openProject(process.cwd())
	const errors: string[] = []
	const session = new ControlSession({
		create: () => owner.newComputerSession(project.id),
		send: (id, text) => owner.send(id, text, { permissionMode: 'prompt' }),
		cancel: (id) => owner.cancel(id),
		release: async () => {},
		paint: (state) => {
			if (!state.error) return
			errors.push(state.error)
			signals.emit('answered')
		},
		approval: () => undefined,
		provider: async () => {},
		answer: () => {},
	})
	bar.task = session

	const first = once(signals, 'answered')
	await session.send('open the notes')
	await first
	const second = once(signals, 'answered')
	await expect(session.restart(() => 'open the notes and write hello')).resolves.toBe('sent')
	await second

	expect(errors).toEqual([])
	expect(
		rpc.mock.calls
			.filter(([method]) => method === 'session/prompt')
			.map(([, params]) => (params as { prompt: string }).prompt),
	).toEqual(['open the notes', 'open the notes and write hello'])
	expect(session.state.running).toBe(true)
	session.close()
})
