import { afterEach, describe, expect, it, vi } from 'vitest'

import {
	type MachineDeps,
	PROBE_LIMITS_MS,
	describeMachine,
	detectMachine,
	detectNvidia,
	machineProfile,
	withLimit,
} from '../machine-profile.js'

type Run = NonNullable<MachineDeps['run']>

const programs =
	(answers: Record<string, string | undefined>): Run =>
	async (command) =>
		answers[command]

const GB = 1024 ** 3

afterEach(() => {
	vi.useRealTimers()
})

describe('the graphics card', () => {
	it('reads the largest card, its name, and rounds to the size it is sold as', async () => {
		const run = programs({ 'nvidia-smi': 'NVIDIA GeForce RTX 3090, 24576\nNVIDIA T400, 4096\n' })
		expect(await detectNvidia(run)).toEqual({ name: 'NVIDIA GeForce RTX 3090', vramGb: 24 })
		expect(await detectNvidia(programs({ 'nvidia-smi': 'Card, 8188\n' }))).toEqual({
			name: 'Card',
			vramGb: 8,
		})
	})

	it('finds the WSL copy of nvidia-smi when the plain name is missing', async () => {
		const run = programs({ '/usr/lib/wsl/lib/nvidia-smi': 'RTX 4070, 12282\n' })
		expect(await detectNvidia(run)).toEqual({ name: 'RTX 4070', vramGb: 12 })
	})

	it('reports no card for no program, no output or N/A', async () => {
		expect(await detectNvidia(programs({}))).toBeUndefined()
		expect(await detectNvidia(programs({ 'nvidia-smi': '\n' }))).toBeUndefined()
		expect(await detectNvidia(programs({ 'nvidia-smi': 'N/A, N/A\n' }))).toBeUndefined()
	})
})

describe('the whole check', () => {
	const base: MachineDeps = {
		platform: 'linux',
		arch: 'x64',
		totalMemory: () => 31.6 * GB,
		threads: () => 24,
		dataDir: '/data',
		freeBytes: async () => 120.44 * GB,
	}

	it('an NVIDIA computer: card, memory, free disk and threads', async () => {
		const facts = await detectMachine({
			...base,
			run: programs({ 'nvidia-smi': 'RTX 3090, 24576\n', lspci: '' }),
		})
		expect(facts).toEqual({
			gpu: { kind: 'nvidia', name: 'RTX 3090', vramGb: 24 },
			ramGb: 32,
			freeDiskGb: 120.4,
			cpuThreads: 24,
		})
		expect(describeMachine(facts)).toBe(
			'RTX 3090, 24 GB · 32 GB memory · 120 GB free disk · 24 processor threads',
		)
	})

	it('Apple silicon: the unified memory counts as the card, nothing is run', async () => {
		const run = vi.fn<Run>(async () => undefined)
		const facts = await detectMachine({
			...base,
			platform: 'darwin',
			arch: 'arm64',
			totalMemory: () => 16 * GB,
			run,
		})
		expect(facts.gpu).toEqual({ kind: 'apple', unifiedGb: 16 })
		expect(run).not.toHaveBeenCalled()
		expect(machineProfile([], facts).appleSiliconGb).toBe(16)
	})

	it('another make of card is "other", and a list with no card at all is "none"', async () => {
		const amd = await detectMachine({
			...base,
			run: programs({
				lspci:
					'00:02.0 VGA compatible controller: Advanced Micro Devices, Inc. [AMD/ATI] Navi 23\n',
			}),
		})
		expect(amd.gpu.kind).toBe('other')
		expect(machineProfile([], amd).otherGpu).toBe(true)
		const none = await detectMachine({
			...base,
			run: programs({ lspci: '00:00.0 Host bridge: Intel Corporation\n' }),
		})
		expect(none.gpu).toEqual({ kind: 'none' })
	})

	it('a probe that fails is unknown: the field is missing, nothing throws', async () => {
		const facts = await detectMachine({
			platform: 'linux',
			arch: 'x64',
			run: programs({}),
			totalMemory: () => {
				throw new Error('no')
			},
			threads: () => 0,
			dataDir: '/data',
			freeBytes: async () => {
				throw new Error('no disk')
			},
		})
		expect(facts).toEqual({ gpu: { kind: 'unknown' } })
		expect(machineProfile([], facts)).toEqual({ runtimes: [] })
		expect(describeMachine(facts)).toBe('')
	})

	it('each probe has its own time limit: a stuck program leaves only its own fact unknown', async () => {
		vi.useFakeTimers()
		const never: Run = () => new Promise(() => {})
		const pending = detectMachine({ ...base, run: never })
		await vi.advanceTimersByTimeAsync(PROBE_LIMITS_MS.nvidia + 1)
		const facts = await pending
		expect(facts.gpu).toEqual({ kind: 'unknown' })
		// The probes that did answer are kept.
		expect(facts.ramGb).toBe(32)
		expect(facts.freeDiskGb).toBe(120.4)
	})

	it('a disk read that hangs is cut at its own limit', async () => {
		vi.useFakeTimers()
		const pending = detectMachine({
			...base,
			run: programs({ 'nvidia-smi': 'RTX, 8192\n' }),
			freeBytes: () => new Promise(() => {}),
		})
		await vi.advanceTimersByTimeAsync(PROBE_LIMITS_MS.disk + 1)
		const facts = await pending
		expect(facts.freeDiskGb).toBeUndefined()
		expect(facts.gpu.kind).toBe('nvidia')
	})

	it('withLimit gives the answer when the probe is quick, and undefined when it throws', async () => {
		expect(await withLimit(50, async () => 7)).toBe(7)
		expect(
			await withLimit(50, async () => {
				throw new Error('x')
			}),
		).toBeUndefined()
	})
})

describe('the profile', () => {
	it('names the runtimes that answered and carries every number found', () => {
		expect(
			machineProfile(
				[{ runtime: 'ollama', label: 'Ollama', url: 'http://127.0.0.1:11434', models: [] }],
				{ gpu: { kind: 'nvidia', vramGb: 8 }, ramGb: 16, freeDiskGb: 50, cpuThreads: 8 },
			),
		).toEqual({ gpuGb: 8, ramGb: 16, freeDiskGb: 50, cpuThreads: 8, runtimes: ['ollama'] })
		expect(machineProfile([], undefined)).toEqual({ runtimes: [] })
	})
})
