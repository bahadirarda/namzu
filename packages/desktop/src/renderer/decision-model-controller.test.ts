import { describe, expect, it, vi } from 'vitest'
import type {
	DecisionModelChange,
	DecisionModelTestResult,
	DecisionModelView,
} from '../shared/decision-model-protocol.js'
import type { DesktopEvent } from '../shared/protocol.js'
import { type DecisionModelBridge, DecisionModelController } from './decision-model-controller.js'

const view = (patch: Partial<DecisionModelView> = {}): DecisionModelView => ({
	place: 'off',
	points: { notify: 'off', memory: 'off', skill: 'off', pick: 'off', goal: 'off' },
	switchedOff: false,
	...patch,
})

const connected = (place: 'local' | 'api'): DecisionModelView =>
	view({
		place,
		connection: { kind: place === 'local' ? 'local' : 'openrouter', label: 'On it', hasKey: false },
	})

/** A promise a test settles by hand. */
function later<T>() {
	let resolve!: (value: T) => void
	let reject!: (reason: unknown) => void
	const promise = new Promise<T>((yes, no) => {
		resolve = yes
		reject = no
	})
	return { promise, resolve, reject }
}

const ok = (text = 'Connected · 100 ms'): DecisionModelTestResult => ({
	ok: true,
	uncalibrated: false,
	text,
})

function make(over: Partial<DecisionModelBridge> = {}, initial: DecisionModelView = view()) {
	const listeners = new Set<(event: DesktopEvent) => void>()
	const bridge: Partial<DecisionModelBridge> = {
		decisionModel: vi.fn(async () => initial),
		changeDecisionModel: vi.fn(async (_change: DecisionModelChange) => initial),
		testDecisionModel: vi.fn(async () => ok()),
		getDecisionModel: vi.fn(async () => ({ ok: true, text: 'Downloaded.' })),
		cancelDecisionModelGet: vi.fn(async () => true),
		onEvent: (listener) => {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
		...over,
	}
	const controller = new DecisionModelController(bridge)
	controller.start()
	return {
		controller,
		bridge,
		emit: (event: DesktopEvent) => {
			for (const listener of listeners) listener(event)
		},
	}
}

/** Lets every promise that is ready run; no clock is involved. */
const settle = async () => {
	for (let i = 0; i < 20; i += 1) await Promise.resolve()
}

describe('reading the section', () => {
	it('starts on the engine’s place', async () => {
		const { controller } = make({}, connected('local'))
		expect(controller.state.loading).toBe(true)
		await settle()
		expect(controller.state.loading).toBe(false)
		expect(controller.state.place).toBe('local')
	})

	it('keeps a place the person picked when the same answer is read again', async () => {
		const { controller } = make({}, view())
		await settle()
		await controller.choosePlace('local')
		controller.reload()
		await settle()
		expect(controller.state.place).toBe('local')
	})
})

describe('a switch to Off', () => {
	it('puts the choice back on the engine’s place when the change fails', async () => {
		const { controller } = make(
			{
				changeDecisionModel: vi.fn(async () => {
					throw new Error('Could not write the file.')
				}),
			},
			connected('local'),
		)
		await settle()
		await controller.choosePlace('off')
		expect(controller.state.place).toBe('local')
		expect(controller.state.error).toBeTruthy()
		expect(controller.state.busy).toBe(false)
	})

	it('stays on Off when the engine took it', async () => {
		const { controller } = make(
			{ changeDecisionModel: vi.fn(async () => view()) },
			connected('local'),
		)
		await settle()
		await controller.choosePlace('off')
		expect(controller.state.place).toBe('off')
		expect(controller.state.view?.place).toBe('off')
	})
})

describe('the test', () => {
	it('loads a model on this computer first, says so, and then asks the question', async () => {
		const order: string[] = []
		const warm = later<DecisionModelTestResult>()
		const { controller, bridge } = make(
			{
				testDecisionModel: vi.fn(async (request?: { warm?: boolean }) => {
					order.push(request?.warm ? 'warm' : 'test')
					return request?.warm ? warm.promise : ok()
				}),
			},
			connected('local'),
		)
		await settle()
		controller.runTest()
		expect(controller.state.testing).toBe(true)
		expect(controller.state.testNote).toBe('Loading the model…')
		expect(order).toEqual(['warm'])
		warm.resolve(ok('The model is loaded.'))
		await settle()
		expect(order).toEqual(['warm', 'test'])
		expect(controller.state.testing).toBe(false)
		expect(controller.state.testNote).toBeUndefined()
		expect(controller.state.test?.text).toBe('Connected · 100 ms')
		expect(bridge.testDecisionModel).toHaveBeenCalledTimes(2)
	})

	it('stops at a model that did not load and does not ask the question', async () => {
		const { controller, bridge } = make(
			{
				testDecisionModel: vi.fn(async () => ({
					ok: false,
					uncalibrated: false,
					text: 'Not connected: the model did not load.',
				})),
			},
			connected('local'),
		)
		await settle()
		controller.runTest()
		await settle()
		expect(bridge.testDecisionModel).toHaveBeenCalledTimes(1)
		expect(controller.state.test?.text).toContain('did not load')
		expect(controller.state.testing).toBe(false)
	})

	it('does not load anything for a service reached over the network', async () => {
		const { controller, bridge } = make({}, connected('api'))
		await settle()
		controller.runTest()
		await settle()
		expect(bridge.testDecisionModel).toHaveBeenCalledTimes(1)
		expect(bridge.testDecisionModel).toHaveBeenCalledWith()
		expect(controller.state.test?.ok).toBe(true)
	})

	it('drops an answer that arrives after the connection was changed', async () => {
		const slow = later<DecisionModelTestResult>()
		const { controller } = make(
			{
				testDecisionModel: vi.fn(async () => slow.promise),
				changeDecisionModel: vi.fn(async () => connected('api')),
			},
			connected('api'),
		)
		await settle()
		controller.runTest()
		expect(controller.state.testing).toBe(true)
		await controller.change({ point: 'pick', mode: 'on' })
		expect(controller.state.testing).toBe(false)
		slow.resolve(ok('Connected to the old one'))
		await settle()
		expect(controller.state.test).toBeUndefined()
		expect(controller.state.testing).toBe(false)
	})

	it('shows only the newest of two tests', async () => {
		const first = later<DecisionModelTestResult>()
		const second = later<DecisionModelTestResult>()
		const answers = [first.promise, second.promise]
		const { controller } = make(
			{ testDecisionModel: vi.fn(async () => answers.shift() as Promise<DecisionModelTestResult>) },
			connected('api'),
		)
		await settle()
		controller.runTest()
		controller.runTest()
		second.resolve(ok('second'))
		await settle()
		first.resolve(ok('first'))
		await settle()
		expect(controller.state.test?.text).toBe('second')
	})
})

describe('a download', () => {
	const flash = { id: 'kev-4b', url: 'http://127.0.0.1:11434' }

	it('shows the progress of the model being downloaded and no other', async () => {
		const done = later<{ ok: boolean; cancelled?: boolean; text: string }>()
		const { controller, emit } = make({ getDecisionModel: vi.fn(async () => done.promise) })
		await settle()
		const running = controller.get(flash.id, flash.url)
		expect(controller.state.getting).toBe('kev-4b')
		emit({
			kind: 'decision-progress',
			id: 'someone-else',
			percent: 9,
			completedBytes: 1,
			totalBytes: 2,
		})
		expect(controller.state.progress).toBeUndefined()
		emit({
			kind: 'decision-progress',
			id: 'kev-4b',
			percent: 37,
			completedBytes: 1_000_000_000,
			totalBytes: 2_700_000_000,
		})
		expect(controller.state.progress).toEqual({
			percent: 37,
			completedBytes: 1_000_000_000,
			totalBytes: 2_700_000_000,
		})
		done.resolve({ ok: true, text: 'Downloaded.' })
		expect(await running).toBe(true)
		expect(controller.state.getting).toBeUndefined()
		expect(controller.state.progress).toBeUndefined()
	})

	it('listens for progress only while a download runs', async () => {
		const done = later<{ ok: boolean; cancelled?: boolean; text: string }>()
		let listening = 0
		const { controller } = make({
			getDecisionModel: vi.fn(async () => done.promise),
			onEvent: () => {
				listening += 1
				return () => {
					listening -= 1
				}
			},
		})
		await settle()
		expect(listening).toBe(0)
		const running = controller.get(flash.id, flash.url)
		expect(listening).toBe(1)
		done.resolve({ ok: true, text: 'Downloaded.' })
		await running
		expect(listening).toBe(0)
	})

	it('asks the engine to stop it when the person stops it', async () => {
		const done = later<{ ok: boolean; cancelled?: boolean; text: string }>()
		const { controller, bridge } = make({ getDecisionModel: vi.fn(async () => done.promise) })
		await settle()
		const running = controller.get(flash.id, flash.url)
		controller.cancelGet()
		expect(bridge.cancelDecisionModelGet).toHaveBeenCalledWith('kev-4b')
		done.resolve({ ok: false, cancelled: true, text: 'The download was cancelled.' })
		expect(await running).toBe(false)
		// The row is back to Get; no red line is left under the list.
		expect(controller.state.getResult).toBeUndefined()
		expect(controller.state.getting).toBeUndefined()
	})

	it('stops with the page: closing it asks the engine to stop', async () => {
		const done = later<{ ok: boolean; cancelled?: boolean; text: string }>()
		const { controller, bridge } = make({ getDecisionModel: vi.fn(async () => done.promise) })
		await settle()
		void controller.get(flash.id, flash.url)
		controller.dispose()
		expect(bridge.cancelDecisionModelGet).toHaveBeenCalledWith('kev-4b')
	})

	it('does not ask the engine to stop anything when nothing is downloading', async () => {
		const { controller, bridge } = make()
		await settle()
		controller.dispose()
		expect(bridge.cancelDecisionModelGet).not.toHaveBeenCalled()
	})

	it('stops when the person picks another place', async () => {
		const done = later<{ ok: boolean; cancelled?: boolean; text: string }>()
		const { controller, bridge } = make({ getDecisionModel: vi.fn(async () => done.promise) })
		await settle()
		await controller.choosePlace('local')
		void controller.get(flash.id, flash.url)
		await controller.choosePlace('api')
		expect(bridge.cancelDecisionModelGet).toHaveBeenCalledWith('kev-4b')
		expect(controller.state.place).toBe('api')
	})

	it('forgets the last download line when the connection is changed', async () => {
		const { controller } = make({
			getDecisionModel: vi.fn(async () => ({ ok: false, text: 'The download did not finish.' })),
		})
		await settle()
		await controller.get(flash.id, flash.url)
		expect(controller.state.getResult?.text).toBe('The download did not finish.')
		await controller.change({ point: 'pick', mode: 'on' })
		expect(controller.state.getResult).toBeUndefined()
	})

	it('says why when the engine refuses a second download of the same model', async () => {
		const { controller } = make({
			getDecisionModel: vi.fn(async () => {
				throw new Error('Kev 4B is already downloading.')
			}),
		})
		await settle()
		expect(await controller.get(flash.id, flash.url)).toBe(false)
		expect(controller.state.getResult?.ok).toBe(false)
		expect(controller.state.getResult?.text).toContain('already downloading')
	})
})

describe('the conversation in front', () => {
	it('asks the engine about it, so a pause is shown for that one', async () => {
		const read = vi.fn(async () => view())
		const controller = new DecisionModelController({ decisionModel: read }, 'session-3')
		controller.start()
		await vi.waitFor(() => expect(read).toHaveBeenCalledWith({ sessionId: 'session-3' }))
		controller.dispose()
		const plain = vi.fn(async () => view())
		const without = new DecisionModelController({ decisionModel: plain })
		without.start()
		await vi.waitFor(() => expect(plain).toHaveBeenCalledWith(undefined))
		without.dispose()
	})
})
