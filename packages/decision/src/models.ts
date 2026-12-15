/**
 * The decision models Namzu offers to run on this computer, in one place.
 *
 * The CLI uses this list to say which model to download or use on this machine; the Desktop app
 * reads the same list. Each entry was measured (accuracy against saved questions, p50 and p95
 * latency on a warm model, share of invalid answers) before it was listed; a model that was not
 * measured, or that was measured near chance on Namzu's questions, is not here.
 *
 * Pure data and pure functions: nothing here touches the network or the machine.
 */

/** A question Namzu asks a decision model, by the point that asks it. */
export type DecisionPointName = 'notify' | 'memory' | 'skill' | 'routing' | 'pick'

/** The servers a decision model can be run on from this computer. */
export type LocalRuntime = 'ollama' | 'lmstudio' | 'llamacpp' | 'vllm'

export interface CuratedDecisionModel {
	/** A stable key for settings and tests. */
	readonly id: string
	readonly label: string
	/** One plain line: what it is good at. */
	readonly summary: string
	/** The name Ollama knows it by (`ollama pull <tag>`), when Ollama can serve it. */
	readonly ollamaTag?: string
	/** The GGUF repository for llama.cpp and LM Studio, when there is one. */
	readonly gguf?: string
	/** A rough size, said as "about": what is downloaded. The server's own report is shown during a pull. */
	readonly sizeNote: string
	/** The licence word shown before a download. */
	readonly licence: string
	/** The points it answers well on this computer. */
	readonly serves: readonly DecisionPointName[]
	/** The most options a `pick` question may have for it to stay inside the click budget; 0 means no pick. */
	readonly pickOptionsUpTo: number
	/** The video memory it wants, in GB; 0 when it runs well without a GPU. */
	readonly minGpuGb: number
	/** The same model through an API, when a host lists it. */
	readonly hosted?: { readonly host: 'openrouter'; readonly model: string }
	/** A line to show when it is not obvious, for example a requirement. */
	readonly caveat?: string
}

const YESNO_POINTS: readonly DecisionPointName[] = ['notify', 'memory', 'skill', 'routing']

/** Smallest first. Laya is not here: measured near chance on these questions. */
export const CURATED_DECISION_MODELS: readonly CuratedDecisionModel[] = [
	{
		id: 'kev-0.8b',
		label: 'Kev 0.8B',
		summary: 'Smallest and quickest. Only the click choice gets faster.',
		ollamaTag: 'kev:0.8b-q8_0',
		sizeNote: 'about 0.8 GB',
		licence: 'Apache-2.0',
		serves: ['pick'],
		pickOptionsUpTo: 2,
		minGpuGb: 0,
	},
	{
		id: 'kev-4b',
		label: 'Kev 4B',
		summary: 'Fast, good for every point.',
		ollamaTag: 'kev:4b-q4_K_M',
		gguf: 'ggml-org/Kev-4B-GGUF',
		sizeNote: 'about 2.7 GB',
		licence: 'Apache-2.0',
		serves: [...YESNO_POINTS, 'pick'],
		pickOptionsUpTo: 8,
		minGpuGb: 8,
		hosted: { host: 'openrouter', model: 'jaredpalmer/kev-4b' },
	},
	{
		id: 'pplx-decider-flash',
		label: 'Perplexity Decider Flash',
		summary: 'More accurate, a bit slower.',
		ollamaTag: 'pplx-decider-flash',
		sizeNote: 'about 5.6 GB',
		licence: 'Apache-2.0',
		serves: YESNO_POINTS,
		pickOptionsUpTo: 0,
		minGpuGb: 8,
		hosted: { host: 'openrouter', model: 'perplexity/pplx-decider-flash-v1.3:free' },
		caveat: 'On Linux, Ollama needs its MLX add-on to load it.',
	},
	{
		id: 'clef-flash',
		label: 'Clef Flash',
		summary: 'Larger and steady, for a big graphics card. Served by llama.cpp.',
		gguf: 'ggml-org/Clef-Flash-GGUF',
		sizeNote: 'about 10 GB',
		licence: 'Apache-2.0',
		serves: YESNO_POINTS,
		pickOptionsUpTo: 8,
		minGpuGb: 16,
		hosted: { host: 'openrouter', model: 'cloudflare/clef-flash' },
		caveat: 'Through Ollama it uses most of a 24 GB card and is slow to answer; use llama.cpp.',
	},
]

export function findCuratedDecisionModel(id: string): CuratedDecisionModel | undefined {
	return CURATED_DECISION_MODELS.find((model) => model.id === id)
}

/** A model name with the registry's default tag removed, lower-cased, for matching an installed model. */
export function normalizeModelName(name: string): string {
	return name
		.trim()
		.toLowerCase()
		.replace(/:latest$/, '')
}

/** The curated entry an installed model name stands for, if any. */
export function curatedForInstalledName(name: string): CuratedDecisionModel | undefined {
	const wanted = normalizeModelName(name)
	return CURATED_DECISION_MODELS.find(
		(model) =>
			(model.ollamaTag !== undefined && normalizeModelName(model.ollamaTag) === wanted) ||
			(model.gguf !== undefined && normalizeModelName(model.gguf) === wanted) ||
			(model.id === 'clef-flash' && wanted.includes('clef-flash')),
	)
}

/** What was found about this computer. A missing field means it was not found (unknown). */
export interface MachineProfile {
	/** Video memory of the largest NVIDIA graphics card, in GB. */
	readonly gpuGb?: number
	/** Unified memory of an Apple silicon Mac, in GB (its graphics share it). */
	readonly appleSiliconGb?: number
	/** True when a graphics card was found that is neither NVIDIA nor Apple (AMD, Intel, other). */
	readonly otherGpu?: boolean
	/** Installed memory, in GB. */
	readonly ramGb?: number
	/** Free disk space on the folder Namzu keeps its data in, in GB. */
	readonly freeDiskGb?: number
	/** Processor threads. */
	readonly cpuThreads?: number
	/** The servers that answered on this computer. */
	readonly runtimes: readonly LocalRuntime[]
}

export interface LocalRecommendation {
	/** Ids of the curated models to show first, best first. Empty when none fits this computer. */
	readonly ids: readonly string[]
	/** True when no model here covers the yes/no points: say so, and offer the API. */
	readonly apiAdvised: boolean
	/** True when nothing should be downloaded here: not enough memory or disk. The API is the way. */
	readonly noLocal?: boolean
	/** A plain sentence about this machine, to show above the list. */
	readonly headline: string
}

/** Memory (GB) a local model needs next to everything else running. */
export const MIN_RAM_GB = 8
/** Memory (GB) for the small CPU-only model: a computer without a usable graphics card. */
export const MIN_RAM_CPU_GB = 16
/** Free disk (GB) for the 4B models, which download 2.7 to 5.7 GB. */
export const MIN_DISK_GB = 6
/** Free disk (GB) for the 0.8B model (under 1 GB), with room to spare. */
export const MIN_DISK_SMALL_GB = 3
/** Apple silicon memory (GB) from which Kev 4B is expected to run well. */
export const MIN_APPLE_GB = 16

/**
 * Which curated models suit this machine.
 *
 * - An NVIDIA card with 8 GB or more: Kev 4B first, then Perplexity Decider Flash. With 16 GB or
 *   more and llama.cpp found, Clef Flash joins.
 * - Apple silicon with 16 GB or more: Kev 4B (expected to run well, not measured on a Mac yet).
 * - No usable card (none, another make, under 8 GB, an Apple Mac with less memory): only the click
 *   choice gets faster on this computer, with Kev 0.8B, and the yes/no points work best through an
 *   API.
 * - Not enough memory or free disk for any of those: nothing to download; the API is the way.
 *
 * A fact that is unknown never blocks a model: only a measured shortage does.
 */
export function recommendLocalModels(machine: MachineProfile): LocalRecommendation {
	const gpu = machine.gpuGb ?? 0
	const apple = machine.appleSiliconGb ?? 0
	const bigCard = gpu >= 8
	const bigMac = apple >= MIN_APPLE_GB
	const ram = machine.ramGb
	const disk = machine.freeDiskGb
	if (ram !== undefined && ram < MIN_RAM_GB) {
		return noLocal(
			`This computer has ${formatGb(ram)} GB of memory, too little to run a model here.`,
		)
	}
	if (bigCard || bigMac) {
		if (disk !== undefined && disk < MIN_DISK_GB) {
			return noLocal(
				`There is ${formatGb(disk)} GB of free disk space, and a model needs about ${MIN_DISK_GB} GB.`,
			)
		}
		if (bigMac && !bigCard) {
			return {
				ids: ['kev-4b'],
				apiAdvised: false,
				headline: `An Apple silicon Mac with ${formatGb(apple)} GB of memory was found. Kev 4B is expected to run well here; it has not been measured on a Mac yet.`,
			}
		}
		const ids = ['kev-4b', 'pplx-decider-flash']
		if (gpu >= 16 && machine.runtimes.includes('llamacpp')) ids.push('clef-flash')
		return {
			ids,
			apiAdvised: false,
			headline: `An NVIDIA graphics card with ${formatGb(gpu)} GB was found.`,
		}
	}
	if (ram !== undefined && ram < MIN_RAM_CPU_GB) {
		return noLocal(
			`There is no graphics card Namzu can use, and ${formatGb(ram)} GB of memory is too little for a model on the processor.`,
		)
	}
	if (disk !== undefined && disk < MIN_DISK_SMALL_GB) {
		return noLocal(`There is ${formatGb(disk)} GB of free disk space, too little for a model.`)
	}
	return {
		ids: ['kev-0.8b'],
		apiAdvised: true,
		headline:
			'No NVIDIA graphics card with 8 GB or more was found. On this computer only the click choice gets faster; the yes/no points work best through an API.',
	}
}

function noLocal(reason: string): LocalRecommendation {
	return {
		ids: [],
		apiAdvised: true,
		noLocal: true,
		headline: `${reason} The yes/no points and the click choice both work through an API.`,
	}
}

function formatGb(gb: number): string {
	return Number.isInteger(gb) ? String(gb) : gb.toFixed(1)
}

/** The command that gets a model on a server that Namzu cannot download for the person, or undefined. */
export function modelGetCommand(
	model: CuratedDecisionModel,
	runtime: 'lmstudio' | 'llamacpp',
): string | undefined {
	if (!model.gguf) return undefined
	return runtime === 'lmstudio'
		? `lms get ${model.gguf}`
		: `llama-server -hf ${model.gguf} -c 8192 --parallel 1 -ngl 99`
}
