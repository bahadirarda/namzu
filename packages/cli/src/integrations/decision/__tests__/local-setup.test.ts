import { describe, expect, it } from 'vitest'

import {
	createPullReporter,
	detectGpuGb,
	discoverLocalServers,
	machineProfile,
	pullOllamaModel,
} from '../local-setup.js'

function json(body: unknown): Response {
	return new Response(JSON.stringify(body), { status: 200 })
}

/** A fake machine: the URLs it answers, and a refusal for the rest. */
function machine(routes: Record<string, unknown>): typeof fetch {
	return (async (input: string | URL | Request) => {
		const url = String(input)
		if (url in routes) return json(routes[url])
		throw new TypeError('connect ECONNREFUSED')
	}) as unknown as typeof fetch
}

describe('discovering servers on this computer', () => {
	it('finds nothing when nothing answers', async () => {
		expect(await discoverLocalServers({ fetch: machine({}) })).toEqual([])
	})

	it('lists the models each server holds, in the order Ollama, LM Studio, llama.cpp, vLLM', async () => {
		const found = await discoverLocalServers({
			fetch: machine({
				'http://127.0.0.1:8000/v1/models': { data: [{ id: 'served' }] },
				'http://127.0.0.1:8080/v1/models': { data: [{ id: 'kev-4b' }] },
				'http://127.0.0.1:1234/api/v0/models': {
					data: [
						{ id: 'chat-model', type: 'llm' },
						{ id: 'nomic-embed', type: 'embeddings' },
					],
				},
				'http://127.0.0.1:11434/api/tags': {
					models: [
						{ name: 'kev:4b-q4_K_M', size: 2_700_000_000 },
						{ name: 'llama3.2:3b', size: 2_000_000_000 },
					],
				},
			}),
		})
		expect(found.map((s) => [s.runtime, s.url, s.models.map((m) => m.name)])).toEqual([
			['ollama', 'http://127.0.0.1:11434', ['kev:4b-q4_K_M', 'llama3.2:3b']],
			['lmstudio', 'http://127.0.0.1:1234', ['chat-model']],
			['llamacpp', 'http://127.0.0.1:8080', ['kev-4b']],
			['vllm', 'http://127.0.0.1:8000', ['served']],
		])
		expect(found[0]?.models[0]?.sizeBytes).toBe(2_700_000_000)
	})

	it('falls back to the OpenAI list when LM Studio has no list of its own', async () => {
		const found = await discoverLocalServers({
			fetch: machine({ 'http://127.0.0.1:1234/v1/models': { data: [{ id: 'm' }] } }),
		})
		expect(found).toHaveLength(1)
		expect(found[0]?.models).toEqual([{ name: 'm' }])
	})

	it('treats a server that answers with an error as absent', async () => {
		const fetch = (async () =>
			new Response('no', { status: 500 })) as unknown as typeof globalThis.fetch
		expect(await discoverLocalServers({ fetch })).toEqual([])
	})

	it('asks only 127.0.0.1', async () => {
		const asked: string[] = []
		const fetch = (async (input: string | URL | Request) => {
			asked.push(String(input))
			throw new Error('refused')
		}) as unknown as typeof globalThis.fetch
		await discoverLocalServers({ fetch })
		expect(asked.length).toBeGreaterThanOrEqual(4)
		for (const url of asked) expect(url.startsWith('http://127.0.0.1:')).toBe(true)
	})
})

describe('the machine', () => {
	const smi = (out: string | undefined, only = 'nvidia-smi') =>
		(async (command: string) => (command === only ? out : undefined)) as (
			c: string,
			a: readonly string[],
		) => Promise<string | undefined>

	it('reads the largest card, rounded to the size it is sold as', async () => {
		expect(await detectGpuGb(smi('24576\n'))).toBe(24)
		expect(await detectGpuGb(smi('8188\n'))).toBe(8)
		expect(await detectGpuGb(smi('8192\n24564\n'))).toBe(24)
	})

	it('finds the WSL copy of nvidia-smi when the plain name is missing', async () => {
		expect(await detectGpuGb(smi('12288\n', '/usr/lib/wsl/lib/nvidia-smi'))).toBe(12)
	})

	it('reports no card when there is no program or no output', async () => {
		expect(await detectGpuGb(smi(undefined))).toBeUndefined()
		expect(await detectGpuGb(smi('\n'))).toBeUndefined()
		expect(await detectGpuGb(smi('N/A\n'))).toBeUndefined()
	})

	it('names the runtimes that answered', () => {
		expect(
			machineProfile(
				[{ runtime: 'ollama', label: 'Ollama', url: 'http://127.0.0.1:11434', models: [] }],
				8,
			),
		).toEqual({ gpuGb: 8, runtimes: ['ollama'] })
		expect(machineProfile([], undefined)).toEqual({ runtimes: [] })
	})
})

function stream(lines: readonly string[]): Response {
	const encoder = new TextEncoder()
	// Cut mid-line to prove a line split across chunks is joined.
	const text = lines.join('\n')
	const mid = Math.floor(text.length / 2)
	return new Response(
		new ReadableStream({
			start(controller) {
				controller.enqueue(encoder.encode(text.slice(0, mid)))
				controller.enqueue(encoder.encode(`${text.slice(mid)}\n`))
				controller.close()
			},
		}),
		{ status: 200 },
	)
}

describe('pulling a model through Ollama', () => {
	it('streams the progress and succeeds on "success"', async () => {
		const bodies: unknown[] = []
		const fetch = (async (_url: string, init?: RequestInit) => {
			bodies.push(JSON.parse(String(init?.body)))
			return stream([
				JSON.stringify({ status: 'pulling manifest' }),
				JSON.stringify({ status: 'pulling abc', total: 2_700_000_000, completed: 270_000_000 }),
				JSON.stringify({ status: 'pulling abc', total: 2_700_000_000, completed: 2_700_000_000 }),
				JSON.stringify({ status: 'success' }),
			])
		}) as unknown as typeof globalThis.fetch
		const seen: number[] = []
		const result = await pullOllamaModel('http://127.0.0.1:11434', 'kev:4b-q4_K_M', {
			fetch,
			onProgress: (p) => {
				if (p.percent !== undefined) seen.push(p.percent)
			},
		})
		expect(result).toEqual({ ok: true })
		expect(seen).toEqual([10, 100])
		expect(bodies[0]).toMatchObject({ model: 'kev:4b-q4_K_M', stream: true })
	})

	it('reports the error Ollama streams', async () => {
		const fetch = (async () =>
			stream([
				JSON.stringify({ status: 'pulling manifest' }),
				JSON.stringify({ error: 'pull model manifest: file does not exist' }),
			])) as unknown as typeof globalThis.fetch
		expect(await pullOllamaModel('http://127.0.0.1:11434', 'nope', { fetch })).toEqual({
			ok: false,
			reason: 'pull model manifest: file does not exist',
		})
	})

	it('fails when the stream ends before "success", or the server is gone', async () => {
		const cut = (async () =>
			stream([
				JSON.stringify({ status: 'pulling manifest' }),
			])) as unknown as typeof globalThis.fetch
		expect(await pullOllamaModel('http://127.0.0.1:11434', 'x', { fetch: cut })).toMatchObject({
			ok: false,
		})
		const gone = (async () => {
			throw new TypeError('fetch failed')
		}) as unknown as typeof globalThis.fetch
		const result = await pullOllamaModel('http://127.0.0.1:11434', 'x', { fetch: gone })
		expect(result.ok).toBe(false)
	})

	it('says a few things while it runs: the size once, then each quarter, not the small files', () => {
		const report = createPullReporter('kev:4b-q4_K_M')
		const at = (completed: number, total = 2_700_000_000) =>
			report({
				status: 'pulling',
				totalBytes: total,
				completedBytes: completed,
				percent: Math.floor((completed / total) * 100),
			})
		expect(at(1000, 1_000_000)).toBeUndefined()
		expect(at(0)).toBe('Downloading kev:4b-q4_K_M (2.7 GB)…')
		expect(at(100_000_000)).toBeUndefined()
		expect(at(700_000_000)).toBe('Downloading kev:4b-q4_K_M: 25%')
		expect(at(800_000_000)).toBeUndefined()
		expect(at(1_400_000_000)).toBe('Downloading kev:4b-q4_K_M: 50%')
		expect(at(2_100_000_000)).toBe('Downloading kev:4b-q4_K_M: 75%')
		expect(at(2_700_000_000)).toBeUndefined()
	})
})

describe('names from a server on a local port', () => {
	it('drops a name with an escape sequence, a line break or more than 200 characters', async () => {
		const found = await discoverLocalServers({
			fetch: machine({
				'http://127.0.0.1:11434/api/tags': {
					models: [
						{ name: 'kev:4b-q4_K_M' },
						{ name: '\u001b[31mred\u001b[0m' },
						{ name: '\u001b]0;pwned\u0007x' },
						{ model: 'a'.repeat(201) },
						{ name: 'two\nlines' },
						{ name: 'a'.repeat(200) },
					],
				},
				'http://127.0.0.1:8080/v1/models': {
					data: [{ id: 'fine' }, { id: '\u001b[2Jclear' }, { id: 'tab\there' }],
				},
			}),
		})
		expect(found.map((server) => server.models.map((model) => model.name))).toEqual([
			['kev:4b-q4_K_M', 'a'.repeat(200)],
			['fine'],
		])
	})
})

describe('the pull progress for the screen', () => {
	it('reports one event per whole percent of the big file and ignores the small ones', async () => {
		const { createPullProgressTracker } = await import('../local-setup.js')
		const track = createPullProgressTracker()
		expect(track({ status: 'pulling manifest' })).toBeUndefined()
		expect(track({ status: 'p', totalBytes: 1e6, completedBytes: 1e6 })).toBeUndefined()
		expect(track({ status: 'p', totalBytes: 2e9, completedBytes: 0 })).toEqual({
			percent: 0,
			completedBytes: 0,
			totalBytes: 2e9,
		})
		expect(track({ status: 'p', totalBytes: 2e9, completedBytes: 1e6 })).toBeUndefined()
		expect(track({ status: 'p', totalBytes: 2e9, completedBytes: 1e9 })?.percent).toBe(50)
		expect(track({ status: 'p', totalBytes: 2e9, completedBytes: 1e9 })).toBeUndefined()
	})
})
