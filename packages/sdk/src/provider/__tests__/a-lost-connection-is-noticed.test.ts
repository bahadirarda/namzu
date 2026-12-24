import type { NetworkInterfaceInfo } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ChatCompletionParams, StreamChunk } from '../../types/provider/index.js'
import type { LLMProvider } from '../../types/provider/interface.js'
import type { ProviderRequestError } from '../errors.js'
import { withStreamIdleTimeout } from '../idle-timeout.js'

/**
 * A connection that dies without being closed says nothing. After a sleep or a
 * lost network a request that stays quiet for ten seconds is ended as stalled,
 * not after the whole idle limit. The interfaces here are made up and the clock
 * is the fake one.
 */

const machine = vi.hoisted(() => ({
	interfaces: {} as Record<string, NetworkInterfaceInfo[]>,
}))

vi.mock('node:os', async (importOriginal) => ({
	...(await importOriginal<typeof import('node:os')>()),
	networkInterfaces: () => machine.interfaces,
}))

const address = (value: string) =>
	({ address: value, family: 'IPv4', internal: false }) as NetworkInterfaceInfo

beforeEach(() => {
	machine.interfaces = { en0: [address('10.0.0.2')] }
	vi.useFakeTimers()
})
afterEach(() => {
	vi.useRealTimers()
})

/** A request that was sent and never answers. */
const quiet: LLMProvider = {
	id: 'quiet',
	name: 'Quiet',
	async *chatStream(): AsyncIterable<StreamChunk> {
		await new Promise(() => {})
	},
}

function send(options: { watchLink?: boolean } = { watchLink: true }) {
	const caller = new AbortController()
	const settled = vi.fn()
	const request = (async () => {
		const bounded = withStreamIdleTimeout(quiet, { idleTimeoutMs: 300_000, ...options })
		for await (const _chunk of bounded.chatStream({
			signal: caller.signal,
		} as ChatCompletionParams)) {
			// nothing arrives
		}
	})().catch((error: unknown) => {
		settled(error)
	})
	return {
		settled,
		async stop() {
			caller.abort()
			await request
		},
	}
}

const stalled = (cause: string) =>
	expect.objectContaining<Partial<ProviderRequestError>>({
		kind: 'network',
		providerCode: 'stream_stalled',
		detail: expect.stringContaining(`no data since ${cause}`),
	})

describe('a quiet request whose connection looks gone', () => {
	it('is ended ten seconds after its way out disappeared', async () => {
		const request = send()
		machine.interfaces = {}
		// Seen at the first look, two seconds in; ten quiet seconds from there.
		await vi.advanceTimersByTimeAsync(11_999)
		expect(request.settled).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(request.settled).toHaveBeenCalledWith(stalled('the network changed'))
	})

	it('is ended soon after the computer slept', async () => {
		const request = send()
		vi.setSystemTime(Date.now() + 3_600_000)
		await vi.advanceTimersByTimeAsync(12_000)
		expect(request.settled).toHaveBeenCalledWith(stalled('the computer slept'))
	})

	it('is left alone when an interface only appears beside the others', async () => {
		const request = send()
		machine.interfaces = { ...machine.interfaces, utun0: [address('100.64.0.1')] }
		await vi.advanceTimersByTimeAsync(60_000)
		expect(request.settled).not.toHaveBeenCalled()
		await request.stop()
	})

	it('is not watched unless the caller asks', async () => {
		const request = send({})
		machine.interfaces = {}
		await vi.advanceTimersByTimeAsync(60_000)
		expect(request.settled).not.toHaveBeenCalled()
		await request.stop()
	})
})
