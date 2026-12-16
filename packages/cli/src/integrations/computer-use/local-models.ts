import type { LLMProvider } from '@namzu/sdk'
import type { FoundServer } from '../decision/local-setup.js'

export const LOCAL_OLLAMA = 'http://127.0.0.1:11434'

// Only these public tags may be pulled. An installed model can have any local name.
export const COMPUTER_DOWNLOADS = [
	{
		id: 'computer-qwen3-vl-2b',
		label: 'Qwen3-VL 2B',
		ollamaTag: 'qwen3-vl:2b',
		sizeNote: '1.9 GB',
	},
	{
		id: 'computer-qwen3-vl-4b',
		label: 'Qwen3-VL 4B',
		ollamaTag: 'qwen3-vl:4b',
		sizeNote: '3.3 GB',
	},
	{
		id: 'computer-qwen3-vl-8b',
		label: 'Qwen3-VL 8B',
		ollamaTag: 'qwen3-vl:8b',
		sizeNote: '6.2 GB',
	},
] as const

/** Verify the installed model itself, including aliases of cloud models. No generation or pull. */
export async function supportsComputerUse(
	model: string,
	signal: AbortSignal,
	request = globalThis.fetch,
): Promise<boolean> {
	if (!/^[\w][\w./:-]{0,199}$/u.test(model) || /(?:^|[-:])cloud$/iu.test(model)) return false
	try {
		const response = await request(`${LOCAL_OLLAMA}/api/show`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ model }),
			signal,
			redirect: 'error',
		})
		if (!response.ok) return false
		const info = (await response.json()) as Record<string, unknown>
		return (
			!info.remote_host &&
			!info.remote_model &&
			Array.isArray(info.capabilities) &&
			info.capabilities.includes('tools') &&
			info.capabilities.includes('vision')
		)
	} catch {
		return false
	}
}

export async function computerModels(servers: readonly FoundServer[], check = supportsComputerUse) {
	const server = servers.find((s) => s.runtime === 'ollama' && s.url === LOCAL_OLLAMA)
	const installed = new Map((server?.models ?? []).slice(0, 200).map((row) => [row.name, row]))
	// Keep Settings responsive with a shared deadline, even on a server with many models.
	const signal = AbortSignal.timeout(3000)
	const pending = installed.keys()
	const ready = new Set<string>()
	const worker = async () => {
		for (const model of pending) {
			if (signal.aborted) return
			if (await check(model, signal)) ready.add(model)
		}
	}
	await Promise.all(Array.from({ length: Math.min(4, installed.size) }, worker))
	const choices = COMPUTER_DOWNLOADS.flatMap(({ id, label, ollamaTag, sizeNote }) => {
		const item = installed.get(ollamaTag)
		if (item && !ready.has(ollamaTag)) return []
		ready.delete(ollamaTag)
		return [
			{
				id,
				label,
				provider: 'ollama' as const,
				model: ollamaTag,
				sizeNote,
				installed: Boolean(item),
				...(item ? { sizeBytes: item.sizeBytes } : server ? { downloadOn: server.url } : {}),
			},
		]
	})
	return [
		...choices,
		...[...installed.values()]
			.filter(({ name }) => ready.has(name))
			.map(({ name, sizeBytes }) => ({
				id: `computer-installed:${name}`,
				label: name,
				provider: 'ollama' as const,
				model: name,
				installed: true,
				sizeBytes,
			})),
	]
}

/** A dedicated screen operator never inherits OLLAMA_HOST or redirects a screenshot. */
export async function localComputerProvider(
	model: string,
	request = globalThis.fetch,
): Promise<LLMProvider> {
	if (!(await supportsComputerUse(model, AbortSignal.timeout(5000), request)))
		throw new Error('Choose an installed local Ollama model with vision and tool support.')
	const { OllamaProvider } = await import('@namzu/ollama')
	const showBody = JSON.stringify({ model })
	let verifiedVision = true
	return new OllamaProvider({
		model,
		enableTools: true,
		host: LOCAL_OLLAMA,
		fetch: (input, init) => {
			// The driver asks for the same vision metadata on the first image. Reuse
			// this task's verification without extending it to another model or task.
			if (
				verifiedVision &&
				input === `${LOCAL_OLLAMA}/api/show` &&
				init?.method === 'POST' &&
				init.body === showBody
			) {
				init.signal?.throwIfAborted()
				verifiedVision = false
				return Promise.resolve(Response.json({ capabilities: ['tools', 'vision'] }))
			}
			return request(input, { ...init, redirect: 'error' })
		},
	})
}
