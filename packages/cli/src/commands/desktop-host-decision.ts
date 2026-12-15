import { readFileSync } from 'node:fs'
import {
	CURATED_DECISION_MODELS,
	curatedForInstalledName,
	findCuratedDecisionModel,
	isLocalAddress,
	modelGetCommand,
	normalizeDecisionAddress,
	recommendLocalModels,
} from '@namzu/decision'
import { parse as parseYaml } from 'yaml'
import {
	DECISION_POINT_IDS,
	type DecisionConfig,
	type DecisionPointId,
	type DecisionPointMode,
	type DecisionPointsConfig,
} from '../config/schema.js'
import { deleteUserConfigValue, setUserConfigValue, userConfigPath } from '../config/user-config.js'
import {
	DEFAULT_CONNECTED_POINTS,
	type SavedConnection,
	connectionToBlock,
	decisionPlaceLabel,
	readDecisionKey,
	recordOffer,
	resolveDecisionShorthand,
} from '../integrations/decision/connection.js'
import {
	type FoundServer,
	createPullReporter,
	detectGpuGb,
	discoverLocalServers,
	formatBytes,
	machineProfile,
	pullOllamaModel,
} from '../integrations/decision/local-setup.js'
import { OPENROUTER_DECISION_URL } from '../integrations/decision/openrouter.js'
import { defaultPointMode } from '../integrations/decision/points.js'
import {
	type ConnectionTestResult,
	type SetupDraft,
	draftToConnection,
	saveConnection,
	testDecisionConnection,
} from '../integrations/decision/setup.js'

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
			if (provider === 'azure' || provider === 'http' || provider === 'local')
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

type ConnectionKind = 'azure' | 'http' | 'openrouter' | 'local'

function kindOf(block: DecisionConfig): ConnectionKind {
	if (block.provider === 'azure') return 'azure'
	if (block.provider === 'local') return 'local'
	return block.url === OPENROUTER_DECISION_URL ? 'openrouter' : 'http'
}

export interface LocalView {
	gpuGb?: number
	headline: string
	apiAdvised: boolean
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

function localView(servers: readonly FoundServer[], gpuGb: number | undefined): LocalView {
	const advice = recommendLocalModels(machineProfile(servers, gpuGb))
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
			recommended: advice.ids.includes(model.id),
			...(installedOn ? { installedOn, installedName } : {}),
			...(installedOn === undefined && ollama && model.ollamaTag ? { downloadOn: ollama.url } : {}),
			...(handCommand ? { command: handCommand } : {}),
		}
	})
	return {
		...(gpuGb !== undefined ? { gpuGb } : {}),
		headline: advice.headline,
		apiAdvised: advice.apiAdvised,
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
	readonly gpu?: () => Promise<number | undefined>
	readonly test?: typeof testDecisionConnection
	readonly pull?: typeof pullOllamaModel
}

/** The sentence for a finished test, in the words a person reads. */
export function decisionTestText(result: ConnectionTestResult): string {
	if (result.ok && result.uncalibrated)
		return 'Connected, but this server returns no probabilities, so decisions stay with the rules.'
	if (result.ok) return `Connected · ${result.ms} ms`
	return `Not connected: ${result.reason}`
}

export function createDecisionMethods(deps: DecisionHostDeps = {}) {
	const env = deps.env ?? process.env
	const discover = deps.discover ?? (() => discoverLocalServers())
	const gpu = deps.gpu ?? (() => detectGpuGb())
	const test = deps.test ?? testDecisionConnection
	const pull = deps.pull ?? pullOllamaModel

	async function read() {
		const block = readBlock(env)
		const [servers, gpuGb] = await Promise.all([discover(), gpu()])
		const connection = block
			? {
					kind: kindOf(block),
					label: decisionPlaceLabel(block),
					...(block.provider === 'azure'
						? { address: block.endpoint, model: block.deployment }
						: {
								address: block.url,
								...(block.model ? { model: block.model } : {}),
							}),
					hasKey: readDecisionKey({ env }) !== null,
				}
			: undefined
		const place = !block
			? 'off'
			: block.provider === 'local' && isLocalAddress(block.url)
				? 'local'
				: 'api'
		return {
			place,
			...(connection ? { connection } : {}),
			points: pointsOf(block),
			switchedOff: env.NAMZU_NO_DECISION === '1',
			local: localView(servers, gpuGb),
		}
	}

	function keepPoints(previous: DecisionPointsConfig | undefined): DecisionPointsConfig {
		return previous ?? DEFAULT_CONNECTED_POINTS
	}

	function connect(draft: SetupDraft) {
		const previous = readBlock(env)?.points
		const connection = draftToConnection(draft)
		if (!connection) throw new Error('The connection is missing its address.')
		const { connection: saved } = saveConnection(draft, { env })
		// saveConnection starts the points at their defaults; a person who already chose keeps their choice.
		if (previous)
			setUserConfigValue(['decision'], connectionToBlock(saved, keepPoints(previous)), { env })
	}

	return {
		[DECISION_READ_METHOD]: async (params: Record<string, unknown> = {}) => {
			exact(params, [])
			return read()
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
			if (place === 'off') {
				deleteUserConfigValue(['decision'], { env })
				// Off is an answer: the terminal does not ask again.
				recordOffer('never', { env })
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
			throw new Error('Choose through an API, on this computer or off.')
		},
		[DECISION_TEST_METHOD]: async (params: Record<string, unknown> = {}) => {
			exact(params, [])
			const block = readBlock(env)
			if (!block) return { ok: false, text: 'Not connected: no decision model is chosen.' }
			const { points: _points, ...connection } = block
			const result = await test(connection as SavedConnection, env)
			return {
				ok: result.ok,
				uncalibrated: result.ok && result.uncalibrated === true,
				text: decisionTestText(result),
			}
		},
		[DECISION_GET_METHOD]: async (params: Record<string, unknown>) => {
			exact(params, ['id', 'url', 'confirmed'])
			if (params.confirmed !== true) throw new Error('Downloading a model needs your yes first.')
			const model = findCuratedDecisionModel(field(params, 'id') as string)
			if (!model?.ollamaTag) throw new Error('Namzu cannot download this model for you.')
			const url = normalizeDecisionAddress(field(params, 'url') as string)
			const servers = await discover()
			const server = servers.find((item) => item.runtime === 'ollama' && item.url === url)
			if (!server) throw new Error('Ollama is not answering on this computer.')
			const report = createPullReporter(model.ollamaTag)
			let biggest = 0
			const result = await pull(server.url, model.ollamaTag, {
				onProgress: (progress) => {
					report(progress)
					if (progress.totalBytes !== undefined && progress.totalBytes > biggest)
						biggest = progress.totalBytes
				},
			})
			if (!result.ok) return { ok: false, text: `The download did not finish: ${result.reason}.` }
			return {
				ok: true,
				name: model.ollamaTag,
				text: `Downloaded ${model.label}${biggest >= 50e6 ? ` (${formatBytes(biggest)})` : ''}.`,
			}
		},
	}
}
