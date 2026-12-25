// Loaded statically: `localComputerProvider` imports the driver lazily, and its
// first load pulls in the whole SDK graph, which takes seconds under Vitest's
// transform. Left to the dynamic import it was billed to the test's timeout.
import '@namzu/ollama'
import { expect, it, vi } from 'vitest'
import { LOCAL_OLLAMA, localComputerProvider } from '../local-models.js'

it('checks local vision and tools before any model input, excluding cloud models and aliases', async () => {
	const request = vi.fn(async () => Response.json({ capabilities: ['tools', 'vision'] }))
	for (const invalid of ['remote:cloud', 'name:1b-cloud', 'outside\nname']) {
		await expect(localComputerProvider(invalid, request)).rejects.toThrow('installed')
	}
	expect(request).not.toHaveBeenCalled()
	for (const info of [
		{ capabilities: ['vision'] },
		{ capabilities: ['tools'] },
		{ capabilities: ['tools', 'vision'], remote_host: 'https://other.invalid' },
		{ capabilities: ['tools', 'vision'], remote_model: 'remote' },
	]) {
		request.mockResolvedValueOnce(Response.json(info))
		await expect(localComputerProvider('local', request)).rejects.toThrow('installed')
	}
	request.mockRejectedValueOnce(new Error('offline'))
	await expect(localComputerProvider('local', request)).rejects.toThrow('installed')
	expect(request).toHaveBeenCalledTimes(5)
	expect(request).toHaveBeenCalledWith(
		`${LOCAL_OLLAMA}/api/show`,
		expect.objectContaining({
			method: 'POST',
			redirect: 'error',
			body: JSON.stringify({ model: 'local' }),
		}),
	)
})

it('reuses verified vision metadata for the first image and checks again for a new task', async () => {
	const model = 'qwen3-vl:4b'
	const png = 'iVBORw0KGgo='
	const request = vi.fn(async (input: Parameters<typeof fetch>[0], _init?: RequestInit) => {
		if (input === `${LOCAL_OLLAMA}/api/show`)
			return Response.json({ capabilities: ['tools', 'vision'] })
		if (input !== `${LOCAL_OLLAMA}/api/chat`) throw new Error('Unexpected endpoint')
		return new Response(
			`${JSON.stringify({
				model,
				message: { role: 'assistant', content: 'ok' },
				done: true,
				done_reason: 'stop',
			})}\n`,
		)
	})
	for (let task = 0; task < 2; task++) {
		const provider = await localComputerProvider(model, request)
		for await (const _ of provider.chatStream({
			model,
			messages: [
				{
					role: 'user',
					content: 'Read this',
					attachments: [{ data: png, mediaType: 'image/png' }],
				},
			],
		})) {
			// Drain the fake response.
		}
	}
	expect(request.mock.calls.map(([url]) => url)).toEqual([
		`${LOCAL_OLLAMA}/api/show`,
		`${LOCAL_OLLAMA}/api/chat`,
		`${LOCAL_OLLAMA}/api/show`,
		`${LOCAL_OLLAMA}/api/chat`,
	])
	expect(JSON.parse(String(request.mock.calls[1]?.[1]?.body)).messages[0]).toMatchObject({
		images: [png],
	})
})
