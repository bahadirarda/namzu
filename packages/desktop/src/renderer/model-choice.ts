import type { ReasoningEffort } from '@namzu/sdk'
import type {
	ComposerModelSettings,
	ModelCatalogueView,
	PalView,
	ProviderView,
} from '../shared/protocol.js'
import { usableProviders } from '../shared/provider-connections.js'

export interface ModelChoice {
	provider: string
	model: string
	label?: string
	/**
	 * Only read from older saved choices: `default` once followed the engine's recommended model.
	 * It is resolved to that row once and dropped on the next save.
	 */
	preset?: 'default'
	/** The picker settled on this model by itself rather than the person choosing it. */
	auto?: true
}

type Row = ModelCatalogueView['models'][number]

/** What the trigger and the first picker row call Auto. */
export const AUTO_LABEL = 'Auto'
/** The one line under the Auto row. */
export const AUTO_NOTE = 'Picks a model for each task'

/**
 * Whether Auto is offered for this conversation and whether it is what runs. It is offered only
 * when the CLI reported it (a `routing` block is configured), never for a Pal (the Pal's model is
 * the source of truth) and never on an external engine. The person's saved choice wins over what
 * the conversation started with; with none saved, the CLI's own answer stands.
 */
export function resolveAutoRouting({
	providers,
	saved,
	palConversation,
	engine,
}: {
	providers: ProviderView
	/** `DraftSettings.autoRouting`: true chose Auto, false picked a model by hand. */
	saved?: boolean
	palConversation: boolean
	engine: string
}): { available: boolean; active: boolean } {
	const reported = providers.auto
	if (!reported || palConversation || engine !== 'namzu') return { available: false, active: false }
	return { available: true, active: saved ?? reported.active }
}

/**
 * A landing uses today's Pal default; an ordinary conversation owns its pinned route. A Pal's own
 * conversation always shows the Pal's current model: picking another one there changes the Pal.
 */
/** The saved model sits on a service this computer's list no longer has; an outside engine's own list is separate. */
export function choiceGone(providers: ProviderView, choice: ModelChoice | undefined): boolean {
	return Boolean(
		choice &&
			providers.available.length > 0 &&
			!OUTSIDE_ENGINES.includes(choice.provider) &&
			!providers.available.some((item) => item.id === choice.provider),
	)
}

/**
 * `choiceGone`, or the only service there was has been seen to go. An empty list proves nothing by
 * itself.
 */
export function modelGone(providers: ProviderView, choice: { provider: string }): boolean {
	return (
		Boolean(choice.provider) &&
		(choiceGone(providers, { provider: choice.provider, model: '' }) ||
			(providers.available.length === 0 &&
				Boolean(providers.dropped?.some((row) => row.id === choice.provider))))
	)
}

/**
 * The service that keeps a conversation from sending: a scheduled run's, until a person picks a
 * model that can answer, else the one of the model it would send on.
 */
export function blockedService(
	providers: ProviderView,
	draftChoice: ModelChoice | undefined,
	route: { provider: string },
): string | undefined {
	const ran = providers.runSignedOut?.id
	if (ran && (!draftChoice || draftChoice.auto || modelGone(providers, draftChoice))) return ran
	return modelGone(providers, route) ? route.provider : undefined
}

const OUTSIDE_ENGINES = ['codex-cli', 'claude-code']
/** Model programs that run on this computer: nothing to sign in to, they are running or not. */
const LOCAL_PROGRAMS = ['ollama', 'lmstudio']
/** Services reached by an account that is signed in to. */
const ACCOUNT_SERVICES = ['anthropic', 'codex']

// Pairs, not an object: the ids are wire values and stay quoted.
const SERVICE_NAMES = new Map([
	['anthropic', 'Claude'],
	['codex', 'ChatGPT'],
	['openai', 'OpenAI'],
	['openrouter', 'OpenRouter'],
	['deepseek', 'DeepSeek'],
	['google', 'Gemini'],
	['zen', 'Zen'],
	['zen-go', 'Zen Go'],
	['ollama', 'Ollama'],
	['lmstudio', 'LM Studio'],
	['m365copilot', 'Microsoft 365 Copilot'],
	['bedrock', 'AWS Bedrock'],
	['http', 'Your custom endpoint'],
])

/** The name of a service that is not on the list, by the id it was saved under. */
export function goneServiceName(id: string): string {
	return SERVICE_NAMES.get(id) ?? id.charAt(0).toUpperCase() + id.slice(1)
}

/** Why a service that is not on the list cannot answer, and what there is to do about the service. */
function whyGone(
	providers: ProviderView,
	id: string,
): { cause: string; fix?: 'start' | 'sign-in' } {
	const row = providers.dropped?.find((item) => item.id === id)
	const name = goneServiceName(id)
	if (row?.freeRemoved) return { cause: 'The free models were removed' }
	// All that is known of a program that is not listed is that it did not answer.
	if (LOCAL_PROGRAMS.includes(id)) return { cause: `Namzu can’t reach ${name}`, fix: 'start' }
	if (row?.reason) return { cause: row.reason, fix: 'sign-in' }
	if (!ACCOUNT_SERVICES.includes(id) || row?.via === 'key')
		return { cause: `${name} isn’t connected` }
	// How it was connected is not known after a restart: it may have been a key that was removed.
	return {
		cause: row?.via === 'sign-in' ? `${name} needs signing in again` : `${name} isn’t connected`,
		fix: 'sign-in',
	}
}

/**
 * What a person reads when the model of this conversation cannot be reached from here. With nothing
 * else to choose, connecting a model is left to the card that asks for it.
 */
export function modelUnavailableText(providers: ProviderView, id: string): string {
	const { cause, fix } = whyGone(providers, id)
	const others = usableProviders(providers).length > 0
	const other = others ? ', or choose another model' : ''
	const next =
		fix === 'start'
			? ` Start it${other}.`
			: fix === 'sign-in'
				? ` Sign in again${other}.`
				: others
					? ' Choose another model.'
					: ''
	return `${cause}, so this conversation can’t send.${next}`
}

/** What a send, a retry or a review answers while the line above the box says why. */
export function modelRefusal(providers: ProviderView): string {
	return usableProviders(providers).length > 0
		? 'Choose another model, then try again.'
		: 'Connect a model, then try again.'
}

/** A send or retry refused because the conversation's model cannot be reached: a toast, not an error. */
export class ModelUnavailableRefusal extends Error {
	constructor(providers: ProviderView) {
		super(`${modelRefusal(providers)} Your message is kept.`)
	}
}

/** A scheduled run's conversation whose model cannot be reached: it goes on only when that changes. */
export function runUnavailableNotice(
	providers: ProviderView,
	draftChoice?: ModelChoice,
): { text: string; signIn: boolean } | undefined {
	const ran = providers.runSignedOut
	// A model picked here that can answer ends it, before the next read of the services says so.
	if (!ran || blockedService(providers, draftChoice, { provider: '' }) !== ran.id) return undefined
	const { fix } = whyGone(providers, ran.id)
	const name = goneServiceName(ran.id)
	const others = usableProviders(providers).length > 0
	const other = others ? ', or choose another model,' : ''
	const text =
		fix === 'start'
			? `This task ran on ${name}, which Namzu can’t reach. Start it${other} to continue it.`
			: fix === 'sign-in'
				? `This task ran on ${name}, which needs signing in. Sign in again${other} to continue it.`
				: `This task ran on ${name}, which isn’t connected.${others ? ' Choose another model to continue it.' : ''}`
	return { text, signIn: fix === 'sign-in' }
}

/**
 * The one quiet line above the box when a model this conversation uses cannot be reached: its own,
 * which it keeps, or the saved default another one stands in for. A service the conversation does
 * not use is never spoken of.
 */
export function replacedModelNotice(
	providers: ProviderView,
	draftChoice: ModelChoice | undefined,
	shown: ModelChoice,
	/** It has messages, or a reply running. */
	started = false,
): { text: string; signIn: boolean; key: string; own: boolean } | undefined {
	// The free models were all there was: nothing is left for this conversation to be on.
	const removed =
		!draftChoice && !shown.provider && providers.available.length === 0
			? providers.dropped?.find((row) => row.freeRemoved)?.id
			: undefined
	// The conversation itself is on the missing service: it stays there and says so.
	const own = removed !== undefined || modelGone(providers, shown)
	// The saved default speaks only for a conversation that goes by it.
	const followsDefault = !draftChoice || (draftChoice.auto === true && !started)
	const goneId = own
		? (removed ?? shown.provider)
		: followsDefault
			? providers.selected?.replaced?.id
			: undefined
	if (!goneId) return undefined
	const { cause, fix } = whyGone(providers, goneId)
	const now = shown.label || shown.model
	return {
		text: own
			? modelUnavailableText(providers, goneId)
			: now
				? `Switched to ${now}. ${cause}.`
				: `${cause}.`,
		signIn: fix === 'sign-in',
		// What a dismissal is remembered under: the replaced service.
		key: `${goneId}|sign-in`,
		own,
	}
}

/**
 * Whether the home screen may ask what a model can do: only of a service its read lists as set up.
 * The selected one may not be, and the engine refuses a question about that.
 */
export function homeCanDescribe(providers: ProviderView, provider: string): boolean {
	return providers.available.some((row) => row.id === provider)
}

export function resolveComposerModelChoice({
	providers,
	draftChoice,
	palModel,
	sessionId,
	palConversation = false,
	external = false,
	started = true,
}: {
	providers: ProviderView
	draftChoice?: ModelChoice
	palModel?: PalView['model']
	sessionId: string
	/** The conversation belongs to a Pal, so the Pal's model applies to it at any time. */
	palConversation?: boolean
	/** An outside engine runs it: a model saved for another engine is not its choice. */
	external?: boolean
	/** It has messages, or a reply running. */
	started?: boolean
}): ModelChoice {
	// A Pal's conversation has one model, the Pal's own; a choice saved before that (Desktop 0.2.4
	// pinned a hand pick to the conversation) no longer applies.
	// A saved model stays the conversation's even while its service cannot be reached: nothing is
	// sent to another one in its place. Only one nobody chose gives way, before anything was said.
	if (
		draftChoice &&
		!palConversation &&
		!(choiceGone(providers, draftChoice) && (external || (draftChoice.auto && !started)))
	)
		return draftChoice
	const profile = sessionId && !palConversation ? undefined : palModel
	const provider = profile?.provider ?? providers.selected?.id ?? providers.available[0]?.id ?? ''
	return {
		provider,
		model:
			profile?.model ||
			providers.selected?.model ||
			providers.available.find((item) => item.id === provider)?.defaultModel ||
			'',
	}
}

/** True when `route` is the model the Pal itself uses, so sending on it is not a hand pick. */
export function followsPalModel(
	palModel: PalView['model'] | undefined,
	route: Pick<ModelChoice, 'provider' | 'model'>,
): boolean {
	return (
		Boolean(palModel?.model) &&
		palModel?.provider === route.provider &&
		palModel?.model === route.model
	)
}

/**
 * True when nothing was ever chosen for a conversation that has not started: no saved choice, no
 * Pal model and no model in the preferences. Such a conversation starts from the source's
 * recommended model, not a registry literal.
 */
export function isUnchosen({
	providers,
	draftChoice,
	palModel,
	started,
}: {
	providers: ProviderView
	draftChoice?: ModelChoice
	palModel?: PalView['model']
	started: boolean
}): boolean {
	return !draftChoice && !started && !palModel?.model && !providers.selected?.model
}

/**
 * The name to show for a model: the catalogue's own label for the chosen id, else the label saved
 * with the choice, else the id. Saved labels go stale when an engine renames a model.
 */
export function modelDisplayLabel(
	choice: Pick<ModelChoice, 'model' | 'label'>,
	rows: readonly Pick<Row, 'id' | 'label'>[] | undefined,
): string {
	const listed = rows?.find((row) => row.id === choice.model)?.label
	return listed?.trim() || choice.label?.trim() || choice.model
}

/**
 * What the model trigger reads. A name is never invented: the catalogue's label, else the label
 * saved with the choice, else the id once the catalogue is known (or failed) and does not list it.
 * While the catalogue or the choice is still resolving the trigger is `pending` and carries no
 * text, so a raw id or the "Select model" prompt is never flashed. `named` is true only for a
 * real name (catalogue or saved label), the only kind worth keeping across a re-read. The prompt is for a settled
 * picker that has nothing to show.
 */
export function triggerLabel({
	model,
	label,
	rows,
	fallbackRows,
	catalogue,
	pending,
}: {
	model: string
	label?: string
	rows: readonly Pick<Row, 'id' | 'label'>[] | undefined
	/** The same engine's list read for another conversation: it may name a model, never prove one absent. */
	fallbackRows?: readonly Pick<Row, 'id' | 'label'>[]
	catalogue: 'idle' | 'loading' | 'error' | 'ready'
	pending: boolean
}): { text: string; pending: boolean; named: boolean } {
	if (!model)
		return pending
			? { text: '', pending: true, named: false }
			: { text: 'Select model', pending: false, named: false }
	const listed = (rows ?? fallbackRows)?.find((row) => row.id === model)?.label?.trim()
	if (listed) return { text: listed, pending: false, named: true }
	const saved = label?.trim()
	if (saved) return { text: saved, pending: false, named: true }
	if (rows === undefined && (pending || catalogue === 'loading'))
		return { text: '', pending: true, named: false }
	return { text: model, pending: false, named: false }
}

/**
 * One settle or correction is sent per scope, provider and target. Keying only by provider and
 * target let the key from one conversation suppress the same settle in the next.
 */
export function settleKey(scope: string, provider: string, target: string): string {
	return JSON.stringify([scope, provider, target])
}

/**
 * The engine's own recommended model: the row its catalogue flags, else the row the provider
 * names as its default model.
 */
export function defaultModelRow(
	rows: readonly Row[] | undefined,
	providerDefault?: string,
): Row | undefined {
	return (
		rows?.find((row) => row.default === true) ??
		(providerDefault ? rows?.find((row) => row.id === providerDefault) : undefined)
	)
}

/** A date such as 20251101 is a snapshot of a version, never part of it. */
const DATE_RUN = /(?<!\d)(?:19|20)\d{6}(?!\d)/g
const VERSION_RUN = /\d+(?:[.-]\d+)*/

/** The family (name without its version) and numeric version of a row, or no version at all. */
function parseModel(row: Pick<Row, 'id' | 'label'>): {
	family: string
	version?: number[]
} {
	for (const text of [row.label, row.id]) {
		const clean = text.replace(DATE_RUN, ' ')
		const run = VERSION_RUN.exec(clean)
		if (!run) continue
		const family = (clean.slice(0, run.index) + clean.slice(run.index + run[0].length))
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, ' ')
			.trim()
		return { family, version: run[0].split(/[.-]/).map(Number) }
	}
	return { family: row.label.toLowerCase() }
}

function compareVersions(a: readonly number[], b: readonly number[]): number {
	for (let index = 0; index < Math.max(a.length, b.length); index++) {
		const delta = (a[index] ?? 0) - (b[index] ?? 0)
		if (delta !== 0) return delta
	}
	return 0
}

/** A list this short is shown whole; folding it would hide more than it saves. */
const COMPACT_LIST = 6

/**
 * Splits one provider's rows into the ones worth showing first and the older ones, each in
 * source order. The source's own statement (`current`) always counts. Otherwise a family's
 * newest version is current when its major version is not behind its maker's newest major, so
 * a single stale generation folds away while every family of the latest one stays. A short or
 * unversioned list is all current.
 */
export function splitModels<T extends Pick<Row, 'id' | 'label' | 'current'>>(
	rows: readonly T[],
): { current: T[]; older: T[] } {
	const parsed = rows.map((row) => ({ row, ...parseModel(row) }))
	const versions = parsed.flatMap((item) => (item.version ? [item.version] : []))
	if (rows.length <= COMPACT_LIST || versions.length === 0) return { current: [...rows], older: [] }
	// The newest generation is judged within one maker's models: a list that mixes makers (a
	// router, a free tier) must not fold one maker's latest because another is on a higher number.
	const vendorOf = (family: string) => family.split(' ')[0] ?? ''
	const maxMajor = new Map<string, number>()
	const newest = new Map<string, number[]>()
	for (const { family, version } of parsed) {
		if (!version) continue
		const vendor = vendorOf(family)
		maxMajor.set(vendor, Math.max(maxMajor.get(vendor) ?? 0, version[0] ?? 0))
		const known = newest.get(family)
		if (!known || compareVersions(version, known) > 0) newest.set(family, version)
	}
	const current: T[] = []
	const older: T[] = []
	for (const { row, family, version } of parsed) {
		const isCurrent =
			row.current === true ||
			!version ||
			((version[0] ?? 0) >= (maxMajor.get(vendorOf(family)) ?? 0) &&
				compareVersions(version, newest.get(family) ?? []) >= 0)
		;(isCurrent ? current : older).push(row)
	}
	return current.length ? { current, older } : { current: [...rows], older: [] }
}

/**
 * The model a source recommends: the row its catalogue flags as its own default when that row
 * is current, else nothing. A provider default the catalogue merely echoes can be stale, so it
 * is never shown as a recommendation.
 */
export function recommendedRow<T extends Row>(rows: readonly T[] | undefined): T | undefined {
	if (!rows?.length) return undefined
	const { current } = splitModels(rows)
	return current.find((row) => row.default === true)
}

/** Where a conversation with nothing chosen starts: the recommendation, else the first current row. */
export function startingRow<T extends Row>(rows: readonly T[] | undefined): T | undefined {
	if (!rows?.length) return undefined
	return recommendedRow(rows) ?? splitModels(rows).current[0]
}

/**
 * Brings a saved choice up to date. A choice saved under the retired `default` preset resolves
 * once to the row that preset pointed at and becomes an ordinary choice. Otherwise only a stale
 * label is corrected. Returns undefined when nothing changes.
 */
export function followCatalogue(
	choice: ModelChoice,
	rows: readonly Row[] | undefined,
	providerDefault?: string,
): ModelChoice | undefined {
	if (!rows?.length) return undefined
	if (choice.preset === 'default') {
		const target = defaultModelRow(rows, providerDefault)
		return {
			provider: choice.provider,
			model: target?.id ?? choice.model,
			...(target || choice.label !== undefined ? { label: target?.label ?? choice.label } : {}),
		}
	}
	const listed = rows.find((row) => row.id === choice.model)
	if (listed && choice.label !== undefined && listed.label !== choice.label)
		return { ...choice, label: listed.label }
	return undefined
}

export const effortOrder: readonly ReasoningEffort[] = [
	'none',
	'minimal',
	'low',
	'medium',
	'high',
	'xhigh',
	'max',
	'ultra',
]

export function effortLabel(effort: ReasoningEffort): string {
	return {
		none: 'None',
		minimal: 'Minimal',
		low: 'Low',
		medium: 'Medium',
		high: 'High',
		xhigh: 'Extra High',
		max: 'Max',
		ultra: 'Ultra',
	}[effort]
}

/** The level's short form, for a footer with no room for the full word; the full word stays in the accessible name. */
export function effortShortLabel(effort: ReasoningEffort): string {
	return {
		none: 'Off',
		minimal: 'Min',
		low: 'Lo',
		medium: 'Med',
		high: 'Hi',
		xhigh: 'XHi',
		max: 'Max',
		ultra: 'Ult',
	}[effort]
}

/** The levels a model offers, in canonical order and without duplicates. */
export function orderedEffortLevels(
	levels: readonly ReasoningEffort[] | undefined,
): ReasoningEffort[] {
	return effortOrder.filter((level) => levels?.includes(level))
}

/**
 * What the composer shows and sends for effort: the saved choice while the model offers it, else
 * the model's default. `explicit` tells the two apart so the default can be drawn muted.
 */
export function resolveEffort(
	settings: Pick<ComposerModelSettings, 'effortLevels' | 'effortDefault'> | null | undefined,
	saved: ReasoningEffort | undefined,
): { levels: ReasoningEffort[]; value?: ReasoningEffort; explicit: boolean } {
	const levels = orderedEffortLevels(settings?.effortLevels)
	if (saved && levels.includes(saved)) return { levels, value: saved, explicit: true }
	const fallback = settings?.effortDefault
	if (fallback && levels.includes(fallback)) return { levels, value: fallback, explicit: false }
	return { levels, explicit: false }
}

/**
 * A read that failed says nothing about the model's levels: only a notice came back. So does a
 * host that answered and says it does not know them.
 */
function settingsUnknown(settings: ComposerModelSettings): boolean {
	return (
		settings.effortLevels === undefined &&
		(settings.notice !== undefined || settings.effortUnknown === true)
	)
}

/** The levels could not be read, so the answer is not one to hold on to. */
export function effortUnread(settings: ComposerModelSettings | null | undefined): boolean {
	return settings?.effortUnknown === true && settings.notice !== undefined
}

/** Something could not be read yet, so the settings are asked for again, not held on to. */
export function settingsUnread(settings: ComposerModelSettings | null | undefined): boolean {
	return effortUnread(settings) || settings?.speedUnknown === true
}

/**
 * A saved effort survives a model change when the new model offers it. Once the new model's
 * settings are really known, an effort it does not offer is stale and is cleared. A failed or
 * pending read decides nothing, so a transient error never erases the saved choice.
 */
export function staleEffort(
	settings: ComposerModelSettings | null | undefined,
	saved: ReasoningEffort | undefined,
): boolean {
	if (!saved || !settings || settingsUnknown(settings)) return false
	return !settings.effortLevels?.includes(saved)
}

/**
 * The effort one turn may carry. A stale effort, or one the composer cannot confirm because the
 * read failed, is left off that turn without touching the saved choice.
 */
export function effortToSend(
	settings: ComposerModelSettings | null | undefined,
	saved: ReasoningEffort | undefined,
): ReasoningEffort | undefined {
	if (!saved || !settings) return saved
	if (settingsUnknown(settings)) return undefined
	return staleEffort(settings, saved) ? undefined : saved
}

export type ModelSection = 'free' | 'key' | 'other'

export const SECTION_HEADINGS: Record<ModelSection, string> = {
	free: 'Free',
	key: 'API key',
	other: 'Other models',
}

/**
 * Which heading each row of one provider's full list sits under, or `undefined` when the list
 * holds fewer than both groups and so shows no headings. A row after the first grouped one that
 * carries no group (no published price) sits under `other`; a row before every grouped one sits
 * under none. Rows are keyed by id, so a search that drops rows leaves the rest where they were.
 */
export function modelSections(rows: readonly Row[]): Map<string, ModelSection> | undefined {
	if (!rows.some((row) => row.group === 'free') || !rows.some((row) => row.group === 'key'))
		return undefined
	const sections = new Map<string, ModelSection>()
	let grouped = false
	for (const row of rows) {
		if (row.group) {
			grouped = true
			sections.set(row.id, row.group)
		} else if (grouped) sections.set(row.id, 'other')
	}
	return sections
}

/**
 * The model a new Pal starts with: one a connected provider actually lists. The composer's current
 * choice comes first, then the configured default. When neither is listed, the first candidate
 * provider's own recommended (else first) model stands in, so the default is never a model no
 * provider offers. Nothing is chosen when no candidate's list can be read.
 */
export async function pickOfferedPalModel({
	candidates,
	providers,
	loadModels,
}: {
	candidates: readonly { provider: string; model?: string | undefined }[]
	providers: ProviderView
	loadModels: (provider: string) => Promise<ModelCatalogueView>
}): Promise<{ provider: string; model: string; label?: string } | undefined> {
	const usable = candidates.filter((item) =>
		providers.available.some((entry) => entry.id === item.provider),
	)
	const lists = new Map<string, readonly Row[] | undefined>()
	const rowsOf = async (provider: string) => {
		if (!lists.has(provider)) {
			try {
				lists.set(provider, (await loadModels(provider)).models)
			} catch {
				lists.set(provider, undefined)
			}
		}
		return lists.get(provider)
	}
	for (const item of usable) {
		const row = item.model
			? (await rowsOf(item.provider))?.find((r) => r.id === item.model)
			: undefined
		if (row) return { provider: item.provider, model: row.id, label: row.label }
	}
	for (const item of usable) {
		const rows = await rowsOf(item.provider)
		const fallback =
			defaultModelRow(
				rows,
				providers.available.find((entry) => entry.id === item.provider)?.defaultModel,
			) ?? rows?.[0]
		if (fallback) return { provider: item.provider, model: fallback.id, label: fallback.label }
	}
	return undefined
}

/**
 * Why the model chip has nothing to name, in words a person can act on. The chip never reads
 * "Not available" without this beside it.
 */
export function chipUnavailableReason({
	engineName,
	providerLabel,
	connected,
	catalogue,
}: {
	engineName: string
	/** The provider the conversation points at, when it has one. */
	providerLabel?: string
	/** Whether that provider is among the connected ones. */
	connected: boolean
	catalogue: 'idle' | 'loading' | 'error' | 'ready'
}): string {
	if (providerLabel && !connected)
		return `${providerLabel} isn’t connected. Connect it in Settings.`
	if (catalogue === 'error')
		return `${providerLabel ?? engineName} didn’t send its models. Open this to choose another model or engine.`
	if (catalogue === 'ready') return 'This engine offers no models right now.'
	return `${engineName} isn’t answering yet. Open this to choose another engine.`
}
