import type { CompactionConfig } from '../config/runtime.js'
import { PromptContributionRegistry } from '../prompt/contributions.js'
import type { PromptContribution } from '../prompt/contributions.js'
import type { BackgroundJobRegistry } from '../runtime/jobs/registry.js'
import type { Toolset } from '../toolsets/types.js'
import type { AuthorizationGateConfig } from '../types/authorization/index.js'
import type { InputGuardrailSpec, OutputGuardrailSpec } from '../types/guardrail/index.js'
import type { ResumeHandler } from '../types/hitl/index.js'
import type { ProjectId, SessionId, TenantId, TopicId } from '../types/ids/index.js'
import type { Message } from '../types/message/index.js'
import type { ReasoningEffort, ThinkingConfig } from '../types/provider/index.js'

export interface CapabilityModelSettings {
	readonly temperature?: number
	readonly thinking?: ThinkingConfig
	readonly effort?: ReasoningEffort
}

/**
 * What a capability can set on the turn itself rather than on the model's
 * view of it. At most one capability may supply each field (a second is
 * refused, since two registries or two gates cannot both be the turn's), and a
 * `runAgent` option of the same name wins over it.
 */
export interface CapabilityRuntime {
	/** Backs `job`, `wait_for_job` and `bash run_in_background`. */
	readonly backgroundJobs?: BackgroundJobRegistry
	/** Whose jobs they are; a session id keeps them alive across turns. */
	readonly backgroundJobOwner?: string
	/** Context compaction for the turn. */
	readonly compactionConfig?: CompactionConfig
	/** Operator policy for tool calls. */
	readonly authorizationGate?: AuthorizationGateConfig
	/** Who answers a call that goes to review. */
	readonly resumeHandler?: ResumeHandler
	/** Folders besides the working directory the file tools may reach. */
	readonly additionalDirectories?: readonly string[]
}

/** Host-authored behavior assembled for one agent invocation. */
export interface Capability {
	/** Stable across invocations; duplicate ids are refused. */
	readonly id: string
	readonly instructions?: string
	readonly toolsets?: readonly Toolset[]
	readonly promptContributions?: readonly PromptContribution[]
	readonly inputGuardrails?: readonly InputGuardrailSpec[]
	readonly outputGuardrails?: readonly OutputGuardrailSpec[]
	/** Later capabilities override earlier ones; explicit run options win. */
	readonly modelSettings?: CapabilityModelSettings
	/** Turn-level wiring: jobs, compaction, the permission gate. */
	readonly runtime?: CapabilityRuntime
}

export interface CapabilityRunContext {
	readonly workingDirectory: string
	readonly model: string
	readonly prompt: string | readonly Message[]
	readonly sessionId: SessionId
	readonly topicId: TopicId
	readonly projectId: ProjectId
	readonly tenantId: TenantId
	readonly signal?: AbortSignal
}

/** A factory receives a fresh context on every invocation, including repeated session turns. */
export interface DynamicCapability {
	readonly id: string
	readonly forRun: (context: CapabilityRunContext) => Capability | null | Promise<Capability | null>
}

export type AgentCapability = Capability | DynamicCapability

function assertCapabilityId(id: string): void {
	if (typeof id !== 'string' || id.trim() !== id || id.length === 0) {
		throw new Error('Capability id must be a nonempty, trimmed string.')
	}
}

/** Snapshot a reusable host declaration. Toolsets retain their own source ownership. */
export function defineCapability(value: Capability): Capability {
	assertCapabilityId(value.id)
	return Object.freeze({
		...value,
		...(value.toolsets ? { toolsets: Object.freeze([...value.toolsets]) } : {}),
		...(value.promptContributions
			? { promptContributions: Object.freeze([...value.promptContributions]) }
			: {}),
		...(value.inputGuardrails
			? { inputGuardrails: Object.freeze([...value.inputGuardrails]) }
			: {}),
		...(value.outputGuardrails
			? { outputGuardrails: Object.freeze([...value.outputGuardrails]) }
			: {}),
		...(value.modelSettings ? { modelSettings: Object.freeze({ ...value.modelSettings }) } : {}),
		...(value.runtime ? { runtime: Object.freeze({ ...value.runtime }) } : {}),
	})
}

/** Make the factory's stable identity explicit before it sees a run. */
export function dynamicCapability(
	id: string,
	forRun: DynamicCapability['forRun'],
): DynamicCapability {
	assertCapabilityId(id)
	return Object.freeze({ id, forRun })
}

export interface ResolvedCapabilities {
	readonly toolsets: readonly Toolset[]
	readonly promptContributions: PromptContributionRegistry
	readonly modelSettings: CapabilityModelSettings
	readonly inputGuardrails: readonly InputGuardrailSpec[]
	readonly outputGuardrails: readonly OutputGuardrailSpec[]
	readonly runtime: CapabilityRuntime
}

async function resolveForRun(
	entry: DynamicCapability,
	context: CapabilityRunContext,
): Promise<Capability | null> {
	if (!context.signal) return await entry.forRun(context)
	const signal = context.signal
	return await new Promise<Capability | null>((resolve, reject) => {
		const onAbort = () => {
			signal.removeEventListener('abort', onAbort)
			reject(signal.reason)
		}
		signal.addEventListener('abort', onAbort, { once: true })
		if (signal.aborted) {
			onAbort()
			return
		}
		Promise.resolve()
			.then(() => entry.forRun(context))
			.then(resolve, reject)
			.finally(() => signal.removeEventListener('abort', onAbort))
	})
}

/** Resolve each factory exactly once, in declaration order, before the first model call. */
export async function resolveCapabilities(
	capabilities: readonly AgentCapability[],
	context: CapabilityRunContext,
): Promise<ResolvedCapabilities> {
	const seen = new Set<string>()
	const toolsets: Toolset[] = []
	const promptContributions = new PromptContributionRegistry()
	const inputGuardrails: InputGuardrailSpec[] = []
	const outputGuardrails: OutputGuardrailSpec[] = []
	let modelSettings: CapabilityModelSettings = {}
	const runtime: { -readonly [K in keyof CapabilityRuntime]: CapabilityRuntime[K] } = {}

	for (const entry of capabilities) {
		context.signal?.throwIfAborted()
		assertCapabilityId(entry.id)
		if (seen.has(entry.id)) throw new Error(`Capability "${entry.id}" is declared twice.`)
		seen.add(entry.id)

		const resolved = 'forRun' in entry ? await resolveForRun(entry, context) : entry
		context.signal?.throwIfAborted()
		if (resolved === null) continue
		if (!resolved) throw new Error(`Capability "${entry.id}" returned no declaration.`)
		if (resolved.id !== entry.id) {
			throw new Error(
				`Capability "${entry.id}" returned id "${resolved.id}"; a run factory must keep its declared id.`,
			)
		}
		const capability = defineCapability(resolved)
		toolsets.push(...(capability.toolsets ?? []))
		if (capability.instructions?.trim()) {
			const instructions = capability.instructions
			promptContributions.register({
				id: `capability:${capability.id}:instructions`,
				placement: 'dynamic',
				render: () => instructions,
			})
		}
		for (const contribution of capability.promptContributions ?? []) {
			promptContributions.register(contribution)
		}
		inputGuardrails.push(...(capability.inputGuardrails ?? []))
		outputGuardrails.push(...(capability.outputGuardrails ?? []))
		modelSettings = { ...modelSettings, ...capability.modelSettings }
		for (const key of Object.keys(capability.runtime ?? {}) as (keyof CapabilityRuntime)[]) {
			const value = capability.runtime?.[key]
			if (value === undefined) continue
			if (runtime[key] !== undefined) {
				throw new Error(
					`Capability "${capability.id}" sets runtime.${key}, which an earlier capability already set.`,
				)
			}
			;(runtime as Record<string, unknown>)[key] = value
		}
	}
	return {
		toolsets,
		promptContributions,
		modelSettings,
		inputGuardrails,
		outputGuardrails,
		runtime,
	}
}
