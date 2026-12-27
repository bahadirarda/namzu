import { statfs } from 'node:fs/promises'
import { availableParallelism, arch as osArch, platform as osPlatform, totalmem } from 'node:os'
import { dirname } from 'node:path'
import type { MachineProfile } from '@namzu/decision'
import { resolveNamzuHome } from '../state/home.js'
import { type FoundServer, type RunProgram, defaultRunProgram } from './local-setup.js'

/**
 * What this computer is, for the decision model setup: the graphics card and its memory, the
 * installed memory, free disk space where Namzu keeps its data, processor threads. Every probe has
 * its own time limit and degrades to "unknown" (a missing field), so one stuck program never holds
 * the check. Everything that touches the machine takes a seam, so a test runs it with fakes.
 */

/** Time limit per probe, in ms. nvidia-smi is slow to wake on a laptop or under WSL. */
export const PROBE_LIMITS_MS = {
	nvidia: 6000,
	otherGpu: 4000,
	disk: 3000,
} as const

export type GpuFact =
	| { readonly kind: 'nvidia'; readonly name?: string; readonly vramGb: number }
	| { readonly kind: 'apple'; readonly unifiedGb: number }
	| { readonly kind: 'other'; readonly name?: string }
	/** A card listed by the system, but no tool to read its memory (the driver tools are missing). */
	| { readonly kind: 'nvidia-no-tools' }
	| { readonly kind: 'none' }
	| { readonly kind: 'unknown' }

/** The facts of the check. A missing number was not found. */
export interface MachineFacts {
	readonly gpu: GpuFact
	readonly ramGb?: number
	readonly freeDiskGb?: number
	readonly cpuThreads?: number
}

export interface MachineDeps {
	readonly run?: RunProgram
	readonly platform?: NodeJS.Platform
	readonly arch?: string
	/** Installed memory in bytes. */
	readonly totalMemory?: () => number
	/** Free bytes on the volume holding this folder. Rejects when it cannot be read. */
	readonly freeBytes?: (folder: string) => Promise<number>
	readonly threads?: () => number
	/** The folder Namzu keeps its data in. */
	readonly dataDir?: string
	/**
	 * Whether the other-card probe may run on Windows, where it starts PowerShell (slow, and seen by
	 * security software). Absent means yes; a read the person did not ask for passes false.
	 */
	readonly windowsGpuProbe?: boolean
	/** Running under WSL, where the installed memory is the virtual machine's, not the computer's. */
	readonly wsl?: boolean
	/** Replaces the per-probe time limits (a test makes them tiny). */
	readonly limitsMs?: Partial<Record<keyof typeof PROBE_LIMITS_MS, number>>
}

const NVIDIA_SMI_CANDIDATES = ['nvidia-smi', '/usr/lib/wsl/lib/nvidia-smi'] as const
const GB = 1024 ** 3

/** Resolves with the probe's answer, or undefined when it throws or does not answer in time. */
export async function withLimit<T>(
	limitMs: number,
	probe: () => Promise<T | undefined>,
): Promise<T | undefined> {
	let timer: ReturnType<typeof setTimeout> | undefined
	const limit = new Promise<undefined>((resolve) => {
		timer = setTimeout(() => resolve(undefined), limitMs)
	})
	try {
		return await Promise.race([probe().catch(() => undefined), limit])
	} finally {
		if (timer) clearTimeout(timer)
	}
}

/** The NVIDIA card with the most memory: its name and memory in GB, or undefined when there is none. */
export async function detectNvidia(
	run: RunProgram = defaultRunProgram,
	limitMs: number = PROBE_LIMITS_MS.nvidia,
): Promise<{ name?: string; vramGb: number } | undefined> {
	for (const command of NVIDIA_SMI_CANDIDATES) {
		// The runner has a shorter limit of its own: pass this probe's, so the limit is the one meant.
		const out = await run(
			command,
			['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
			{ timeoutMs: limitMs },
		)
		if (out === undefined) continue
		let best: { name?: string; mib: number } | undefined
		for (const line of out.split(/\r?\n/)) {
			const parts = line.split(',').map((part) => part.trim())
			const mib = Number.parseFloat(parts.at(-1) ?? '')
			if (!Number.isFinite(mib) || mib <= 0) continue
			const name = parts.length > 1 ? parts.slice(0, -1).join(', ') : undefined
			if (!best || mib > best.mib) best = { ...(name ? { name } : {}), mib }
		}
		if (!best) continue
		// A card sold as 8 GB reports 8188 or 8192 MiB: round to the GB it is sold as.
		return { ...(best.name ? { name: best.name } : {}), vramGb: Math.round(best.mib / 1024) }
	}
	return undefined
}

/**
 * The cards the system lists: `other` is true for any make but NVIDIA, `nvidia` for an NVIDIA card
 * (which `nvidia-smi` could not read when it is the only one found). Undefined when it cannot be told.
 */
async function detectOtherGpu(
	run: RunProgram,
	platform: NodeJS.Platform,
	limitMs: number,
): Promise<{ other: boolean; nvidia: boolean; name?: string } | undefined> {
	let names: string[] | undefined
	if (platform === 'linux') {
		const out = await run('lspci', [], { timeoutMs: limitMs })
		if (out === undefined) return undefined
		names = out
			.split(/\r?\n/)
			.filter((line) => /VGA compatible controller|3D controller|Display controller/i.test(line))
			.map((line) => line.replace(/^.*?controller\s*:\s*/i, '').trim())
	} else if (platform === 'win32') {
		const out = await run(
			'powershell.exe',
			['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_VideoController).Name'],
			{ timeoutMs: limitMs },
		)
		if (out === undefined) return undefined
		names = out.split(/\r?\n/).map((line) => line.trim())
	} else return undefined
	const listed = names.filter((name) => name.length > 0)
	const others = listed.filter((name) => !/nvidia/i.test(name))
	const first = others[0]
	return {
		other: others.length > 0,
		nvidia: listed.length > others.length,
		...(first ? { name: first.slice(0, 80) } : {}),
	}
}

export async function defaultFreeBytes(folder: string): Promise<number> {
	// The data folder may not exist yet: ask the nearest folder above it that does.
	let at = folder
	for (let i = 0; i < 12; i += 1) {
		try {
			const stats = await statfs(at)
			return Number(stats.bavail) * Number(stats.bsize)
		} catch {
			const up = dirname(at)
			if (up === at) break
			at = up
		}
	}
	throw new Error('no folder to measure')
}

const roundGb = (bytes: number): number => Math.round((bytes / GB) * 10) / 10

/** Run every probe, each with its own limit; whatever did not answer is left out. */
export async function detectMachine(deps: MachineDeps = {}): Promise<MachineFacts> {
	const run = deps.run ?? defaultRunProgram
	const platform = deps.platform ?? osPlatform()
	const arch = deps.arch ?? osArch()
	const limits = { ...PROBE_LIMITS_MS, ...deps.limitsMs }
	const ramBytes = (() => {
		try {
			const bytes = (deps.totalMemory ?? totalmem)()
			return Number.isFinite(bytes) && bytes > 0 ? bytes : undefined
		} catch {
			return undefined
		}
	})()
	const threads = (() => {
		try {
			const n = (deps.threads ?? availableParallelism)()
			return Number.isInteger(n) && n > 0 ? n : undefined
		} catch {
			return undefined
		}
	})()
	const appleSilicon = platform === 'darwin' && arch === 'arm64'
	const wsl =
		deps.wsl ??
		(platform === 'linux' && Boolean(process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP))
	const skipOtherGpu = appleSilicon || (platform === 'win32' && deps.windowsGpuProbe === false)

	const [nvidia, other, freeBytes] = await Promise.all([
		appleSilicon ? undefined : withLimit(limits.nvidia, () => detectNvidia(run, limits.nvidia)),
		skipOtherGpu
			? undefined
			: withLimit(limits.otherGpu, () => detectOtherGpu(run, platform, limits.otherGpu)),
		deps.dataDir === undefined
			? undefined
			: withLimit(limits.disk, () => (deps.freeBytes ?? defaultFreeBytes)(deps.dataDir as string)),
	])

	let gpu: GpuFact
	if (appleSilicon && ramBytes !== undefined)
		gpu = { kind: 'apple', unifiedGb: Math.round(ramBytes / GB) }
	else if (nvidia)
		gpu = { kind: 'nvidia', ...(nvidia.name ? { name: nvidia.name } : {}), vramGb: nvidia.vramGb }
	else if (other?.nvidia) gpu = { kind: 'nvidia-no-tools' }
	else if (other?.other) gpu = { kind: 'other', ...(other.name ? { name: other.name } : {}) }
	else if (other && !other.other) gpu = { kind: 'none' }
	else gpu = { kind: 'unknown' }

	// Under WSL the installed memory is the virtual machine's share, not the computer's: with a card
	// that can run a model, the card decides, and the memory is left unknown rather than refusing it.
	const vmMemory = wsl && gpu.kind === 'nvidia' && gpu.vramGb >= 8
	return {
		gpu,
		// The system keeps some of the memory for itself and reports the rest: a computer sold with 16 GB can
		// report 15.4. Round up to the GB it is sold as, or it is told that it has too little.
		...(ramBytes !== undefined && !vmMemory ? { ramGb: Math.ceil(ramBytes / GB) } : {}),
		...(freeBytes !== undefined && Number.isFinite(freeBytes) && freeBytes >= 0
			? { freeDiskGb: roundGb(freeBytes) }
			: {}),
		...(threads !== undefined ? { cpuThreads: threads } : {}),
	}
}

/** Free disk now, in GB, or undefined when it cannot be read in time. Cheap, so it is read afresh. */
export async function readFreeDiskGb(
	deps: Pick<MachineDeps, 'freeBytes' | 'dataDir' | 'limitsMs'>,
): Promise<number | undefined> {
	if (deps.dataDir === undefined) return undefined
	const limit = { ...PROBE_LIMITS_MS, ...deps.limitsMs }.disk
	const bytes = await withLimit(limit, () =>
		(deps.freeBytes ?? defaultFreeBytes)(deps.dataDir as string),
	)
	return bytes !== undefined && Number.isFinite(bytes) && bytes >= 0 ? roundGb(bytes) : undefined
}

/** The facts and the servers found, as the profile the recommendation reads. */
export function machineProfile(
	servers: readonly FoundServer[],
	facts: MachineFacts | undefined,
): MachineProfile {
	return {
		...(facts?.gpu.kind === 'nvidia' ? { gpuGb: facts.gpu.vramGb } : {}),
		...(facts?.gpu.kind === 'apple' ? { appleSiliconGb: facts.gpu.unifiedGb } : {}),
		...(facts?.gpu.kind === 'other' ? { otherGpu: true } : {}),
		...(facts?.ramGb !== undefined ? { ramGb: facts.ramGb } : {}),
		...(facts?.freeDiskGb !== undefined ? { freeDiskGb: facts.freeDiskGb } : {}),
		...(facts?.cpuThreads !== undefined ? { cpuThreads: facts.cpuThreads } : {}),
		runtimes: servers.map((server) => server.runtime),
	}
}

/** One plain line for the card: what was found, leaving out what is unknown. */
export function describeMachine(facts: MachineFacts): string {
	const parts: string[] = []
	const g = facts.gpu
	if (g.kind === 'nvidia') parts.push(`${g.name ?? 'NVIDIA graphics card'}, ${g.vramGb} GB`)
	else if (g.kind === 'apple') parts.push(`Apple silicon, ${g.unifiedGb} GB shared memory`)
	else if (g.kind === 'other') parts.push(`${g.name ?? 'Graphics card'} (not used by local models)`)
	else if (g.kind === 'nvidia-no-tools')
		parts.push('NVIDIA card found, but its driver tools are missing')
	else if (g.kind === 'none') parts.push('no separate graphics card')
	if (facts.ramGb !== undefined && g.kind !== 'apple') parts.push(`${facts.ramGb} GB memory`)
	if (facts.freeDiskGb !== undefined) parts.push(`${Math.floor(facts.freeDiskGb)} GB free disk`)
	if (facts.cpuThreads !== undefined) parts.push(`${facts.cpuThreads} processor threads`)
	return parts.join(' · ')
}

/** The folder Namzu keeps its data in, where a model download would take its space. */
export function machineDataDir(opts: { home?: string; env?: NodeJS.ProcessEnv } = {}): string {
	return resolveNamzuHome({
		...(opts.home ? { home: opts.home } : {}),
		env: opts.env ?? process.env,
	})
}
