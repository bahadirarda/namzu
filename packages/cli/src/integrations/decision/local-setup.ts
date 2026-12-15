import { execFile } from 'node:child_process'
import type { LocalRuntime, MachineProfile } from '@namzu/decision'

/**
 * Finding a decision model on this computer: which servers answer on 127.0.0.1, which models
 * they hold, how much video memory there is, and (after a yes) pulling a model through Ollama.
 * Everything that touches the machine takes a seam, so a test runs it against fake servers.
 */

export interface LocalServerSpec {
	readonly runtime: LocalRuntime
	readonly label: string
	readonly port: number
}

/** The servers looked for, in the order they are shown. */
export const LOCAL_SERVERS: readonly LocalServerSpec[] = [
	{ runtime: 'ollama', label: 'Ollama', port: 11434 },
	{ runtime: 'lmstudio', label: 'LM Studio', port: 1234 },
	{ runtime: 'llamacpp', label: 'llama.cpp', port: 8080 },
	{ runtime: 'vllm', label: 'vLLM', port: 8000 },
]

export const LOCAL_PROBE_TIMEOUT_MS = 600

export interface InstalledModel {
	readonly name: string
	/** Bytes on disk, when the server says. */
	readonly sizeBytes?: number
}

export interface FoundServer {
	readonly runtime: LocalRuntime
	readonly label: string
	/** `http://127.0.0.1:<port>`, what is saved as the address. */
	readonly url: string
	readonly models: readonly InstalledModel[]
}

export interface ProbeDeps {
	readonly fetch?: typeof fetch
	readonly timeoutMs?: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null
}

async function getJson(url: string, deps: ProbeDeps): Promise<unknown | undefined> {
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? LOCAL_PROBE_TIMEOUT_MS)
	try {
		const res = await (deps.fetch ?? globalThis.fetch)(url, {
			signal: controller.signal,
			redirect: 'error',
		})
		if (!res.ok) return undefined
		return await res.json()
	} catch {
		return undefined
	} finally {
		clearTimeout(timer)
	}
}

function dataList(body: unknown, key: 'data' | 'models'): unknown[] {
	return isRecord(body) && Array.isArray(body[key]) ? (body[key] as unknown[]) : []
}

/** The longest model name a local server may give; a longer one is not a model name. */
export const MAX_MODEL_NAME = 200

/**
 * A name from a server on a local port reaches the screen and the terminal, so one that carries a
 * control character (an escape sequence, a line break) or is very long is dropped, not cleaned.
 */
export function isSafeModelName(name: unknown): name is string {
	if (typeof name !== 'string' || name.length === 0 || name.length > MAX_MODEL_NAME) return false
	for (let i = 0; i < name.length; i += 1) {
		const code = name.charCodeAt(i)
		if (code < 32 || (code >= 127 && code <= 159)) return false
	}
	return true
}

function ollamaModels(body: unknown): InstalledModel[] {
	return dataList(body, 'models').flatMap((item) => {
		if (!isRecord(item)) return []
		const name = typeof item.name === 'string' ? item.name : item.model
		if (!isSafeModelName(name)) return []
		return [{ name, ...(typeof item.size === 'number' ? { sizeBytes: item.size } : {}) }]
	})
}

function openAiModels(body: unknown, skipType?: (type: string) => boolean): InstalledModel[] {
	return dataList(body, 'data').flatMap((item) => {
		if (!isRecord(item) || !isSafeModelName(item.id)) return []
		if (skipType && typeof item.type === 'string' && skipType(item.type)) return []
		return [{ name: item.id }]
	})
}

async function probeOne(spec: LocalServerSpec, deps: ProbeDeps): Promise<FoundServer | undefined> {
	const url = `http://127.0.0.1:${spec.port}`
	const found = (models: InstalledModel[]): FoundServer => ({
		runtime: spec.runtime,
		label: spec.label,
		url,
		models,
	})
	if (spec.runtime === 'ollama') {
		const body = await getJson(`${url}/api/tags`, deps)
		return body === undefined ? undefined : found(ollamaModels(body))
	}
	if (spec.runtime === 'lmstudio') {
		// LM Studio lists its own downloads (with a type) at /api/v0/models; its OpenAI list is the fallback.
		const own = await getJson(`${url}/api/v0/models`, deps)
		if (own !== undefined) return found(openAiModels(own, (type) => /embed/i.test(type)))
	}
	const body = await getJson(`${url}/v1/models`, deps)
	return body === undefined ? undefined : found(openAiModels(body))
}

/** Look for the four servers at once, with a short timeout each; the ones that answered, in order. */
export async function discoverLocalServers(deps: ProbeDeps = {}): Promise<FoundServer[]> {
	const results = await Promise.all(LOCAL_SERVERS.map((spec) => probeOne(spec, deps)))
	return results.filter((server): server is FoundServer => server !== undefined)
}

// --- this machine -----------------------------------------------------------------

/** Runs a program and returns its output, or undefined when it is not there or fails. */
export type RunProgram = (command: string, args: readonly string[]) => Promise<string | undefined>

export const defaultRunProgram: RunProgram = (command, args) =>
	new Promise((resolve) => {
		try {
			execFile(command, [...args], { timeout: 3000, windowsHide: true }, (error, stdout) => {
				resolve(error ? undefined : stdout)
			})
		} catch {
			resolve(undefined)
		}
	})

const NVIDIA_SMI_CANDIDATES = ['nvidia-smi', '/usr/lib/wsl/lib/nvidia-smi'] as const

/** The video memory of the largest NVIDIA card, in GB, or undefined when there is none. */
export async function detectGpuGb(
	run: RunProgram = defaultRunProgram,
): Promise<number | undefined> {
	for (const command of NVIDIA_SMI_CANDIDATES) {
		const out = await run(command, ['--query-gpu=memory.total', '--format=csv,noheader,nounits'])
		if (out === undefined) continue
		const mib = out
			.split(/\r?\n/)
			.map((line) => Number.parseFloat(line.trim()))
			.filter((n) => Number.isFinite(n) && n > 0)
		if (mib.length === 0) continue
		// A card sold as 8 GB reports 8188 or 8192 MiB: round to the GB it is sold as.
		return Math.round(Math.max(...mib) / 1024)
	}
	return undefined
}

export function machineProfile(
	servers: readonly FoundServer[],
	gpuGb: number | undefined,
): MachineProfile {
	return {
		...(gpuGb !== undefined ? { gpuGb } : {}),
		runtimes: servers.map((server) => server.runtime),
	}
}

// --- the pull (Ollama only, and only after a yes) -----------------------------------

export interface PullProgress {
	readonly status: string
	readonly totalBytes?: number
	readonly completedBytes?: number
	/** 0 to 100 when the server reports sizes. */
	readonly percent?: number
}

export type PullResult = { readonly ok: true } | { readonly ok: false; readonly reason: string }

export interface PullDeps {
	readonly fetch?: typeof fetch
	readonly signal?: AbortSignal
	readonly onProgress?: (progress: PullProgress) => void
}

/** Ollama's `POST /api/pull`, streamed. Call it only after the person said yes. */
export async function pullOllamaModel(
	url: string,
	tag: string,
	deps: PullDeps = {},
): Promise<PullResult> {
	let res: Response
	try {
		res = await (deps.fetch ?? globalThis.fetch)(`${url}/api/pull`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ model: tag, name: tag, stream: true }),
			redirect: 'error',
			...(deps.signal ? { signal: deps.signal } : {}),
		})
	} catch (error) {
		return { ok: false, reason: `could not reach Ollama (${errorText(error)})` }
	}
	if (!res.ok || !res.body) {
		return { ok: false, reason: `Ollama answered ${res.status}` }
	}
	const reader = res.body.getReader()
	const decoder = new TextDecoder()
	let buffer = ''
	let finished = false
	const handle = (line: string): PullResult | undefined => {
		if (!line.trim()) return undefined
		let parsed: unknown
		try {
			parsed = JSON.parse(line)
		} catch {
			return undefined
		}
		if (!isRecord(parsed)) return undefined
		if (typeof parsed.error === 'string') return { ok: false, reason: oneLine(parsed.error) }
		const status = typeof parsed.status === 'string' ? parsed.status : ''
		if (status === 'success') finished = true
		const total = typeof parsed.total === 'number' ? parsed.total : undefined
		const completed = typeof parsed.completed === 'number' ? parsed.completed : undefined
		deps.onProgress?.({
			status,
			...(total !== undefined ? { totalBytes: total } : {}),
			...(completed !== undefined ? { completedBytes: completed } : {}),
			...(total !== undefined && total > 0 && completed !== undefined
				? { percent: Math.min(100, Math.floor((completed / total) * 100)) }
				: {}),
		})
		return undefined
	}
	try {
		for (;;) {
			const { done, value } = await reader.read()
			if (done) break
			buffer += decoder.decode(value, { stream: true })
			const lines = buffer.split('\n')
			buffer = lines.pop() ?? ''
			for (const line of lines) {
				const failed = handle(line)
				if (failed) return failed
			}
		}
		const failed = handle(buffer)
		if (failed) return failed
	} catch (error) {
		return { ok: false, reason: `the download stopped (${errorText(error)})` }
	}
	return finished ? { ok: true } : { ok: false, reason: 'the download ended before it finished' }
}

function errorText(error: unknown): string {
	return oneLine(error instanceof Error ? error.message : String(error)).slice(0, 160)
}

function oneLine(text: string): string {
	return text.replace(/\s+/g, ' ').trim().slice(0, 240)
}

/** `1.2 GB`, `850 MB`: a size for a line of text. */
export function formatBytes(bytes: number): string {
	if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
	return `${Math.max(1, Math.round(bytes / 1e6))} MB`
}

/**
 * Turns the stream of pull progress into a few lines for the screen: one when the big download
 * starts (with the size the server reports), then one at each quarter. Small files fetched
 * alongside the weights are not reported.
 */
export function createPullReporter(tag: string): (progress: PullProgress) => string | undefined {
	let biggest = 0
	let announced = false
	let quarter = 0
	return (progress) => {
		const total = progress.totalBytes
		if (total === undefined || progress.completedBytes === undefined) return undefined
		if (total < 50e6 || total < biggest) return undefined
		biggest = total
		if (!announced) {
			announced = true
			return `Downloading ${tag} (${formatBytes(total)})…`
		}
		const reached = Math.floor(((progress.percent ?? 0) / 100) * 4)
		if (reached > quarter && reached < 4) {
			quarter = reached
			return `Downloading ${tag}: ${reached * 25}%`
		}
		return undefined
	}
}

/** What the app shows while a model downloads: how far, out of how much. */
export interface PullProgressEvent {
	readonly percent: number
	readonly completedBytes: number
	readonly totalBytes: number
}

/**
 * Turns the stream of pull progress into one event per whole percent of the big download (the
 * weights); the small files fetched beside them are not reported.
 */
export function createPullProgressTracker(): (
	progress: PullProgress,
) => PullProgressEvent | undefined {
	let biggest = 0
	let last = -1
	return (progress) => {
		const total = progress.totalBytes
		const completed = progress.completedBytes
		if (total === undefined || completed === undefined) return undefined
		if (total < 50e6 || total < biggest) return undefined
		if (total > biggest) {
			biggest = total
			last = -1
		}
		const percent = Math.min(100, Math.floor((completed / total) * 100))
		if (percent === last) return undefined
		last = percent
		return { percent, completedBytes: completed, totalBytes: total }
	}
}
