import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
	CURATED_DECISION_MODELS,
	curatedForInstalledName,
	findCuratedDecisionModel,
	findSetupRecipe,
	isLocalAddress,
	modelGetCommand,
	normalizeDecisionAddress,
	recommendLocalModels,
} from '@namzu/decision'
import { parse as parseYaml } from 'yaml'
import { loadConfig } from '../config/load.js'
import {
	DECISION_POINT_IDS,
	type DecisionConfig,
	type DecisionPointId,
	type DecisionPointMode,
	type DecisionPointsConfig,
} from '../config/schema.js'
import { deleteUserConfigValue, setUserConfigValue, userConfigPath } from '../config/user-config.js'
import {
	COMPUTER_DOWNLOADS,
	LOCAL_OLLAMA,
	computerModels,
	type supportsComputerUse,
} from '../integrations/computer-use/local-models.js'
import { claimSetupPrompt } from '../integrations/computer-use/setup-prompt.js'
import {
	DEFAULT_CONNECTED_POINTS,
	SUBSCRIPTION_CONNECTED_POINTS,
	type SavedConnection,
	connectionToBlock,
	decisionPlaceLabel,
	readComputerUseOffer,
	readDecisionKey,
	recordComputerUseOffer,
	recordOffer,
	resolveDecisionShorthand,
	shouldOfferComputerUseDecision,
} from '../integrations/decision/connection.js'
import {
	type FoundServer,
	createPullProgressTracker,
	discoverLocalServers,
	formatBytes,
	pullOllamaModel,
} from '../integrations/decision/local-setup.js'
import {
	type MachineDeps,
	type MachineFacts,
	describeMachine,
	detectMachine,
	machineDataDir,
	machineProfile,
	readFreeDiskGb,
} from '../integrations/decision/machine-profile.js'
import { OPENAI_DECISION_ADDRESS } from '../integrations/decision/openai.js'
import { OPENROUTER_DECISION_URL } from '../integrations/decision/openrouter.js'
import { defaultPointMode } from '../integrations/decision/points.js'
import {
	type SetupReadView,
	buildSetupStart,
	checkSetup,
	declinedLocalModel,
	setupPlaceOf,
	setupRecipeFor,
	setupRefusal,
} from '../integrations/decision/setup-chat.js'
import {
	type ConnectionTestResult,
	type SetupDraft,
	draftToConnection,
	saveConnection,
	secondsText,
	testDecisionConnection,
	warmDecisionConnection,
} from '../integrations/decision/setup.js'
import {
	SUBSCRIPTION_PRIVACY_LINE,
	type SubscriptionRouteId,
	isSubscriptionRouteId,
	noDecisionSubscriptionReason,
	resetSharedSubscriptionRoutes,
	signedInDecisionSubscriptions,
	subscriptionPausedLine,
	subscriptionRouteLabel,
	subscriptionRouteStatus,
} from '../integrations/decision/subscription.js'
import { discoverProviders } from '../integrations/providers/discover.js'

/**
 * The Settings section "Decision model" in Namzu Desktop. The app asks the engine; the engine
 * reads and writes the same files the terminal's setup does, so the two never disagree.
 *
 * The group is offered as a whole (read, set, test); `namzu/decision/get` (downloading a model
 * through Ollama) is a second group the app turns "On this computer" on with. A key given here is
 * saved to the private credential store and never read back.
 */

export const DECISION_READ_METHOD = 'namzu/decision/read'
export const DECISION_SET_METHOD = 'namzu/decision/set'
export const DECISION_TEST_METHOD = 'namzu/decision/test'
export const DECISION_GET_METHOD = 'namzu/decision/get'
/** The subscriptions signed in now that can answer decisions; its presence is the declaration of that capability. */
export const DECISION_SUBSCRIPTIONS_METHOD = 'namzu/decision/subscriptions'
export const DECISION_GET_CANCEL_METHOD = 'namzu/decision/get_cancel'
/** Whether the offer at the first computer-use step is due now: `{ due }`. */
export const DECISION_OFFER_METHOD = 'namzu/decision/offer'
/** The person's answer to that offer (`later` or `never`), kept in its own file. */
export const DECISION_OFFER_ANSWER_METHOD = 'namzu/decision/offer_answer'
/** Opens "Set it up for me": the title, the prepared message and the mode of the conversation to start. */
export const DECISION_SETUP_METHOD = 'namzu/decision/setup'
/** One look at the engine for that job: waiting, or connected and tested with one result line. */
export const DECISION_SETUP_CHECK_METHOD = 'namzu/decision/setup_check'
/** Sent while a model downloads: `{ id, percent, completedBytes, totalBytes }`. */
export const DECISION_PROGRESS_NOTIFICATION = 'namzu/decision/progress'

/** A download that has sent nothing for this long is stopped, so a stuck one never waits for ever. */
export const DECISION_GET_STALL_MS = 120_000

const MAX_FIELD = 2048

function exact(params: Record<string, unknown>, keys: readonly string[]): void {
	if (!params || typeof params !== 'object' || Array.isArray(params))
		throw new Error('Invalid decision model request.')
	if (Object.keys(params).some((key) => !keys.includes(key)))
		throw new Error('This decision model request contains an unknown field.')
}

function hasControlCharacter(value: string): boolean {
	for (let i = 0; i < value.length; i += 1) if (value.charCodeAt(i) < 32) return true
	return false
}

function field(params: Record<string, unknown>, key: string, required = true): string | undefined {
	const value = params[key]
	if (value === undefined || value === null || value === '') {
		if (required) throw new Error(`Enter ${key}.`)
		return undefined
	}
	if (typeof value !== 'string' || value.length > MAX_FIELD || hasControlCharacter(value))
		throw new Error(`Invalid ${key}.`)
	return value.trim()
}

/** What the user's config file says about the decision model, with the saved connection filled in. */
function readBlock(env: NodeJS.ProcessEnv): DecisionConfig | undefined {
	try {
		const parsed = parseYaml(readFileSync(userConfigPath({ env }), 'utf8')) as Record<
			string,
			unknown
		> | null
		const raw = resolveDecisionShorthand(parsed?.decision, { env })
		if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
			const provider = (raw as { provider?: unknown }).provider
			if (
				provider === 'azure' ||
				provider === 'http' ||
				provider === 'local' ||
				provider === 'subscription' ||
				provider === 'openai'
			)
				return raw as DecisionConfig
		}
	} catch {
		// No file, or one that does not read: nothing is connected as far as this screen can tell.
	}
	return undefined
}

function pointsOf(block: DecisionConfig | undefined): Record<DecisionPointId, DecisionPointMode> {
	const named = block?.points ?? {}
	return Object.fromEntries(
		DECISION_POINT_IDS.map((id) => [id, named[id] ?? (block ? defaultPointMode(id) : 'off')]),
	) as Record<DecisionPointId, DecisionPointMode>
}

type ConnectionKind = 'azure' | 'http' | 'openrouter' | 'local' | 'subscription' | 'openai'

function kindOf(block: DecisionConfig): ConnectionKind {
	if (block.provider === 'azure') return 'azure'
	if (block.provider === 'local') return 'local'
	if (block.provider === 'subscription') return 'subscription'
	if (block.provider === 'openai') return 'openai'
	return block.url === OPENROUTER_DECISION_URL ? 'openrouter' : 'http'
}

export interface LocalView {
	gpuGb?: number
	/** What was found about this computer, in one plain line (empty when nothing could be read). */
	machine: string
	headline: string
	apiAdvised: boolean
	/** True when nothing should be downloaded here (not enough memory or disk). */
	noLocal: boolean
	servers: {
		runtime: string
		label: string
		url: string
		models: { name: string; sizeBytes?: number; curatedId?: string }[]
	}[]
	models: {
		id: string
		label: string
		summary: string
		sizeNote: string
		licence: string
		serves: readonly string[]
		pickOptionsUpTo: number
		minGpuGb: number
		caveat?: string
		recommended: boolean
		/** The address of the server that already holds it. */
		installedOn?: string
		/** The installed name to connect with. */
		installedName?: string
		/** Downloadable through a server found here (Ollama). */
		downloadOn?: string
		/** What to run by hand when Namzu cannot download it for the person. */
		command?: string
	}[]
}

export function localView(
	servers: readonly FoundServer[],
	facts: MachineFacts | undefined,
): LocalView {
	const advice = recommendLocalModels(machineProfile(servers, facts))
	const gpuGb = facts?.gpu.kind === 'nvidia' ? facts.gpu.vramGb : undefined
	const ollama = servers.find((server) => server.runtime === 'ollama')
	const models = CURATED_DECISION_MODELS.map((model) => {
		let installedOn: string | undefined
		let installedName: string | undefined
		for (const server of servers) {
			const hit = server.models.find((item) => curatedForInstalledName(item.name)?.id === model.id)
			if (hit) {
				installedOn = server.url
				installedName = hit.name
				break
			}
		}
		const lmstudio = servers.find((server) => server.runtime === 'lmstudio')
		const handCommand =
			installedOn === undefined && model.ollamaTag === undefined
				? modelGetCommand(model, lmstudio ? 'lmstudio' : 'llamacpp')
				: undefined
		return {
			id: model.id,
			label: model.label,
			summary: model.summary,
			sizeNote: model.sizeNote,
			licence: model.licence,
			serves: model.serves,
			pickOptionsUpTo: model.pickOptionsUpTo,
			minGpuGb: model.minGpuGb,
			...(model.caveat ? { caveat: model.caveat } : {}),
			// One mark per computer: the first the advice lists. The others stay listed, unmarked.
			recommended: advice.ids[0] === model.id,
			...(installedOn ? { installedOn, installedName } : {}),
			...(installedOn === undefined && ollama && model.ollamaTag ? { downloadOn: ollama.url } : {}),
			...(handCommand ? { command: handCommand } : {}),
		}
	})
	return {
		...(gpuGb !== undefined ? { gpuGb } : {}),
		machine: facts ? describeMachine(facts) : '',
		headline: advice.headline,
		apiAdvised: advice.apiAdvised,
		noLocal: advice.noLocal === true,
		servers: servers.map((server) => ({
			runtime: server.runtime,
			label: server.label,
			url: server.url,
			models: server.models.map((item) => ({
				name: item.name,
				...(item.sizeBytes !== undefined ? { sizeBytes: item.sizeBytes } : {}),
				...(curatedForInstalledName(item.name)
					? { curatedId: (curatedForInstalledName(item.name) as { id: string }).id }
					: {}),
			})),
		})),
		models,
	}
}

export interface DecisionHostDeps {
	readonly env?: NodeJS.ProcessEnv
	readonly discover?: () => Promise<FoundServer[]>
	readonly computerReady?: typeof supportsComputerUse
	/** What the default reading of this computer runs with (a test gives it a fake program runner). */
	readonly machineDeps?: MachineDeps
	/**
	 * Reads this computer. `otherGpu` is true only when the person asked for the check (the offer's
	 * Yes): on Windows that is the one probe that starts PowerShell.
	 */
	readonly machine?: (options: { otherGpu: boolean }) => Promise<MachineFacts | undefined>
	readonly test?: typeof testDecisionConnection
	readonly pull?: typeof pullOllamaModel
	readonly warm?: typeof warmDecisionConnection
	/** Where progress of a long download goes (the notification the app listens for). */
	readonly notify?: (method: string, params: Record<string, unknown>) => void
	/** How long a download may be silent before it stops. */
	readonly stallMs?: number
	/** The subscriptions signed in now that can answer decisions; absent reads this computer's sign-ins. */
	readonly subscriptions?: () => Promise<readonly SubscriptionRouteId[]>
	/** `computerUse.offerLocalDecision` as the settings say it now; absent reads the files. */
	readonly offerSetting?: () => boolean
	readonly now?: () => number
	/** The system the prepared message is written for; absent reads this process. */
	readonly platform?: NodeJS.Platform
	readonly wsl?: boolean
}

/** The sentence for a finished test, in the words a person reads. */
export function decisionTestText(result: ConnectionTestResult, conn?: SavedConnection): string {
	if (conn?.provider === 'subscription' && result.ok)
		return `Connected · answered in ${secondsText(result.ms)}`
	if (result.ok && result.uncalibrated)
		return 'Connected, but this server returns no probabilities, so decisions stay with the rules.'
	if (result.ok) return `Connected · ${result.ms} ms`
	return `Not connected: ${result.reason}`
}

export function createDecisionMethods(deps: DecisionHostDeps = {}) {
	const env = deps.env ?? process.env
	const discover = deps.discover ?? (() => discoverLocalServers())
	const detect =
		deps.machine ??
		((options: { otherGpu: boolean }) =>
			detectMachine({
				...deps.machineDeps,
				dataDir: machineDataDir({ env }),
				windowsGpuProbe: options.otherGpu,
			}))
	// GPU, memory and threads do not change while the app runs: read once, and again only when a
	// fuller read (with the other-card probe) is asked for after a cheap one. Free disk does change
	// (a download fills it), so it is read afresh on every read when the default reader is in use.
	let cached: { facts: Promise<MachineFacts | undefined>; otherGpu: boolean } | undefined
	const machine = async (otherGpu: boolean): Promise<MachineFacts | undefined> => {
		if (!cached || (otherGpu && !cached.otherGpu)) {
			const facts = detect({ otherGpu })
			cached = { facts, otherGpu }
			// A read that failed is not kept: the next one tries again.
			facts.catch(() => {
				if (cached?.facts === facts) cached = undefined
			})
		}
		const facts = await cached.facts
		if (!facts || deps.machine) return facts
		const freeDiskGb = await readFreeDiskGb({
			...deps.machineDeps,
			dataDir: machineDataDir({ env }),
		})
		const { freeDiskGb: _stale, ...rest } = facts
		return freeDiskGb === undefined ? rest : { ...rest, freeDiskGb }
	}
	const subscriptions =
		deps.subscriptions ??
		(async (): Promise<readonly SubscriptionRouteId[]> => {
			try {
				return signedInDecisionSubscriptions(await discoverProviders({ env, skipProbes: true }))
			} catch {
				return []
			}
		})
	const noSubscriptionReason = async (): Promise<string | undefined> => {
		if (deps.subscriptions) return undefined
		try {
			return noDecisionSubscriptionReason(await discoverProviders({ env, skipProbes: true }))
		} catch {
			return undefined
		}
	}
	const test = deps.test ?? testDecisionConnection
	const pull = deps.pull ?? pullOllamaModel
	const warm = deps.warm ?? warmDecisionConnection
	const stallMs = deps.stallMs ?? DECISION_GET_STALL_MS
	const offerSetting =
		deps.offerSetting ??
		(() => {
			try {
				return loadConfig({ env }).computerUse?.offerLocalDecision !== false
			} catch {
				return true
			}
		})
	// Only a successful setup start issues a job, bound to its recipe and recommendation.
	const setupJobs = new Map<string, { recipe: string; model: string; checking: boolean }>()
	/** Downloads running now, by model id: a second request for the same model is refused. */
	const downloads = new Map<string, AbortController>()
	const stopDownloads = () => {
		for (const controller of downloads.values()) controller.abort()
		downloads.clear()
	}

	function pausedOf(
		block: Extract<DecisionConfig, { provider: 'subscription' }>,
		sessionId: string,
		clock: () => number,
	): { paused?: string } {
		const line = subscriptionPausedLine(subscriptionRouteStatus(block, sessionId), clock())
		return line ? { paused: line } : {}
	}

	async function subscriptionViews() {
		return (await subscriptions()).map((route) => ({
			route,
			label: subscriptionRouteLabel(route),
			privacy: SUBSCRIPTION_PRIVACY_LINE,
		}))
	}

	async function read(otherGpu = false, sessionId?: string) {
		const block = readBlock(env)
		const [servers, facts] = await Promise.all([discover(), machine(otherGpu)])
		const connection = block
			? {
					kind: kindOf(block),
					label: decisionPlaceLabel(block),
					...(block.provider === 'azure'
						? { address: block.endpoint, model: block.deployment }
						: block.provider === 'subscription'
							? { address: `subscription:${block.route}`, route: block.route }
							: block.provider === 'openai'
								? {
										address: OPENAI_DECISION_ADDRESS,
										...(block.model ? { model: block.model } : {}),
									}
								: {
										address: block.url,
										...(block.model ? { model: block.model } : {}),
									}),
					hasKey: block.provider !== 'subscription' && readDecisionKey({ env }) !== null,
					// A pause belongs to the session that hit it; the app asks for the one in front.
					...(block.provider === 'subscription' && sessionId
						? pausedOf(block, sessionId, deps.now ?? Date.now)
						: {}),
				}
			: undefined
		// One reading of the place for both hosts: the terminal's setup reads it the same way.
		const place = setupPlaceOf(block)
		const switchedOff = env.NAMZU_NO_DECISION === '1'
		const local = localView(servers, facts)
		// The button "Set it up for me" shows only when the recipe says so: nothing connected, no
		// server found, the computer big enough, and the person has not said Off.
		const setup = setupRecipeFor(
			{ place, switchedOff, local },
			{ declined: declinedLocalModel({ env }) },
		)
		return {
			place: block?.provider === 'subscription' ? ('subscription' as const) : place,
			...(connection ? { connection } : {}),
			points: pointsOf(block),
			switchedOff,
			// Declared by this engine: an older one sends no list, and the app then offers no such choice.
			subscriptions: await subscriptionViews(),
			...(await noSubscriptionReason().then((reason) =>
				reason ? { subscriptionsUnavailable: reason } : {},
			)),
			local: {
				...local,
				computerModels: await computerModels(servers, deps.computerReady),
			},
			...(setup ? { setupRecipe: setup.id } : {}),
		}
	}

	/** What the setup methods need: the recipe named in the request, and the engine's own read. */
	function setupRecipeOf(params: Record<string, unknown>) {
		const recipe = findSetupRecipe(field(params, 'recipe') as string)
		if (!recipe) throw new Error('Namzu does not know that setup.')
		return recipe
	}
	const setupSystem = {
		env,
		...(deps.platform ? { platform: deps.platform } : {}),
		...(deps.wsl !== undefined ? { wsl: deps.wsl } : {}),
	}

	function keepPoints(
		previous: DecisionPointsConfig | undefined,
		saved: SavedConnection,
	): DecisionPointsConfig {
		if (previous) return previous
		return saved.provider === 'subscription'
			? SUBSCRIPTION_CONNECTED_POINTS
			: DEFAULT_CONNECTED_POINTS
	}

	function connect(draft: SetupDraft, extra: { readonly keepRoutes?: boolean } = {}) {
		const previous = readBlock(env)?.points
		const connection = draftToConnection(draft)
		if (!connection) throw new Error('The connection is missing its address.')
		const { connection: saved } = saveConnection(draft, { env, ...extra })
		// saveConnection starts the points at their defaults; a person who already chose keeps their choice.
		if (previous)
			setUserConfigValue(['decision'], connectionToBlock(saved, keepPoints(previous, saved)), {
				env,
			})
	}

	return {
		[DECISION_READ_METHOD]: async (params: Record<string, unknown> = {}) => {
			exact(params, ['otherGpu', 'sessionId'])
			if (params.otherGpu !== undefined && typeof params.otherGpu !== 'boolean')
				throw new Error('Invalid otherGpu.')
			if (
				params.sessionId !== undefined &&
				(typeof params.sessionId !== 'string' || params.sessionId.length > 200)
			)
				throw new Error('Invalid sessionId.')
			return read(params.otherGpu === true, params.sessionId)
		},
		[DECISION_SUBSCRIPTIONS_METHOD]: async (params: Record<string, unknown> = {}) => {
			exact(params, [])
			return { subscriptions: await subscriptionViews() }
		},
		[DECISION_OFFER_METHOD]: async (params: Record<string, unknown> = {}) => {
			exact(params, ['sessionId'])
			if (params.sessionId !== undefined && typeof params.sessionId !== 'string')
				throw new Error('Invalid sessionId.')
			const due = shouldOfferComputerUseDecision({
				record: readComputerUseOffer({ env }),
				// A connected decision model (a block, or the shorthand with a saved connection) ends it.
				setting: readBlock(env) ? 'block' : 'absent',
				env,
				now: (deps.now ?? Date.now)(),
				enabled: offerSetting(),
			})
			// One setup prompt per session: the fast-model suggestion, if shown, took it.
			return { due: due && claimSetupPrompt(params.sessionId, 'decision-offer') }
		},
		[DECISION_SETUP_METHOD]: async (params: Record<string, unknown>) => {
			exact(params, ['recipe'])
			const recipe = setupRecipeOf(params)
			const view = (await read(true)) as SetupReadView
			const refusal = setupRefusal(view, { declined: declinedLocalModel({ env }) })
			if (refusal) throw new Error(`There is nothing to set up on this computer. ${refusal}`)
			const start = buildSetupStart(recipe, view, setupSystem)
			if (!start) throw new Error('Namzu found no model that suits this computer.')
			const job = randomUUID()
			setupJobs.set(job, { recipe: start.recipe, model: start.model.id, checking: false })
			// Bound abandoned conversations even when the client disappears without cancelling.
			if (setupJobs.size > 50) setupJobs.delete(setupJobs.keys().next().value as string)
			return { ...start, job }
		},
		[DECISION_SETUP_CHECK_METHOD]: async (params: Record<string, unknown>) => {
			exact(params, ['recipe', 'model', 'giveUp', 'use', 'job', 'cancel'])
			if (params.use !== undefined && typeof params.use !== 'boolean')
				throw new Error('Invalid use.')
			if (params.cancel !== undefined && typeof params.cancel !== 'boolean')
				throw new Error('Invalid cancel.')
			if (params.job !== undefined && (typeof params.job !== 'string' || params.job.length > 80))
				throw new Error('Invalid job.')
			const job = typeof params.job === 'string' && params.job ? params.job : undefined
			const recipe = setupRecipeOf(params)
			const modelId = field(params, 'model') as string
			if (!findCuratedDecisionModel(modelId)) throw new Error('Invalid model.')
			const started = job ? setupJobs.get(job) : undefined
			const active = started?.recipe === recipe.id && started?.model === modelId
			if (params.cancel === true) {
				if (active && job) setupJobs.delete(job)
				return { state: 'waiting', ok: false, text: '' }
			}
			const cancelled = () => active && job !== undefined && !setupJobs.has(job)
			const giveUp = params.giveUp === undefined ? undefined : String(params.giveUp).slice(0, 400)
			const before = readBlock(env)
			let saved = false
			// Keep a second poll from finishing the job while the first is still loading the model.
			if (active && started.checking) return { state: 'waiting' }
			if (active) started.checking = true
			const result = await checkSetup(
				recipe,
				modelId,
				{
					read: async () => (await read()) as SetupReadView,
					started: active,
					cancelled,
					connect: (url, name) => {
						const target = normalizeDecisionAddress(url)
						if (!target || !isLocalAddress(target))
							throw new Error('Choose a server on this computer.')
						saved = true
						connect({ kind: 'local', url: target, model: name })
					},
					test: async () => {
						const block = readBlock(env)
						if (!block) return { ok: false, uncalibrated: false, text: 'Not connected.' }
						const { points: _points, ...connection } = block
						// A model loads on its first question: that step has its own long wait.
						const loaded = await warm(connection as SavedConnection, env)
						if (!loaded || cancelled())
							return {
								ok: false,
								uncalibrated: false,
								text: 'Not connected: the model did not load. Check that its server is running.',
							}
						const result = await test(connection as SavedConnection, env)
						return {
							ok: result.ok,
							uncalibrated: result.ok && result.uncalibrated === true,
							text: decisionTestText(result),
						}
					},
				},
				giveUp,
				{ use: params.use === true },
			).finally(() => {
				if (active) started.checking = false
			})
			// Cancelled while the connect or the test was running: put the saved state back as it was.
			if (saved && cancelled()) {
				if (before) setUserConfigValue(['decision'], before, { env })
				else deleteUserConfigValue(['decision'], { env })
				return { state: 'waiting', ok: false, text: '' }
			}
			if (active && job && result.state !== 'waiting' && result.state !== 'found')
				setupJobs.delete(job)
			return result
		},
		[DECISION_OFFER_ANSWER_METHOD]: async (params: Record<string, unknown>) => {
			exact(params, ['answer'])
			if (params.answer !== 'later' && params.answer !== 'never')
				throw new Error('Answer later or never.')
			recordComputerUseOffer(
				params.answer,
				{ env },
				deps.now ? () => new Date(deps.now?.() ?? 0) : undefined,
			)
			return { ok: true }
		},
		[DECISION_SET_METHOD]: async (params: Record<string, unknown>) => {
			exact(params, [
				'place',
				'kind',
				'url',
				'endpoint',
				'deployment',
				'model',
				'key',
				'keyEnv',
				'point',
				'mode',
				'route',
			])
			if (params.point !== undefined) {
				const point = DECISION_POINT_IDS.find((id) => id === params.point)
				const mode = params.mode
				if (!point || (mode !== 'on' && mode !== 'off'))
					throw new Error('Choose a decision point and on or off.')
				const block = readBlock(env)
				if (!block) throw new Error('Connect a decision model first.')
				setUserConfigValue(
					['decision'],
					{ ...block, points: { ...pointsOf(block), [point]: mode } },
					{ env },
				)
				return read()
			}
			const place = params.place
			// Leaving this computer (or the decision model altogether) ends a download for it.
			if (place === 'off' || place === 'api') stopDownloads()
			if (place === 'off') {
				deleteUserConfigValue(['decision'], { env })
				// Off is an answer: the terminal does not ask again.
				recordOffer('never', { env })
				return read()
			}
			if (place === 'subscription') {
				const route = params.route
				// Only a subscription that is signed in now is connected.
				if (!isSubscriptionRouteId(route) || !(await subscriptions()).includes(route))
					throw new Error('Sign in to that subscription first.')
				// Tested before anything is saved: a plan that does not answer is never written as connected.
				const draft: SetupDraft = { kind: 'subscription', route }
				const candidate = draftToConnection(draft) as SavedConnection
				resetSharedSubscriptionRoutes()
				await warm(candidate, env)
				const result = await test(candidate, env)
				if (!result.ok) {
					throw new Error(
						`Your ${subscriptionRouteLabel(route)} did not answer: ${result.reason}. Nothing was saved.`,
					)
				}
				connect(draft, { keepRoutes: true })
				return read()
			}
			if (place === 'local') {
				const url = normalizeDecisionAddress(field(params, 'url') as string)
				if (!url || !isLocalAddress(url)) throw new Error('Choose a server on this computer.')
				connect({ kind: 'local', url, model: field(params, 'model') as string })
				return read()
			}
			if (place === 'api') {
				const kind = params.kind
				if (kind === 'azure') {
					connect({
						kind: 'azure',
						endpoint: field(params, 'endpoint') as string,
						deployment: field(params, 'deployment') as string,
						...(field(params, 'key', false) ? { key: field(params, 'key', false) as string } : {}),
					})
				} else if (kind === 'openrouter') {
					const key = field(params, 'key', false)
					const keyEnv = field(params, 'keyEnv', false)
					connect({
						kind: 'openrouter',
						model: field(params, 'model') as string,
						...(key ? { key } : {}),
						...(keyEnv ? { keyEnv } : {}),
					})
				} else if (kind === 'openai') {
					// A key Namzu already holds is reused where it is; one typed here is saved privately.
					const key = field(params, 'key', false)
					const keyEnv = field(params, 'keyEnv', false)
					const model = field(params, 'model', false)
					connect({
						kind: 'openai',
						...(model ? { model } : {}),
						...(key ? { key } : {}),
						...(keyEnv ? { keyEnv } : {}),
					})
				} else if (kind === 'http') {
					const model = field(params, 'model', false)
					const key = field(params, 'key', false)
					connect({
						kind: 'http',
						url: field(params, 'url') as string,
						...(model ? { model } : {}),
						...(key ? { key } : {}),
					})
				} else throw new Error('Choose how to connect through an API.')
				return read()
			}
			throw new Error('Choose through your subscription, through an API, on this computer or off.')
		},
		[DECISION_TEST_METHOD]: async (params: Record<string, unknown> = {}) => {
			exact(params, ['warm'])
			const block = readBlock(env)
			if (!block) return { ok: false, text: 'Not connected: no decision model is chosen.' }
			const { points: _points, ...connection } = block
			// A model on this computer loads on its first question. The app asks for that step alone,
			// with a long wait, and then for the test, which is short.
			if (params.warm === true) {
				const loaded = await warm(connection as SavedConnection, env)
				return {
					ok: loaded,
					uncalibrated: false,
					text: loaded
						? 'The model is loaded.'
						: 'Not connected: the model did not load. Check that its server is running.',
				}
			}
			const result = await test(connection as SavedConnection, env)
			return {
				ok: result.ok,
				uncalibrated: result.ok && result.uncalibrated === true,
				text: decisionTestText(result, connection as SavedConnection),
			}
		},
		[DECISION_GET_CANCEL_METHOD]: async (params: Record<string, unknown>) => {
			exact(params, ['id'])
			const id = field(params, 'id') as string
			const controller = downloads.get(id)
			if (!controller) return { cancelled: false }
			// Forgotten at once, so asking again right after is not refused.
			downloads.delete(id)
			controller.abort()
			return { cancelled: true }
		},
		[DECISION_GET_METHOD]: async (params: Record<string, unknown>) => {
			exact(params, ['id', 'url', 'confirmed'])
			if (params.confirmed !== true) throw new Error('Downloading a model needs your yes first.')
			const id = field(params, 'id') as string
			const computer = COMPUTER_DOWNLOADS.find((item) => item.id === id)
			const model = computer ?? findCuratedDecisionModel(id)
			if (!model?.ollamaTag) throw new Error('Namzu cannot download this model for you.')
			const url = normalizeDecisionAddress(field(params, 'url') as string)
			if (computer && url !== LOCAL_OLLAMA) throw new Error('Choose Ollama on this computer.')
			const servers = await discover()
			const server = servers.find((item) => item.runtime === 'ollama' && item.url === url)
			if (!server) throw new Error('Ollama is not answering on this computer.')
			if (downloads.has(id)) throw new Error(`${model.label} is already downloading.`)
			const controller = new AbortController()
			downloads.set(id, controller)
			let stalled = false
			let timer: ReturnType<typeof setTimeout> | undefined
			const arm = () => {
				if (timer) clearTimeout(timer)
				timer = setTimeout(() => {
					stalled = true
					controller.abort()
				}, stallMs)
			}
			arm()
			const track = createPullProgressTracker()
			let biggest = 0
			try {
				const result = await pull(server.url, model.ollamaTag, {
					signal: controller.signal,
					onProgress: (progress) => {
						arm()
						if (progress.totalBytes !== undefined && progress.totalBytes > biggest)
							biggest = progress.totalBytes
						const event = track(progress)
						if (event) deps.notify?.(DECISION_PROGRESS_NOTIFICATION, { id, ...event })
					},
				})
				if (stalled)
					return {
						ok: false,
						text: 'The download stopped: nothing arrived for 2 minutes. Try again.',
					}
				if (controller.signal.aborted)
					return { ok: false, cancelled: true, text: 'The download was cancelled.' }
				if (!result.ok) return { ok: false, text: `The download did not finish: ${result.reason}.` }
				return {
					ok: true,
					name: model.ollamaTag,
					text: `Downloaded ${model.label}${biggest >= 50e6 ? ` (${formatBytes(biggest)})` : ''}.`,
				}
			} finally {
				if (timer) clearTimeout(timer)
				// A newer download of the same model may have taken the slot after a cancel.
				if (downloads.get(id) === controller) downloads.delete(id)
			}
		},
	}
}
