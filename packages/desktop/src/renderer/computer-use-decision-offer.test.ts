import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type {
	DecisionLocalModelView,
	DecisionModelTestResult,
	DecisionModelView,
} from '../shared/decision-model-protocol.js'
import type { DesktopEvent } from '../shared/protocol.js'
import { ComputerUseDecisionOfferCard } from './computer-use-decision-offer-card.js'
import {
	ComputerUseDecisionOfferController,
	type OfferBridge,
} from './computer-use-decision-offer-controller.js'
import { planOffer, resultLine } from './computer-use-decision-offer-model.js'
import { SetupChatController } from './setup-chat-controller.js'
import type { SetupChatStatus } from './setup-chat-status.js'

const KEV: DecisionLocalModelView = {
	id: 'kev-4b',
	label: 'Kev 4B',
	summary: 'Quick',
	sizeNote: 'about 2.7 GB',
	licence: 'Apache-2.0',
	recommended: true,
	downloadOn: 'http://127.0.0.1:11434',
}

const view = (
	local: Partial<NonNullable<DecisionModelView['local']>> | null = {},
	place: 'off' | 'local' = 'off',
) =>
	({
		place,
		points: { notify: 'off', memory: 'off', skill: 'off', pick: 'off', goal: 'off' },
		switchedOff: false,
		...(local === null
			? {}
			: {
					local: {
						machine: 'GeForce RTX 3090, 24 GB · 32 GB memory',
						headline: 'An NVIDIA graphics card with 24 GB was found.',
						apiAdvised: false,
						noLocal: false,
						servers: [
							{ runtime: 'ollama', label: 'Ollama', url: 'http://127.0.0.1:11434', models: [] },
						],
						models: [KEV],
						...local,
					},
				}),
	}) as DecisionModelView

describe('what the machine check leads to', () => {
	it('a model that is already here is used, a downloadable one asks with its size first', () => {
		const here = planOffer(
			view({
				models: [
					{
						...KEV,
						downloadOn: undefined,
						installedOn: 'http://127.0.0.1:11434',
						installedName: 'kev:4b',
					},
				],
			}),
		)
		expect(here).toMatchObject({ kind: 'use', name: 'kev:4b', url: 'http://127.0.0.1:11434' })
		const get = planOffer(view())
		expect(get).toMatchObject({ kind: 'get', url: 'http://127.0.0.1:11434' })
		expect(get.kind === 'get' && get.question).toContain('about 2.7 GB')
		expect(get.kind === 'get' && get.machine).toContain('RTX 3090')
	})

	it('a computer that is too small, or an engine that cannot run a model, points at an API', () => {
		const small = planOffer(
			view({ noLocal: true, models: [], headline: 'There is 2 GB of free disk space.' }),
		)
		expect(small.kind).toBe('api')
		expect(small.kind === 'api' && small.text).toContain('2 GB of free disk space')
		expect(planOffer(view(null)).kind).toBe('api')
	})

	it('with no server running it says so and shows the one step to get one', () => {
		const plan = planOffer(view({ servers: [], models: [{ ...KEV, downloadOn: undefined }] }))
		expect(plan.kind).toBe('server')
		expect(plan.kind === 'server' && plan.text).toContain('No model server is running')
		expect(plan.kind === 'server' && plan.text).toContain('install Ollama (ollama.com)')
		const cmd = planOffer(
			view({
				servers: [],
				models: [{ ...KEV, downloadOn: undefined, command: 'llama-server -hf x' }],
			}),
		)
		expect(cmd.kind === 'server' && cmd.text).toContain('run: llama-server -hf x')
	})

	it('a decision model that is already connected ends it', () => {
		expect(planOffer(view({}, 'local')).kind).toBe('connected')
	})
})

describe('the line after the test', () => {
	it('says how fast it answers, or why it did not', () => {
		expect(
			resultLine('Kev 4B', { ok: true, uncalibrated: false, text: 'Connected · 52 ms' }),
		).toEqual({
			ok: true,
			text: 'Decision model ready: Kev 4B on this computer, answers in about 52 ms. Computer use will use it from the next step.',
		})
		const bad = resultLine('Kev 4B', {
			ok: false,
			uncalibrated: false,
			text: 'Not connected: no answer.',
		})
		expect(bad.ok).toBe(false)
		expect(bad.text).toContain('did not answer: no answer.')
		expect(bad.text).toContain('Computer use works as before')
	})
})

function later<T>() {
	let resolve!: (value: T) => void
	const promise = new Promise<T>((yes) => {
		resolve = yes
	})
	return { promise, resolve }
}

function make(over: Partial<OfferBridge> = {}, initial: DecisionModelView = view()) {
	const listeners = new Set<(event: DesktopEvent) => void>()
	const test = vi.fn(
		async (): Promise<DecisionModelTestResult> => ({
			ok: true,
			uncalibrated: false,
			text: 'Connected · 52 ms',
		}),
	)
	const bridge: Partial<OfferBridge> = {
		decisionOffer: vi.fn(async () => ({ due: true })),
		answerDecisionOffer: vi.fn(async () => {}),
		decisionModel: vi.fn(async () => initial),
		changeDecisionModel: vi.fn(async () => initial),
		testDecisionModel: test,
		getDecisionModel: vi.fn(async () => ({ ok: true, name: 'kev:4b-q4_K_M', text: 'Downloaded.' })),
		cancelDecisionModelGet: vi.fn(async () => true),
		onEvent: (listener) => {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
		...over,
	}
	const controller = new ComputerUseDecisionOfferController(bridge)
	return {
		controller,
		bridge,
		emit: (event: DesktopEvent) => {
			for (const listener of listeners) listener(event)
		},
		listenerCount: () => listeners.size,
	}
}

describe('the offer', () => {
	it('dispose removes the one listener, also in the middle of a download', async () => {
		const gate = later<{ ok: boolean; name?: string; text: string }>()
		const { controller, listenerCount } = make({ getDecisionModel: vi.fn(() => gate.promise) })
		controller.attach()
		controller.attach()
		expect(listenerCount()).toBe(1)
		await controller.consider()
		await controller.yes()
		void controller.confirm()
		await Promise.resolve()
		expect(listenerCount()).toBe(1)
		controller.dispose()
		expect(listenerCount()).toBe(0)
	})

	it('appears once, when the engine says it is due, and not before or twice', async () => {
		const { controller, bridge } = make()
		expect(controller.state.stage.kind).toBe('hidden')
		await controller.consider()
		expect(controller.state.stage.kind).toBe('ask')
		await controller.consider()
		expect(bridge.decisionOffer).toHaveBeenCalledTimes(1)
	})

	it('stays hidden when the engine says no, cannot say, or fails', async () => {
		for (const decisionOffer of [
			async () => ({ due: false }),
			async () => null,
			async () => {
				throw new Error('gone')
			},
		] as const) {
			const { controller } = make({ decisionOffer })
			await controller.consider()
			expect(controller.state.stage.kind).toBe('hidden')
		}
		const none = new ComputerUseDecisionOfferController(undefined)
		await none.consider()
		expect(none.state.stage.kind).toBe('hidden')
	})

	it('Not now and Dont ask again hide it and record the answer', async () => {
		const a = make()
		await a.controller.consider()
		await a.controller.notNow()
		expect(a.controller.state.stage.kind).toBe('hidden')
		expect(a.bridge.answerDecisionOffer).toHaveBeenCalledWith('later')
		const b = make()
		await b.controller.consider()
		await b.controller.never()
		expect(b.bridge.answerDecisionOffer).toHaveBeenCalledWith('never')
	})

	it('Yes checks the computer and shows the plan, and downloads nothing yet', async () => {
		const { controller, bridge } = make()
		await controller.consider()
		await controller.yes()
		expect(controller.state.stage).toMatchObject({ kind: 'plan', plan: { kind: 'get' } })
		expect(bridge.getDecisionModel).not.toHaveBeenCalled()
		expect(bridge.changeDecisionModel).not.toHaveBeenCalled()
	})

	it('the second yes downloads with progress, then connects, tests and says it is ready', async () => {
		const gate = later<{ ok: boolean; name?: string; text: string }>()
		const { controller, bridge, emit, listenerCount } = make({
			getDecisionModel: vi.fn(() => gate.promise),
		})
		controller.attach()
		await controller.consider()
		await controller.yes()
		const done = controller.confirm()
		await Promise.resolve()
		expect(controller.state.stage).toMatchObject({ kind: 'working' })
		emit({
			kind: 'decision-progress',
			id: 'kev-4b',
			percent: 40,
			completedBytes: 1.08e9,
			totalBytes: 2.7e9,
		})
		expect(controller.state.stage).toMatchObject({
			kind: 'working',
			text: expect.stringContaining('40%'),
		})
		// One listener serves both the live computer-use events and the download progress.
		expect(listenerCount()).toBe(1)
		gate.resolve({ ok: true, name: 'kev:4b-q4_K_M', text: 'Downloaded Kev 4B (2.7 GB).' })
		await done
		expect(bridge.getDecisionModel).toHaveBeenCalledWith({
			id: 'kev-4b',
			url: 'http://127.0.0.1:11434',
			confirmed: true,
		})
		expect(bridge.changeDecisionModel).toHaveBeenCalledWith({
			place: 'local',
			url: 'http://127.0.0.1:11434',
			model: 'kev:4b-q4_K_M',
		})
		expect(controller.state.stage).toEqual({
			kind: 'done',
			ok: true,
			text: 'Decision model ready: Kev 4B on this computer, answers in about 52 ms. Computer use will use it from the next step.',
		})
	})

	it('a download that fails saves nothing and leaves computer use as it was', async () => {
		const { controller, bridge } = make({
			getDecisionModel: vi.fn(async () => ({
				ok: false,
				text: 'The download did not finish: no space.',
			})),
		})
		await controller.consider()
		await controller.yes()
		await controller.confirm()
		expect(bridge.changeDecisionModel).not.toHaveBeenCalled()
		expect(controller.state.stage).toMatchObject({
			kind: 'done',
			ok: false,
			text: expect.stringContaining('Nothing was saved, and computer use works as before.'),
		})
	})

	it('a model that is saved but does not answer says so plainly', async () => {
		const { controller } = make({
			testDecisionModel: vi.fn(async () => ({
				ok: false,
				uncalibrated: false,
				text: 'Not connected: the model did not load.',
			})),
		})
		await controller.consider()
		await controller.yes()
		await controller.confirm()
		expect(controller.state.stage).toMatchObject({
			kind: 'done',
			ok: false,
			text: expect.stringContaining('did not answer: the model did not load.'),
		})
	})

	it('closing during a download stops it', async () => {
		const gate = later<{ ok: boolean; name?: string; text: string }>()
		const { controller, bridge } = make({ getDecisionModel: vi.fn(() => gate.promise) })
		await controller.consider()
		await controller.yes()
		void controller.confirm()
		await Promise.resolve()
		await controller.close()
		expect(bridge.cancelDecisionModelGet).toHaveBeenCalledWith('kev-4b')
		expect(controller.state.stage.kind).toBe('hidden')
		expect(bridge.answerDecisionOffer).toHaveBeenCalledWith('later')
	})
})

describe('the card', () => {
	const html = (stage: Parameters<typeof ComputerUseDecisionOfferCard>[0]['stage']) =>
		renderToStaticMarkup(
			createElement(ComputerUseDecisionOfferCard, {
				stage,
				controller: new ComputerUseDecisionOfferController(undefined),
				onOpenSettings: () => {},
			}),
		)

	it('asks in plain words with three choices', () => {
		const card = html({ kind: 'ask' })
		expect(card).toContain('Computer use can be quicker')
		expect(card).toContain('A small helper model on this computer can choose where to click')
		expect(card).toContain('Yes, check this computer')
		expect(card).toContain('Not now')
		expect(card).toContain('Don&#x27;t ask again')
		expect(card).toContain('Computer use keeps working as it does now')
	})

	it('shows what was found, the size before a download and the honest limit', () => {
		const plan = planOffer(view())
		const card = html({ kind: 'plan', plan })
		expect(card).toContain('This computer: GeForce RTX 3090, 24 GB')
		expect(card).toContain('about 2.7 GB')
		expect(card).toContain('Download Kev 4B')
		expect(card).toContain('unsure on more yes/no points')
	})

	it('draws nothing while hidden', () => {
		expect(html({ kind: 'hidden' })).toBe('')
	})
})

describe('Set it up for me on the card', () => {
	const recipeView = {
		...view({ servers: [], models: [{ ...KEV, downloadOn: undefined }] }),
		setupRecipe: 'decision-local',
	} as DecisionModelView
	const setupBridge = {
		decisionSetup: vi.fn(async () => null),
		checkDecisionSetup: vi.fn(async () => null),
	}

	it('the ask shows the choice only when the engine names a recipe', async () => {
		const withIt = make({ ...setupBridge, decisionModel: vi.fn(async () => recipeView) })
		await withIt.controller.consider()
		expect(withIt.controller.state.stage).toEqual({ kind: 'ask', setup: 'decision-local' })
		// A server found, or too small a computer: the engine names none, the card has three choices.
		const without = make({ ...setupBridge })
		await without.controller.consider()
		expect(without.controller.state.stage).toEqual({ kind: 'ask' })
		// An engine that cannot run it shows nothing extra, even when the read names the recipe.
		const old = make({ decisionModel: vi.fn(async () => recipeView) })
		await old.controller.consider()
		expect(old.controller.state.stage).toEqual({ kind: 'ask' })
	})

	it('a read that fails still makes the offer, without the choice', async () => {
		const { controller } = make({
			...setupBridge,
			decisionModel: vi.fn(async () => {
				throw new Error('gone')
			}),
		})
		await controller.consider()
		expect(controller.state.stage).toEqual({ kind: 'ask' })
	})

	it('draws the button, between Not now and Yes, only with a recipe', () => {
		const html = (stage: Parameters<typeof ComputerUseDecisionOfferCard>[0]['stage']) =>
			renderToStaticMarkup(
				createElement(ComputerUseDecisionOfferCard, {
					stage,
					controller: new ComputerUseDecisionOfferController(undefined),
					onOpenSettings: () => {},
				}),
			)
		const card = html({ kind: 'ask', setup: 'decision-local' })
		expect(card).toContain('Set it up for me')
		expect(card.indexOf('Not now')).toBeLessThan(card.indexOf('Set it up for me'))
		expect(card.indexOf('Set it up for me')).toBeLessThan(card.indexOf('Yes, check this computer'))
		expect(html({ kind: 'ask' })).not.toContain('Set it up for me')
		const server = planOffer(recipeView)
		expect(server.kind === 'server' && server.setup).toBe('decision-local')
		expect(html({ kind: 'plan', plan: server })).toContain('Set it up for me')
		expect(html({ kind: 'plan', plan: planOffer(view()) })).not.toContain('Set it up for me')
		const small = planOffer(view({ noLocal: true, models: [] }))
		expect(html({ kind: 'plan', plan: small })).not.toContain('Set it up for me')
	})

	it('the click hands the job over: the card closes, the offer asks again tomorrow, never is not written', async () => {
		const start = vi.fn(async () => {})
		const { bridge, controller } = (() => {
			const made = make({ ...setupBridge, decisionModel: vi.fn(async () => recipeView) })
			return made
		})()
		const withChat = new ComputerUseDecisionOfferController(bridge, { start } as never)
		await withChat.consider()
		await withChat.setUp('decision-local')
		expect(start).toHaveBeenCalledWith('decision-local', { remember: true })
		expect(withChat.state.stage.kind).toBe('hidden')
		expect(controller.state.stage.kind).toBe('hidden')
		expect(bridge.answerDecisionOffer).not.toHaveBeenCalledWith('never')
	})

	it('while the job runs the card shows its line and buttons instead of the offer', () => {
		const chat = new SetupChatController(undefined, undefined)
		const render = (state: Parameters<typeof SetupChatStatus>[0]['state']) =>
			renderToStaticMarkup(
				createElement(ComputerUseDecisionOfferCard, {
					stage: { kind: 'hidden' },
					controller: new ComputerUseDecisionOfferController(undefined),
					onOpenSettings: () => {},
					setup: { state, controller: chat },
				}),
			)
		const working = render({
			kind: 'working',
			sessionId: 's',
			recipe: 'decision-local',
			modelId: 'kev-4b',
			text: 'Setting up in a conversation…',
		})
		expect(working).toContain('Set up the local decision model')
		expect(working).not.toContain('Computer use can be quicker')
		expect(working).toContain('Setting up in a conversation…')
		expect(working).toContain('Open the conversation')
		expect(working).toContain('Check it')
		const failed = render({
			kind: 'failed',
			recipe: 'decision-local',
			sessionId: 's',
			text: 'Setup did not finish: x. Nothing was changed in Namzu.',
		})
		expect(failed).toContain('Nothing was changed in Namzu.')
		for (const label of ['Open the conversation', 'Try again', 'Use an API model instead'])
			expect(failed).toContain(label)
		expect(failed.toLowerCase()).not.toContain('ask again')
		const done = render({
			kind: 'done',
			ok: true,
			text: 'Ready: Kev 4B on this computer, answers in about 50 ms.',
		})
		expect(done).toContain('Ready: Kev 4B on this computer')
		expect(render({ kind: 'idle' })).toBe('')
	})
})

describe('when the offer is considered', () => {
	const live = (sessionId: string): DesktopEvent => ({
		kind: 'computer-step',
		sessionId,
		step: {} as never,
	})

	it('opening an old conversation that holds computer history asks nothing', async () => {
		const { controller, bridge } = make()
		controller.attach()
		controller.focus('old-conversation', false)
		await Promise.resolve()
		expect(bridge.decisionOffer).not.toHaveBeenCalled()
		expect(controller.state.stage.kind).toBe('hidden')
	})

	it('a run the host reports live is asked about after the reply, in that conversation only', async () => {
		const { controller, bridge, emit } = make()
		controller.attach()
		controller.focus('a', true)
		emit(live('a'))
		await Promise.resolve()
		// The reply is still being written.
		expect(bridge.decisionOffer).not.toHaveBeenCalled()
		controller.focus('a', false)
		await vi.waitFor(() => expect(controller.state.stage.kind).toBe('ask'))
		expect(bridge.decisionOffer).toHaveBeenCalledTimes(1)
		// A run in another conversation does not make the open one due.
		const other = make()
		other.controller.attach()
		other.controller.focus('a', false)
		other.emit(live('b'))
		await Promise.resolve()
		expect(other.bridge.decisionOffer).not.toHaveBeenCalled()
	})

	it('survives a mount, unmount, mount again (StrictMode) and still offers', async () => {
		const { controller, emit } = make()
		const first = controller.attach()
		first()
		controller.attach()
		controller.focus('a', false)
		emit(live('a'))
		await vi.waitFor(() => expect(controller.state.stage.kind).toBe('ask'))
		// A real unmount ends it for good.
		const gone = make()
		gone.controller.attach()()
		gone.controller.focus('a', false)
		gone.emit(live('a'))
		await Promise.resolve()
		expect(gone.controller.state.stage.kind).toBe('hidden')
	})

	it('Yes asks for the fuller look at this computer', async () => {
		const { controller, bridge } = make()
		await controller.consider()
		await controller.yes()
		expect(bridge.decisionModel).toHaveBeenCalledWith({ otherGpu: true })
	})
})
