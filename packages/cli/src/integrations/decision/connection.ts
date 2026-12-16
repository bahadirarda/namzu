import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parse as parseYaml } from 'yaml'

import { isLocalAddress, normalizeDecisionAddress } from '@namzu/decision'
import { renameResilientSync } from '@namzu/sdk'
import {
	DECISION_POINT_IDS,
	type DecisionConfig,
	type DecisionPointsConfig,
} from '../../config/schema.js'
import { clearStoredApiKey, readStoredApiKey, writeStoredApiKey } from '../credentials/index.js'
import { resolveNamzuHome } from '../state/home.js'
import { LOCAL_SERVERS } from './local-setup.js'
import { OPENAI_DECISION_ADDRESS } from './openai.js'
import { OPENROUTER_DECISION_URL } from './openrouter.js'
import { defaultPointMode } from './points.js'
import {
	SUBSCRIPTION_STATUS_LABEL,
	type SubscriptionRouteId,
	isSubscriptionRouteId,
	subscriptionPausedLine,
	subscriptionPlaceLabel,
	subscriptionRouteStatus,
} from './subscription.js'

/**
 * The decision model a person connected from the terminal.
 *
 * The endpoint, deployment or url, and model are not secret: they are kept in
 * `decision-connection.json` beside the config, and written into the user
 * config's `decision` block. The key is secret and goes to the private
 * credential store under {@link DECISION_KEY_ID}, never to a config file.
 */

/** The id the decision key has in the private credential store (`api-keys.json`). */
export const DECISION_KEY_ID = 'decision'

/**
 * What the points start as when a person connects. A point that can only miss a chime
 * (`notify`), withdraw a suggestion (`skill`) or choose a control only when it is sure
 * (`pick`) acts; a point that can keep a memory out of the store (`memory`) only records
 * until the person has seen the log and turns it on.
 */
export const DEFAULT_CONNECTED_POINTS: DecisionPointsConfig = {
	notify: 'on',
	memory: 'shadow',
	skill: 'on',
	pick: 'on',
}

/** One line saying which points act as soon as a model is connected and which only record. */
/**
 * The points a connection through a subscription starts with. Short excerpts go to a plan the person
 * pays for, so only the low-stakes points act (and only on a confident answer); `memory` records, and
 * `pick` is not asked at all: a click cannot wait for a plan call.
 */
export const SUBSCRIPTION_CONNECTED_POINTS: DecisionPointsConfig = {
	notify: 'on',
	memory: 'shadow',
	skill: 'on',
	goal: 'on',
	pick: 'off',
}

export function connectedPointsNotice(
	points: DecisionPointsConfig = DEFAULT_CONNECTED_POINTS,
): string {
	const names = (mode: string) =>
		Object.entries(points)
			.filter(([, value]) => value === mode)
			.map(([name]) => name)
	const on = names('on')
	const shadow = names('shadow')
	const join = (list: string[]) =>
		list.length > 2
			? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`
			: list.join(' and ')
	if (on.length === 0 && shadow.length === 0) return 'No decision point is on.'
	const parts: string[] = []
	if (on.length > 0) parts.push(`${join(on)} ${on.length > 1 ? 'are' : 'is'} on`)
	if (shadow.length > 0)
		parts.push(
			`${join(shadow)} only record${shadow.length > 1 ? '' : 's'} to the decision log until you set ${shadow.length > 1 ? 'them' : 'it'} to on`,
		)
	return `${parts.join('; ')}.`
}

export type SavedConnection =
	| {
			readonly provider: 'subscription'
			readonly route: SubscriptionRouteId
			readonly model?: string
			readonly maxCallsPerSession?: number
	  }
	| { readonly provider: 'azure'; readonly endpoint: string; readonly deployment: string }
	| {
			readonly provider: 'http'
			readonly url: string
			readonly model?: string
			/** The variable the key is read from at call time; set when a key already lives in the environment. */
			readonly apiKeyEnv?: string
	  }
	| {
			readonly provider: 'local'
			readonly url: string
			readonly model: string
			readonly wire?: 'auto' | 'decision' | 'chat'
			readonly timeoutMs?: number
			readonly apiKeyEnv?: string
	  }
	| {
			readonly provider: 'openai'
			readonly model?: string
			readonly apiKeyEnv?: string
			readonly timeoutMs?: number
	  }

export interface ConnectionOptions {
	/** The OS home (testing); the namzu home is resolved under it. */
	readonly home?: string
	readonly env?: NodeJS.ProcessEnv
}

function homeDir(opts: ConnectionOptions): string {
	return resolveNamzuHome({
		...(opts.home ? { home: opts.home } : {}),
		env: opts.env ?? process.env,
	})
}

export function connectionPath(opts: ConnectionOptions = {}): string {
	return join(homeDir(opts), 'decision-connection.json')
}

export function readConnection(opts: ConnectionOptions = {}): SavedConnection | undefined {
	try {
		const parsed = JSON.parse(readFileSync(connectionPath(opts), 'utf8')) as Record<string, unknown>
		if (
			parsed.provider === 'azure' &&
			typeof parsed.endpoint === 'string' &&
			typeof parsed.deployment === 'string'
		) {
			return { provider: 'azure', endpoint: parsed.endpoint, deployment: parsed.deployment }
		}
		if (parsed.provider === 'http' && typeof parsed.url === 'string') {
			return {
				provider: 'http',
				url: parsed.url,
				...(typeof parsed.model === 'string' && parsed.model ? { model: parsed.model } : {}),
				...(typeof parsed.apiKeyEnv === 'string' && parsed.apiKeyEnv
					? { apiKeyEnv: parsed.apiKeyEnv }
					: {}),
			}
		}
		if (parsed.provider === 'subscription' && isSubscriptionRouteId(parsed.route)) {
			return {
				provider: 'subscription',
				route: parsed.route,
				...(typeof parsed.model === 'string' && parsed.model ? { model: parsed.model } : {}),
				...(typeof parsed.maxCallsPerSession === 'number' && parsed.maxCallsPerSession > 0
					? { maxCallsPerSession: parsed.maxCallsPerSession }
					: {}),
			}
		}
		if (parsed.provider === 'openai') {
			return {
				provider: 'openai',
				...(typeof parsed.model === 'string' && parsed.model ? { model: parsed.model } : {}),
				...(typeof parsed.apiKeyEnv === 'string' && parsed.apiKeyEnv
					? { apiKeyEnv: parsed.apiKeyEnv }
					: {}),
				...(typeof parsed.timeoutMs === 'number' && parsed.timeoutMs > 0
					? { timeoutMs: parsed.timeoutMs }
					: {}),
			}
		}
		const localUrl =
			parsed.provider === 'local' && typeof parsed.url === 'string'
				? normalizeDecisionAddress(parsed.url)
				: undefined
		if (localUrl !== undefined && typeof parsed.model === 'string' && parsed.model) {
			return {
				provider: 'local',
				url: localUrl,
				model: parsed.model,
				...(parsed.wire === 'auto' || parsed.wire === 'decision' || parsed.wire === 'chat'
					? { wire: parsed.wire }
					: {}),
				...(typeof parsed.timeoutMs === 'number' && parsed.timeoutMs > 0
					? { timeoutMs: parsed.timeoutMs }
					: {}),
				...(typeof parsed.apiKeyEnv === 'string' && parsed.apiKeyEnv
					? { apiKeyEnv: parsed.apiKeyEnv }
					: {}),
			}
		}
	} catch {
		// Absent or damaged: nothing is connected.
	}
	return undefined
}

function writeAtomic(path: string, body: string): void {
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
	const temp = `${path}.${randomUUID()}.tmp`
	try {
		writeFileSync(temp, body, { mode: 0o600 })
		renameResilientSync(temp, path, { cleanup: true })
	} catch (error) {
		rmSync(temp, { force: true })
		throw error
	}
}

export function writeConnection(conn: SavedConnection, opts: ConnectionOptions = {}): void {
	writeAtomic(connectionPath(opts), `${JSON.stringify(conn, null, 2)}\n`)
	resetBoundKeyCache()
}

/** The `decision` block for a connection, with the points the person starts on. */
export function connectionToBlock(
	conn: SavedConnection,
	points: DecisionPointsConfig = conn.provider === 'subscription'
		? SUBSCRIPTION_CONNECTED_POINTS
		: DEFAULT_CONNECTED_POINTS,
): DecisionConfig {
	return { ...conn, points }
}

/**
 * Keep the model id an OpenAI connection settled on (the other known id answered), so the next
 * run asks it first. Changes nothing when no OpenAI connection is saved.
 */
export function saveOpenAiModel(model: string, opts: ConnectionOptions = {}): void {
	const conn = readConnection(opts)
	if (conn?.provider !== 'openai' || conn.model === model) return
	writeConnection({ ...conn, model }, opts)
}

export function saveDecisionKey(key: string, opts: ConnectionOptions = {}): string {
	const path = writeStoredApiKey(DECISION_KEY_ID, key, opts.home)
	resetBoundKeyCache()
	return path
}

export function readDecisionKey(opts: ConnectionOptions = {}): string | null {
	return readStoredApiKey(DECISION_KEY_ID, opts.home)
}

/** Remove the saved decision key; no error when there is none. */
export function clearDecisionKey(opts: ConnectionOptions = {}): void {
	clearStoredApiKey(DECISION_KEY_ID, opts.home)
	resetBoundKeyCache()
}

/** The address a saved key belongs to: the endpoint of an azure connection, the url of an http one. */
export function connectionAddress(conn: SavedConnection): string {
	if (conn.provider === 'subscription') return `subscription:${conn.route}`
	if (conn.provider === 'openai') return OPENAI_DECISION_ADDRESS
	return conn.provider === 'azure' ? conn.endpoint : conn.url
}

const boundKeys = new Map<string, string | null>()

/** Forget what {@link readBoundDecisionKey} remembered; a save or a clear does this itself. */
export function resetBoundKeyCache(): void {
	boundKeys.clear()
}

/**
 * The saved key, only for the address it was saved with. A block that names another
 * address (a managed or hand-written one) gets nothing, so a key never reaches a server
 * the person did not give it to. Read once per address and process: each read of the
 * private file proves it private, which on Windows is several processes.
 */
export function readBoundDecisionKey(address: string, opts: ConnectionOptions = {}): string | null {
	const id = `${opts.home ?? ''}\u0000${address}`
	const known = boundKeys.get(id)
	if (known !== undefined) return known
	const conn = readConnection(opts)
	const key = conn && connectionAddress(conn) === address ? readDecisionKey(opts) : null
	boundKeys.set(id, key)
	return key
}

/**
 * Resolve `decision: true` in a raw user config to the block it stands for: the saved
 * connection with the default points, or nothing when none is connected. A mapping and
 * any other value are returned as they were.
 */
export function resolveDecisionShorthand(value: unknown, opts: ConnectionOptions = {}): unknown {
	if (value !== true) return value
	const conn = readConnection(opts)
	return conn ? connectionToBlock(conn) : undefined
}

/** What the user's config says about the decision model, read raw: the shorthand, a block, or nothing. */
export function readUserDecisionSetting(
	opts: ConnectionOptions = {},
): 'shorthand' | 'block' | 'absent' {
	try {
		const parsed = parseYaml(readFileSync(join(homeDir(opts), 'config.yaml'), 'utf8')) as Record<
			string,
			unknown
		> | null
		const value = parsed?.decision
		if (value === true) return 'shorthand'
		if (value !== undefined && value !== null && value !== false) return 'block'
	} catch {
		// No file, or one that does not parse: the loader reports that, not this.
	}
	return 'absent'
}

// --- the offer: asked after a model pick, answered once -------------------------------

export type OfferAnswer = 'later' | 'never'

export interface OfferRecord {
	readonly answer: OfferAnswer
	readonly at: string
}

export function offerPath(opts: ConnectionOptions = {}): string {
	return join(homeDir(opts), 'decision-offer.json')
}

/**
 * The answer to the offer made at the first computer-use step. It has its own record, so a "Not
 * now" given at a model pick does not silence it, and the other way round.
 */
export function computerUseOfferPath(opts: ConnectionOptions = {}): string {
	return join(homeDir(opts), 'computer-use-decision-offer.json')
}

function readOfferFile(path: string): OfferRecord | undefined {
	try {
		const parsed = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
		if ((parsed.answer === 'later' || parsed.answer === 'never') && typeof parsed.at === 'string') {
			return { answer: parsed.answer, at: parsed.at }
		}
	} catch {
		// An unreadable record reads as never asked: one more question, never a skipped one.
	}
	return undefined
}

export function readOffer(opts: ConnectionOptions = {}): OfferRecord | undefined {
	return readOfferFile(offerPath(opts))
}

export function readComputerUseOffer(opts: ConnectionOptions = {}): OfferRecord | undefined {
	return readOfferFile(computerUseOfferPath(opts))
}

export function recordOffer(
	answer: OfferAnswer,
	opts: ConnectionOptions = {},
	now: () => Date = () => new Date(),
): void {
	writeAtomic(offerPath(opts), `${JSON.stringify({ answer, at: now().toISOString() })}\n`)
}

export function recordComputerUseOffer(
	answer: OfferAnswer,
	opts: ConnectionOptions = {},
	now: () => Date = () => new Date(),
): void {
	writeAtomic(
		computerUseOfferPath(opts),
		`${JSON.stringify({ answer, at: now().toISOString() })}\n`,
	)
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Whether the offer is made now. Never after "Don't ask again"; at most once a day after
 * "Not now"; never while a model is connected or the kill switch is set.
 */
export function shouldOfferDecisionSetup(input: {
	readonly record: OfferRecord | undefined
	readonly setting: 'shorthand' | 'block' | 'absent'
	readonly env: NodeJS.ProcessEnv
	readonly now: number
}): boolean {
	if (input.env.NAMZU_NO_DECISION === '1') return false
	if (input.setting !== 'absent') return false
	if (!input.record) return true
	if (input.record.answer === 'never') return false
	const at = Date.parse(input.record.at)
	return Number.isNaN(at) || input.now - at >= DAY_MS
}

/**
 * Whether the computer-use offer is made now. The same answers as the offer after a model pick
 * (never after "Don't ask again", once a day after "Not now", never with the kill switch or while
 * a model is connected), plus the setting `computerUse.offerLocalDecision`, which is on unless
 * the person turned it off.
 */
export function shouldOfferComputerUseDecision(input: {
	readonly record: OfferRecord | undefined
	readonly setting: 'shorthand' | 'block' | 'absent'
	readonly env: NodeJS.ProcessEnv
	readonly now: number
	/** `computerUse.offerLocalDecision`; absent means on. */
	readonly enabled?: boolean
}): boolean {
	if (input.enabled === false) return false
	return shouldOfferDecisionSetup(input)
}

/** Where a connection runs and which model, in plain words: `On this computer: kev:4b (Ollama)`. */
export function decisionPlaceLabel(conn: DecisionConfig): string {
	if (conn.provider === 'subscription') return subscriptionPlaceLabel(conn.route)
	if (conn.provider === 'azure') return `Through an API: Azure AI Foundry (${conn.deployment})`
	if (conn.provider === 'openai') {
		return `Through an API: OpenAI (your API key)${conn.model ? ` (${conn.model})` : ''}`
	}
	if (conn.provider === 'local') {
		const port = hostPort(conn.url)
		const runtime = LOCAL_SERVERS.find((spec) => String(spec.port) === port)?.label
		const where = isLocalAddress(conn.url) ? 'On this computer' : `Own server ${hostOf(conn.url)}`
		return `${where}: ${conn.model.replace(/:latest$/, '')}${runtime && isLocalAddress(conn.url) ? ` (${runtime})` : ''}`
	}
	if (conn.url === OPENROUTER_DECISION_URL) {
		return `Through an API: OpenRouter${conn.model ? ` (${conn.model})` : ''}`
	}
	return `Through an API: ${hostOf(conn.url)}${conn.model ? ` (${conn.model})` : ''}`
}

function hostOf(address: string): string {
	try {
		return new URL(address.includes('://') ? address : `http://${address}`).host
	} catch {
		return address
	}
}

function hostPort(address: string): string {
	try {
		return new URL(address.includes('://') ? address : `http://${address}`).port
	} catch {
		return ''
	}
}

/** The one line `/status` shows: off, connected (with the points that act) or not connected. */
export function decisionStatusLine(input: {
	readonly config: DecisionConfig | undefined
	readonly connected: boolean
	readonly env: NodeJS.ProcessEnv
	/** The session whose subscription calls are counted; a pause is shown for this session only. */
	readonly sessionId?: string
}): string {
	if (input.env.NAMZU_NO_DECISION === '1') return 'Off (NAMZU_NO_DECISION)'
	if (!input.config && !input.connected) return 'Not connected'
	const points = input.config?.points ?? {}
	const named = DECISION_POINT_IDS.map(
		(name) => [name, points[name] ?? defaultPointMode(name)] as const,
	)
		.filter(([, mode]) => mode !== 'off')
		.map(([name, mode]) => `${name} ${mode}`)
	const place = input.config ? ` · ${decisionPlaceLabel(input.config)}` : ''
	if (input.config?.provider === 'subscription') {
		const paused = subscriptionPausedLine(subscriptionRouteStatus(input.config, input.sessionId))
		return `Connected · ${SUBSCRIPTION_STATUS_LABEL}${named.length > 0 ? ` · ${named.join(', ')}` : ' · no point is on'}${paused ? ` · ${paused}` : ''}`
	}
	return `Connected${place}${named.length > 0 ? ` · ${named.join(', ')}` : ' · no point is on'}`
}
