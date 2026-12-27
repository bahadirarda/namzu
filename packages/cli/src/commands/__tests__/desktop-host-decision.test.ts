import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SETUP_IDLE_GRACE_MS, SETUP_MAX_WATCH_MS } from '@namzu/decision'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { userConfigPath } from '../../config/user-config.js'
import {
	claimSetupPrompt,
	resetSetupPromptClaims,
} from '../../integrations/computer-use/setup-prompt.js'
import { readConnection } from '../../integrations/decision/connection.js'
import type { FoundServer } from '../../integrations/decision/local-setup.js'
import { setupPlaceOf } from '../../integrations/decision/setup-chat.js'
import {
	resetSharedSubscriptionRoutes,
	sharedSubscriptionRoute,
	subscriptionRouteKey,
} from '../../integrations/decision/subscription.js'
import { createDecisionMethods, decisionTestText } from '../desktop-host-decision.js'

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-decision-host-'))
	vi.stubEnv('NAMZU_HOME', home)
	vi.stubEnv('NAMZU_NETWORK', 'off')
})
afterEach(() => {
	vi.unstubAllEnvs()
	rmSync(home, { recursive: true, force: true })
})

const OLLAMA: FoundServer = {
	runtime: 'ollama',
	label: 'Ollama',
	url: 'http://127.0.0.1:11434',
	models: [{ name: 'kev:4b-q4_K_M' }, { name: 'llama3:8b' }],
}

function methods(over: Parameters<typeof createDecisionMethods>[0] = {}) {
	return createDecisionMethods({
		env: { ...process.env, NAMZU_HOME: home },
		discover: async () => [OLLAMA],
		computerReady: async () => false,
		machine: async () => ({ gpu: { kind: 'nvidia', vramGb: 12 } }),
		...over,
	})
}

it('starts off, lists the curated models for this machine and marks the recommended ones', async () => {
	const answer = (await methods()['namzu/decision/read']({})) as {
		place: string
		points: Record<string, string>
		local: {
			servers: unknown[]
			models: { id: string; recommended: boolean; installedName?: string; downloadOn?: string }[]
		}
	}
	expect(answer.place).toBe('off')
	expect(answer.points.notify).toBe('off')
	const kev = answer.local.models.find((model) => model.id === 'kev-4b')
	expect(kev?.recommended).toBe(true)
	expect(kev?.installedName).toBe('kev:4b-q4_K_M')
	expect(answer.local.models.find((model) => model.id === 'pplx-decider-flash')?.downloadOn).toBe(
		'http://127.0.0.1:11434',
	)
	expect(answer.local.models.find((model) => model.id === 'clef-flash')).toMatchObject({
		recommended: false,
	})
})

it('offers compatible screen models separately with downloads restricted to approved local tags', async () => {
	const id = 'computer-qwen3-vl-4b'
	const disabled = await methods({ discover: async () => [] })['namzu/decision/read']({})
	const offline = disabled.local.computerModels.find((item) => item.id === id)
	expect(offline).toMatchObject({ model: 'qwen3-vl:4b', installed: false })
	expect(offline).not.toHaveProperty('downloadOn')
	const pull = vi.fn(async () => ({ ok: true as const }))
	const host = methods({
		discover: async () => [
			{
				...OLLAMA,
				models: [
					{ name: 'owner/vision:tiny', sizeBytes: 42 },
					{ name: 'text' },
					{ name: 'qwen3-vl:2b' },
				],
			},
		],
		computerReady: async (name) => name !== 'text',
		pull,
	})
	const { local } = await host['namzu/decision/read']({})
	expect(local.computerModels).toContainEqual(
		expect.objectContaining({
			model: 'owner/vision:tiny',
			sizeBytes: 42,
			installed: true,
		}),
	)
	expect(local.computerModels).not.toContainEqual(expect.objectContaining({ model: 'text' }))
	expect(local.computerModels.find((item) => item.model === 'qwen3-vl:2b')).not.toHaveProperty(
		'downloadOn',
	)
	expect(local.computerModels.find((item) => item.id === id)).toMatchObject({
		downloadOn: OLLAMA.url,
	})
	const get = host['namzu/decision/get']
	const ask = { id, url: OLLAMA.url, confirmed: true }
	await expect(get({ ...ask, confirmed: false })).rejects.toThrow('yes')
	await expect(get({ ...ask, url: 'https://other.invalid' })).rejects.toThrow('this computer')
	await expect(get({ ...ask, id: 'computer-installed:owner/vision:tiny' })).rejects.toThrow(
		'cannot download',
	)
	expect(pull).not.toHaveBeenCalled()
	await expect(get(ask)).resolves.toMatchObject({
		ok: true,
		name: 'qwen3-vl:4b',
	})
	expect(pull).toHaveBeenCalledExactlyOnceWith(OLLAMA.url, 'qwen3-vl:4b', expect.anything())
	expect(existsSync(userConfigPath({ env: { NAMZU_HOME: home } }))).toBe(false)
})

it('connects a model on this computer, keeps a point the person changed, and turns it off', async () => {
	const host = methods()
	const local = (await host['namzu/decision/set']({
		place: 'local',
		url: 'http://127.0.0.1:11434',
		model: 'kev:4b-q4_K_M',
	})) as { place: string; connection: { label: string }; points: Record<string, string> }
	expect(local.place).toBe('local')
	expect(local.connection.label).toBe('On this computer: kev:4b-q4_K_M (Ollama)')
	expect(local.points.pick).toBe('on')
	const changed = (await host['namzu/decision/set']({ point: 'pick', mode: 'off' })) as {
		points: Record<string, string>
	}
	expect(changed.points.pick).toBe('off')
	const again = (await host['namzu/decision/set']({
		place: 'local',
		url: 'http://127.0.0.1:11434',
		model: 'llama3:8b',
	})) as { points: Record<string, string> }
	expect(again.points.pick).toBe('off')
	const off = (await host['namzu/decision/set']({ place: 'off' })) as { place: string }
	expect(off.place).toBe('off')
	expect(readFileSync(userConfigPath({ env: { NAMZU_HOME: home } }), 'utf8')).not.toContain(
		'decision',
	)
})

it('refuses an address that is not this computer for a local model', async () => {
	await expect(
		methods()['namzu/decision/set']({ place: 'local', url: 'https://example.com', model: 'm' }),
	).rejects.toThrow('Choose a server on this computer.')
})

it('saves an API key to the private store and never returns it', async () => {
	const host = methods()
	const answer = await host['namzu/decision/set']({
		place: 'api',
		kind: 'openrouter',
		model: 'vendor/model',
		key: 'fake-secret-value',
	})
	expect(JSON.stringify(answer)).not.toContain('fake-secret-value')
	expect((answer as { place: string; connection: { hasKey: boolean } }).place).toBe('api')
	expect((answer as { connection: { hasKey: boolean } }).connection.hasKey).toBe(true)
	expect(readFileSync(userConfigPath({ env: { NAMZU_HOME: home } }), 'utf8')).not.toContain(
		'fake-secret-value',
	)
	expect(existsSync(join(home, 'decision-connection.json'))).toBe(true)
})

it('reads an http connection at a local address as this computer, the way the terminal setup does', async () => {
	const host = methods()
	await host['namzu/decision/set']({
		place: 'api',
		kind: 'http',
		url: 'http://127.0.0.1:8080/v1',
		model: 'm',
	})
	const view = (await host['namzu/decision/read']({})) as { place: string }
	const saved = readConnection({ env: { NAMZU_HOME: home } })
	expect(view.place).toBe(setupPlaceOf(saved))
	expect(view.place).toBe('local')
})

it('refuses a switch for a point it does not know and an unknown field', async () => {
	const host = methods()
	await expect(host['namzu/decision/set']({ point: 'notify', mode: 'on' })).rejects.toThrow(
		'Connect a decision model first.',
	)
	await expect(host['namzu/decision/set']({ point: 'nope', mode: 'on' })).rejects.toThrow()
	await expect(host['namzu/decision/set']({ place: 'off', extra: 1 })).rejects.toThrow(
		'unknown field',
	)
})

it('says how the test went in plain words, including the no-probabilities case', async () => {
	expect(decisionTestText({ ok: true, ms: 120 })).toBe('Connected · 120 ms')
	expect(decisionTestText({ ok: true, ms: 120, uncalibrated: true })).toContain('no probabilities')
	expect(decisionTestText({ ok: false, reason: 'no answer within 3 s' })).toBe(
		'Not connected: no answer within 3 s',
	)
	const test = vi.fn(async () => ({ ok: true as const, ms: 40, uncalibrated: true as const }))
	const host = methods({ test })
	expect(await host['namzu/decision/test']({})).toMatchObject({ ok: false })
	await host['namzu/decision/set']({
		place: 'local',
		url: 'http://127.0.0.1:11434',
		model: 'kev:4b-q4_K_M',
	})
	expect(await host['namzu/decision/test']({})).toEqual({
		ok: true,
		uncalibrated: true,
		text: 'Connected, but this server returns no probabilities, so decisions stay with the rules.',
	})
})

it('downloads only after a yes, only through Ollama found here, and reports the real size', async () => {
	const pull = vi.fn(
		async (_url: string, _tag: string, deps?: { onProgress?: (p: unknown) => void }) => {
			deps?.onProgress?.({ status: 'pulling', totalBytes: 812e6, completedBytes: 1 })
			return { ok: true as const }
		},
	)
	const host = methods({ pull: pull as never })
	await expect(
		host['namzu/decision/get']({ id: 'pplx-decider-flash', url: OLLAMA.url, confirmed: false }),
	).rejects.toThrow('needs your yes')
	expect(pull).not.toHaveBeenCalled()
	await expect(
		host['namzu/decision/get']({
			id: 'pplx-decider-flash',
			url: 'http://127.0.0.1:9',
			confirmed: true,
		}),
	).rejects.toThrow('Ollama is not answering')
	await expect(
		host['namzu/decision/get']({ id: 'clef-flash', url: OLLAMA.url, confirmed: true }),
	).rejects.toThrow('cannot download')
	const done = await host['namzu/decision/get']({
		id: 'pplx-decider-flash',
		url: OLLAMA.url,
		confirmed: true,
	})
	expect(pull).toHaveBeenCalledWith(OLLAMA.url, 'pplx-decider-flash', expect.anything())
	expect(done).toMatchObject({ ok: true, text: 'Downloaded Perplexity Decider Flash (812 MB).' })
})

// --- a model download: one at a time, progress, stop, stall ---------------------------------

type PullDeps = {
	signal?: AbortSignal
	onProgress?: (p: unknown) => void
}

/** A download that goes on until its signal fires, the way a real pull does. */
function endlessPull(seen: PullDeps[] = []) {
	return vi.fn(async (_url: string, _tag: string, deps?: PullDeps) => {
		seen.push(deps ?? {})
		return new Promise<{ ok: false; reason: string }>((resolve) => {
			deps?.signal?.addEventListener('abort', () =>
				resolve({ ok: false, reason: 'the download stopped (aborted)' }),
			)
		})
	})
}

const GET = { id: 'pplx-decider-flash', url: OLLAMA.url, confirmed: true }

it('refuses a second download of the same model while the first runs', async () => {
	const seen: PullDeps[] = []
	const pull = endlessPull(seen)
	const host = methods({ pull: pull as never })
	const first = host['namzu/decision/get'](GET)
	await vi.waitFor(() => expect(pull).toHaveBeenCalledTimes(1))
	await expect(host['namzu/decision/get'](GET)).rejects.toThrow(
		'Perplexity Decider Flash is already downloading.',
	)
	expect(pull).toHaveBeenCalledTimes(1)
	await host['namzu/decision/get_cancel']({ id: GET.id })
	expect(await first).toMatchObject({ ok: false, cancelled: true })
})

it('stops a download when asked, says so, and lets the model be asked for again at once', async () => {
	const pull = endlessPull()
	const host = methods({ pull: pull as never })
	const first = host['namzu/decision/get'](GET)
	await vi.waitFor(() => expect(pull).toHaveBeenCalledTimes(1))
	expect(await host['namzu/decision/get_cancel']({ id: GET.id })).toEqual({ cancelled: true })
	expect(await first).toEqual({ ok: false, cancelled: true, text: 'The download was cancelled.' })
	expect(await host['namzu/decision/get_cancel']({ id: GET.id })).toEqual({ cancelled: false })
	const again = host['namzu/decision/get'](GET)
	await vi.waitFor(() => expect(pull).toHaveBeenCalledTimes(2))
	await host['namzu/decision/get_cancel']({ id: GET.id })
	await again
})

it('ends a download that sends nothing for two minutes, with a plain message', async () => {
	vi.useFakeTimers()
	try {
		const pull = endlessPull()
		const host = methods({ pull: pull as never })
		const result = host['namzu/decision/get'](GET)
		await vi.advanceTimersByTimeAsync(0)
		expect(pull).toHaveBeenCalledTimes(1)
		await vi.advanceTimersByTimeAsync(119_000)
		let settled = false
		void result.then(() => {
			settled = true
		})
		await vi.advanceTimersByTimeAsync(0)
		expect(settled).toBe(false)
		await vi.advanceTimersByTimeAsync(1_000)
		expect(await result).toEqual({
			ok: false,
			text: 'The download stopped: nothing arrived for 2 minutes. Try again.',
		})
	} finally {
		vi.useRealTimers()
	}
})

it('does not stop a download that keeps sending progress', async () => {
	vi.useFakeTimers()
	try {
		const seen: PullDeps[] = []
		const pull = endlessPull(seen)
		const host = methods({ pull: pull as never })
		const result = host['namzu/decision/get'](GET)
		await vi.advanceTimersByTimeAsync(0)
		for (let i = 0; i < 4; i += 1) {
			await vi.advanceTimersByTimeAsync(100_000)
			seen[0]?.onProgress?.({ status: 'pulling', totalBytes: 5e9, completedBytes: i })
		}
		expect(seen[0]?.signal?.aborted).toBe(false)
		await host['namzu/decision/get_cancel']({ id: GET.id })
		await result
	} finally {
		vi.useRealTimers()
	}
})

it('sends how far a download is, once per whole percent of the big file', async () => {
	const notify = vi.fn()
	const pull = vi.fn(async (_url: string, _tag: string, deps?: PullDeps) => {
		deps?.onProgress?.({ status: 'pulling manifest' })
		deps?.onProgress?.({ status: 'pulling', totalBytes: 1e6, completedBytes: 5e5 })
		deps?.onProgress?.({ status: 'pulling', totalBytes: 1e9, completedBytes: 1e7, percent: 1 })
		deps?.onProgress?.({ status: 'pulling', totalBytes: 1e9, completedBytes: 1.04e7 })
		deps?.onProgress?.({ status: 'pulling', totalBytes: 1e9, completedBytes: 5e8 })
		return { ok: true as const }
	})
	const host = methods({ pull: pull as never, notify })
	await host['namzu/decision/get'](GET)
	expect(notify.mock.calls).toEqual([
		[
			'namzu/decision/progress',
			{ id: 'pplx-decider-flash', percent: 1, completedBytes: 1e7, totalBytes: 1e9 },
		],
		[
			'namzu/decision/progress',
			{ id: 'pplx-decider-flash', percent: 50, completedBytes: 5e8, totalBytes: 1e9 },
		],
	])
})

it('ends a download when the decision model is moved off this computer', async () => {
	const pull = endlessPull()
	const host = methods({ pull: pull as never })
	const first = host['namzu/decision/get'](GET)
	await vi.waitFor(() => expect(pull).toHaveBeenCalledTimes(1))
	await host['namzu/decision/set']({ place: 'off' })
	expect(await first).toMatchObject({ ok: false, cancelled: true })
})

// --- the test: load first, then ask ----------------------------------------------------------

it('loads a model on this computer as its own step and never asks the question in it', async () => {
	const warm = vi.fn(async () => true)
	const test = vi.fn(async () => ({ ok: true as const, ms: 40 }))
	const host = methods({ warm, test })
	await host['namzu/decision/set']({
		place: 'local',
		url: 'http://127.0.0.1:11434',
		model: 'kev:4b-q4_K_M',
	})
	expect(await host['namzu/decision/test']({ warm: true })).toEqual({
		ok: true,
		uncalibrated: false,
		text: 'The model is loaded.',
	})
	expect(warm).toHaveBeenCalledTimes(1)
	expect(test).not.toHaveBeenCalled()
	warm.mockResolvedValueOnce(false)
	expect(await host['namzu/decision/test']({ warm: true })).toMatchObject({
		ok: false,
		text: expect.stringContaining('did not load'),
	})
})

// --- one recommended model ---------------------------------------------------------------------

it('marks one model as recommended for this computer, with and without a graphics card', async () => {
	const marked = async (gpu: number | undefined) => {
		const answer = (await methods({
			machine: async () => ({
				gpu: gpu === undefined ? { kind: 'none' } : { kind: 'nvidia', vramGb: gpu },
			}),
		})['namzu/decision/read']({})) as {
			local: { models: { id: string; recommended: boolean }[] }
		}
		return answer.local.models.filter((model) => model.recommended).map((model) => model.id)
	}
	expect(await marked(12)).toEqual(['kev-4b'])
	expect(await marked(24)).toEqual(['kev-4b'])
	expect(await marked(undefined)).toEqual(['kev-0.8b'])
})

// --- `decision: true` --------------------------------------------------------------------------

describe('the shorthand `decision: true`', () => {
	const seed = () => {
		writeFileSync(join(home, 'config.yaml'), 'decision: true\n')
		writeFileSync(
			join(home, 'decision-connection.json'),
			JSON.stringify({ provider: 'local', url: 'http://127.0.0.1:11434', model: 'kev:4b-q4_K_M' }),
		)
	}

	it('reads as the saved connection, on this computer, with the default points', async () => {
		seed()
		const answer = (await methods()['namzu/decision/read']({})) as {
			place: string
			connection: { label: string }
			points: Record<string, string>
		}
		expect(answer.place).toBe('local')
		expect(answer.connection.label).toBe('On this computer: kev:4b-q4_K_M (Ollama)')
		expect(answer.points.pick).toBe('on')
	})

	it('reads as off when no connection is saved', async () => {
		writeFileSync(join(home, 'config.yaml'), 'decision: true\n')
		const answer = (await methods()['namzu/decision/read']({})) as { place: string }
		expect(answer.place).toBe('off')
	})

	it('keeps a point the person switched, in the file, and turns off by removing it', async () => {
		seed()
		const host = methods()
		const changed = (await host['namzu/decision/set']({ point: 'pick', mode: 'off' })) as {
			place: string
			points: Record<string, string>
		}
		expect(changed.place).toBe('local')
		expect(changed.points.pick).toBe('off')
		const file = readFileSync(userConfigPath({ env: { NAMZU_HOME: home } }), 'utf8')
		expect(file).toContain('pick: off')
		expect(file).not.toMatch(/^decision: true/m)
		const again = (await methods()['namzu/decision/read']({})) as { points: Record<string, string> }
		expect(again.points.pick).toBe('off')
		const off = (await host['namzu/decision/set']({ place: 'off' })) as { place: string }
		expect(off.place).toBe('off')
		expect(readFileSync(userConfigPath({ env: { NAMZU_HOME: home } }), 'utf8')).not.toContain(
			'decision',
		)
	})

	it('moves to another place from the shorthand without losing the points it had', async () => {
		seed()
		const host = methods()
		const api = (await host['namzu/decision/set']({
			place: 'api',
			kind: 'openrouter',
			model: 'vendor/model',
		})) as { place: string; points: Record<string, string> }
		expect(api.place).toBe('api')
		expect(api.points.pick).toBe('on')
	})
})

it('says what was found about the computer, and that nothing should be downloaded when disk is short', async () => {
	const answer = (await methods({
		machine: async () => ({
			gpu: { kind: 'nvidia', name: 'GeForce RTX 3090', vramGb: 24 },
			ramGb: 32,
			freeDiskGb: 2,
		}),
	})['namzu/decision/read']({})) as {
		local: { machine: string; noLocal: boolean; models: { recommended: boolean }[] }
	}
	expect(answer.local.machine).toBe('GeForce RTX 3090, 24 GB · 32 GB memory · 2 GB free disk')
	expect(answer.local.noLocal).toBe(true)
	expect(answer.local.models.some((model) => model.recommended)).toBe(false)
})

// --- the offer at the first computer-use step ----------------------------------------------------

describe('the offer at the first computer-use step', () => {
	const DAY = 24 * 60 * 60 * 1000
	let clock = Date.parse('2030-06-01T12:00:00Z')
	const offer = (over: Parameters<typeof methods>[0] = {}) =>
		methods({ now: () => clock, offerSetting: () => true, ...over })

	it('is due when nothing is connected and nothing was answered', async () => {
		expect(await offer()['namzu/decision/offer']({})).toEqual({ due: true })
	})

	it('is not due in a session where the fast-model suggestion was shown, and stays due in another', async () => {
		resetSetupPromptClaims()
		expect(claimSetupPrompt('s1', 'fast-model')).toBe(true)
		const m = offer()
		expect(await m['namzu/decision/offer']({ sessionId: 's1' })).toEqual({ due: false })
		expect(await m['namzu/decision/offer']({ sessionId: 's2' })).toEqual({ due: true })
		// Shown first in s2, the decision offer holds it: the fast-model suggestion waits.
		expect(claimSetupPrompt('s2', 'fast-model')).toBe(false)
		resetSetupPromptClaims()
	})

	it('Not now holds for a day, and Dont ask again for good, in its own file', async () => {
		const m = offer()
		await m['namzu/decision/offer_answer']({ answer: 'later' })
		expect(await m['namzu/decision/offer']({})).toEqual({ due: false })
		clock += DAY + 1000
		expect(await m['namzu/decision/offer']({})).toEqual({ due: true })
		await m['namzu/decision/offer_answer']({ answer: 'never' })
		clock += 365 * DAY
		expect(await m['namzu/decision/offer']({})).toEqual({ due: false })
		expect(existsSync(join(home, 'computer-use-decision-offer.json'))).toBe(true)
		expect(existsSync(join(home, 'decision-offer.json'))).toBe(false)
	})

	it('is not due with the setting off, the kill switch on, or a model connected', async () => {
		expect(await offer({ offerSetting: () => false })['namzu/decision/offer']({})).toEqual({
			due: false,
		})
		expect(
			await offer({ env: { ...process.env, NAMZU_HOME: home, NAMZU_NO_DECISION: '1' } })[
				'namzu/decision/offer'
			]({}),
		).toEqual({ due: false })
		await offer()['namzu/decision/set']({
			place: 'local',
			url: 'http://127.0.0.1:11434',
			model: 'kev:4b',
		})
		expect(await offer()['namzu/decision/offer']({})).toEqual({ due: false })
	})

	it('refuses an answer other than later or never', async () => {
		await expect(offer()['namzu/decision/offer_answer']({ answer: 'yes' })).rejects.toThrow()
	})
})

// --- reading this computer ---------------------------------------------------------------------

describe('reading this computer', () => {
	it("a plain read on Windows starts no PowerShell; the offer's Yes asks for it once, and it is kept", async () => {
		const ran: string[] = []
		const host = createDecisionMethods({
			env: { ...process.env, NAMZU_HOME: home },
			discover: async () => [],
			machineDeps: {
				platform: 'win32',
				arch: 'x64',
				wsl: false,
				totalMemory: () => 32 * 1024 ** 3,
				threads: () => 8,
				run: async (command) => {
					ran.push(command)
					return command === 'powershell.exe' ? 'AMD Radeon RX 7800\n' : undefined
				},
			},
		})
		await host['namzu/decision/read']({})
		await host['namzu/decision/read']({})
		expect(ran).not.toContain('powershell.exe')
		const before = ran.length
		const asked = (await host['namzu/decision/read']({ otherGpu: true })) as {
			local: { machine: string }
		}
		expect(ran.filter((command) => command === 'powershell.exe')).toHaveLength(1)
		expect(asked.local.machine).toContain('AMD Radeon RX 7800')
		// Kept for the session: neither another full read nor a plain one runs anything more.
		const after = ran.length
		expect(after).toBeGreaterThan(before)
		await host['namzu/decision/read']({ otherGpu: true })
		await host['namzu/decision/read']({})
		expect(ran).toHaveLength(after)
	})

	it('refuses a read parameter that is not a yes or no', async () => {
		await expect(methods()['namzu/decision/read']({ otherGpu: 'yes' })).rejects.toThrow(
			'Invalid otherGpu.',
		)
	})
})

describe('free disk is read afresh', () => {
	it('advice after a download sees the new free disk, while the rest stays cached', async () => {
		let free = 50 * 1024 ** 3
		let threadReads = 0
		const host = createDecisionMethods({
			env: { ...process.env, NAMZU_HOME: home },
			discover: async () => [],
			machineDeps: {
				platform: 'linux',
				arch: 'x64',
				wsl: false,
				totalMemory: () => 32 * 1024 ** 3,
				threads: () => {
					threadReads += 1
					return 8
				},
				run: async () => undefined,
				freeBytes: async () => free,
			},
		})
		const first = (await host['namzu/decision/read']({})) as { local: { machine: string } }
		expect(first.local.machine).toContain('50 GB free disk')
		free = 3 * 1024 ** 3
		const second = (await host['namzu/decision/read']({})) as { local: { machine: string } }
		expect(second.local.machine).toContain('3 GB free disk')
		expect(threadReads).toBe(1)
	})
})

describe('"Set it up for me"', () => {
	const NO_SERVER_MACHINE = {
		gpu: { kind: 'nvidia' as const, vramGb: 24, name: 'RTX 3090' },
		ramGb: 64,
		freeDiskGb: 400,
		cpuThreads: 24,
	}
	const KEV_INSTALLED: FoundServer = {
		runtime: 'ollama',
		label: 'Ollama',
		url: 'http://127.0.0.1:11434',
		models: [{ name: 'kev:4b-q4_K_M' }],
	}
	function bare(over: Parameters<typeof createDecisionMethods>[0] = {}) {
		return methods({
			discover: async () => [],
			machine: async () => NO_SERVER_MACHINE,
			platform: 'linux',
			wsl: false,
			...over,
		})
	}
	type Start = {
		recipe: string
		title: string
		message: string
		permissionMode: string
		model: { id: string; label: string }
	}

	it('the read names the recipe only when no server is found and nothing is connected', async () => {
		const read = async (host: ReturnType<typeof bare>) =>
			(await host['namzu/decision/read']({})) as { setupRecipe?: string }
		expect((await read(bare())).setupRecipe).toBe('decision-local')
		// A server is already found: the existing Download path runs, not this.
		expect((await read(bare({ discover: async () => [OLLAMA] }))).setupRecipe).toBeUndefined()
		// Too little memory: nothing local, so no button.
		expect(
			(await read(bare({ machine: async () => ({ gpu: { kind: 'none' as const }, ramGb: 4 }) })))
				.setupRecipe,
		).toBeUndefined()
		// A model is connected.
		const host = bare()
		await host['namzu/decision/set']({ place: 'local', url: 'http://127.0.0.1:11434', model: 'm' })
		expect((await read(host)).setupRecipe).toBeUndefined()
	})

	it('the read hides it once the person said Off, and after the kill switch', async () => {
		const host = bare()
		await host['namzu/decision/set']({ place: 'off' })
		expect(
			((await host['namzu/decision/read']({})) as { setupRecipe?: string }).setupRecipe,
		).toBeUndefined()
		const killed = methods({
			env: { ...process.env, NAMZU_HOME: home, NAMZU_NO_DECISION: '1' },
			discover: async () => [],
			machine: async () => NO_SERVER_MACHINE,
		})
		expect(
			((await killed['namzu/decision/read']({})) as { setupRecipe?: string }).setupRecipe,
		).toBeUndefined()
	})

	it('Dont ask again on the computer-use card does not hide the Settings button', async () => {
		const host = bare()
		await host['namzu/decision/offer_answer']({ answer: 'never' })
		expect(((await host['namzu/decision/read']({})) as { setupRecipe?: string }).setupRecipe).toBe(
			'decision-local',
		)
	})

	it('opens the conversation: title, this machine in the message, and ask-first mode with no allowlist', async () => {
		const start = (await bare()['namzu/decision/setup']({ recipe: 'decision-local' })) as Start
		expect(start.title).toBe('Set up the local decision model')
		expect(start.permissionMode).toBe('prompt')
		expect(start.model).toEqual({ id: 'kev-4b', label: 'Kev 4B' })
		expect(start.message).toContain('This computer: Linux.')
		expect(start.message).toContain('RTX 3090')
		expect(start.message).toContain('kev:4b-q4_K_M')
		expect(Object.keys(start).sort()).toEqual(
			[
				'idleGraceMs',
				'job',
				'maxWatchMs',
				'message',
				'model',
				'permissionMode',
				'recipe',
				'title',
				'workingLine',
			].sort(),
		)
	})

	it('writes the message for the system it runs on', async () => {
		const win = (await bare({ platform: 'win32' })['namzu/decision/setup']({
			recipe: 'decision-local',
		})) as Start
		expect(win.message).toContain('winget install --id Ollama.Ollama -e')
		const mac = (await bare({ platform: 'darwin' })['namzu/decision/setup']({
			recipe: 'decision-local',
		})) as Start
		expect(mac.message).toContain('brew install ollama')
		const wsl = (await bare({ wsl: true })['namzu/decision/setup']({
			recipe: 'decision-local',
		})) as Start
		expect(wsl.message).toContain('Linux (inside WSL)')
	})

	it('refuses when the button would not show, an unknown recipe and unknown fields', async () => {
		await expect(
			bare({ discover: async () => [OLLAMA] })['namzu/decision/setup']({
				recipe: 'decision-local',
			}),
		).rejects.toThrow('nothing to set up')
		await expect(bare()['namzu/decision/setup']({ recipe: 'nope' })).rejects.toThrow(
			'does not know',
		)
		await expect(
			bare()['namzu/decision/setup']({ recipe: 'decision-local', mode: 'bypass' }),
		).rejects.toThrow('unknown field')
	})

	it('hands the app the watch limits from @namzu/decision, so no host keeps its own copy', async () => {
		const start = (await bare()['namzu/decision/setup']({ recipe: 'decision-local' })) as {
			idleGraceMs: number
			maxWatchMs: number
		}
		expect(start.idleGraceMs).toBe(SETUP_IDLE_GRACE_MS)
		expect(start.maxWatchMs).toBe(SETUP_MAX_WATCH_MS)
	})

	it('changes nothing in Namzu by itself: opening it connects nothing', async () => {
		const host = bare()
		await host['namzu/decision/setup']({ recipe: 'decision-local' })
		expect(existsSync(join(home, 'decision-connection.json'))).toBe(false)
		expect(((await host['namzu/decision/read']({})) as { place: string }).place).toBe('off')
	})

	describe('noticing it is done, from the engine read only', () => {
		it.each([{}, { job: 'unknown' }, { use: true }, { job: 'unknown', use: true }])(
			'reports without saving or testing an unstarted check %j',
			async (extra) => {
				const warm = vi.fn(async () => true)
				const test = vi.fn(async () => ({ ok: true as const, ms: 50 }))
				const host = bare({ discover: async () => [KEV_INSTALLED], warm, test })
				const result = await host['namzu/decision/setup_check']({
					recipe: 'decision-local',
					model: 'kev-4b',
					...extra,
				})
				expect(result).toMatchObject({ state: 'found' })
				expect(warm).not.toHaveBeenCalled()
				expect(test).not.toHaveBeenCalled()
				expect(await host['namzu/decision/read']({})).toMatchObject({ place: 'off' })
			},
		)

		async function startJob(host: ReturnType<typeof bare>) {
			const start = (await host['namzu/decision/setup']({ recipe: 'decision-local' })) as Start & {
				job: string
			}
			expect(start.job).toEqual(expect.any(String))
			return { recipe: start.recipe, model: start.model.id, job: start.job }
		}

		it('rejects a different model and a cancelled job even with Use it', async () => {
			let servers: FoundServer[] = []
			const warm = vi.fn(async () => true)
			const test = vi.fn(async () => ({ ok: true as const, ms: 50 }))
			const host = bare({ discover: async () => servers, warm, test })
			const job = await startJob(host)
			servers = [{ ...KEV_INSTALLED, models: [{ name: 'kev:0.8b-q8_0' }] }]
			const check = host['namzu/decision/setup_check']
			expect(await check({ ...job, model: 'kev-0.8b', use: true })).toMatchObject({
				state: 'found',
			})
			servers = [KEV_INSTALLED]
			await check({ ...job, cancel: true })
			await check({ ...job, use: true })
			expect(await host['namzu/decision/read']({})).toMatchObject({ place: 'off' })
			expect(warm).not.toHaveBeenCalled()
			expect(test).not.toHaveBeenCalled()
		})

		it('waits while the model is on no server, then connects, tests, and says Ready', async () => {
			let servers: FoundServer[] = []
			const test = vi.fn(async () => ({ ok: true as const, ms: 50 }))
			const warm = vi.fn(async () => true)
			const host = bare({ discover: async () => servers, test, warm })
			const { job } = await startJob(host)
			const check = (extra: Record<string, unknown> = {}) =>
				host['namzu/decision/setup_check']({
					recipe: 'decision-local',
					model: 'kev-4b',
					job,
					...extra,
				})
			expect(await check()).toEqual({ state: 'waiting' })
			expect(test).not.toHaveBeenCalled()
			// The engine's read changes: the model appears on a local server.
			servers = [KEV_INSTALLED]
			expect(await check()).toEqual({
				state: 'ready',
				ok: true,
				text: 'Ready: Kev 4B on this computer, answers in about 50 ms.',
			})
			expect(warm).toHaveBeenCalledTimes(1)
			expect(test).toHaveBeenCalledTimes(1)
			const read = (await host['namzu/decision/read']({})) as {
				place: string
				connection: { label: string }
			}
			expect(read.place).toBe('local')
			expect(read.connection.label).toContain('kev:4b-q4_K_M')
			// Connected now: a later look does not run the job again.
			expect(await check()).toMatchObject({ state: 'connected' })
			// A finished job cannot be replayed to force another test.
			expect(await check({ use: true })).toMatchObject({ state: 'connected' })
			expect(test).toHaveBeenCalledTimes(1)
		})

		it('an API connected after the press is not replaced: it says Found, and only Use it connects', async () => {
			let servers: FoundServer[] = []
			const test = vi.fn(async () => ({ ok: true as const, ms: 50 }))
			const warm = vi.fn(async () => true)
			const host = bare({ discover: async () => servers, test, warm })
			const { job } = await startJob(host)
			const check = (extra: Record<string, unknown> = {}) =>
				host['namzu/decision/setup_check']({
					recipe: 'decision-local',
					model: 'kev-4b',
					job,
					...extra,
				})
			await host['namzu/decision/set']({
				place: 'api',
				kind: 'openrouter',
				model: 'vendor/model',
				key: 'fake-secret-value',
			})
			// Nothing local yet: it keeps waiting and leaves the API alone.
			expect(await check()).toEqual({ state: 'waiting' })
			servers = [KEV_INSTALLED]
			expect(await check()).toEqual({
				state: 'found',
				ok: true,
				text: 'Found Kev 4B on this computer. Use it?',
			})
			expect(warm).not.toHaveBeenCalled()
			expect(((await host['namzu/decision/read']({})) as { place: string }).place).toBe('api')
			// The person's click.
			expect(await check({ use: true })).toMatchObject({ state: 'ready' })
			expect(((await host['namzu/decision/read']({})) as { place: string }).place).toBe('local')
			await expect(check({ use: 'yes' })).rejects.toThrow('Invalid use')
		})

		it('a saved connection whose test did not answer is not called unchanged', async () => {
			const host = bare({
				discover: vi.fn(async () => [KEV_INSTALLED]).mockResolvedValueOnce([]),
				test: async () => ({ ok: false as const, reason: 'timed out' }),
				warm: async () => true,
			})
			const { job } = await startJob(host)
			const answer = (await host['namzu/decision/setup_check']({
				job,
				recipe: 'decision-local',
				model: 'kev-4b',
			})) as { state: string; text: string }
			expect(answer.state).toBe('failed')
			expect(answer.text).toContain('Connected Kev 4B, but the test did not answer')
			expect(answer.text).toContain('Try the test again in Settings.')
			expect(answer.text).not.toContain('Nothing was changed')
			expect(((await host['namzu/decision/read']({})) as { place: string }).place).toBe('local')
		})

		it('says the uncalibrated line when the server gives no probabilities', async () => {
			const host = bare({
				discover: vi.fn(async () => [KEV_INSTALLED]).mockResolvedValueOnce([]),
				test: async () => ({ ok: true as const, ms: 40, uncalibrated: true }),
				warm: async () => true,
			})
			const { job } = await startJob(host)
			const answer = (await host['namzu/decision/setup_check']({
				job,
				recipe: 'decision-local',
				model: 'kev-4b',
			})) as { state: string; text: string }
			expect(answer.state).toBe('uncalibrated')
			expect(answer.text).toContain(
				'It answers, but gives no probabilities, so only the click choice will use it.',
			)
		})

		it('a model that is there but does not load says why and does not claim Ready', async () => {
			const host = bare({
				discover: vi.fn(async () => [KEV_INSTALLED]).mockResolvedValueOnce([]),
				warm: async () => false,
			})
			const { job } = await startJob(host)
			const answer = (await host['namzu/decision/setup_check']({
				job,
				recipe: 'decision-local',
				model: 'kev-4b',
			})) as { state: string; ok: boolean; text: string }
			expect(answer).toMatchObject({ state: 'failed', ok: false })
			expect(answer.text).toContain('did not answer')
			expect(answer.text).not.toContain('Ready')
		})

		it('gives a reason line, and Nothing was changed in Namzu, when the conversation ended without it', async () => {
			const host = bare()
			const { job } = await startJob(host)
			const answer = (await host['namzu/decision/setup_check']({
				job,
				recipe: 'decision-local',
				model: 'kev-4b',
				giveUp: 'winget is not installed',
			})) as { state: string; ok: boolean; text: string }
			expect(answer).toEqual({
				state: 'failed',
				ok: false,
				text: 'Setup did not finish: winget is not installed. Nothing was changed in Namzu.',
			})
			// Failure wrote nothing: not a connection, and not a "never ask again".
			expect(existsSync(join(home, 'decision-connection.json'))).toBe(false)
			expect(
				((await host['namzu/decision/read']({})) as { setupRecipe?: string }).setupRecipe,
			).toBe('decision-local')
			expect(existsSync(join(home, 'decision-offer.json'))).toBe(false)
			expect(existsSync(join(home, 'computer-use-decision-offer.json'))).toBe(false)
		})

		it('a model that appeared by hand wins over a giving-up reason', async () => {
			const host = bare({
				discover: vi.fn(async () => [KEV_INSTALLED]).mockResolvedValueOnce([]),
				test: async () => ({ ok: true as const, ms: 60 }),
				warm: async () => true,
			})
			const { job } = await startJob(host)
			const answer = (await host['namzu/decision/setup_check']({
				job,
				recipe: 'decision-local',
				model: 'kev-4b',
				giveUp: 'timed out',
			})) as { state: string }
			expect(answer.state).toBe('ready')
		})

		it('a cancel that arrives while a look is running makes that look save nothing', async () => {
			let release: (() => void) | undefined
			const gate = new Promise<void>((resolve) => {
				release = resolve
			})
			let reads = 0
			const host = bare({
				discover: async () => {
					reads += 1
					// The first look (the check's own read) is held until the cancel has arrived.
					if (reads === 1) return []
					if (reads === 2) await gate
					return [KEV_INSTALLED]
				},
				test: async () => ({ ok: true as const, ms: 50 }),
				warm: async () => true,
			})
			const { job } = await startJob(host)
			const running = host['namzu/decision/setup_check']({
				recipe: 'decision-local',
				model: 'kev-4b',
				job,
			})
			await host['namzu/decision/setup_check']({
				recipe: 'decision-local',
				model: 'kev-4b',
				job,
				cancel: true,
			})
			release?.()
			expect(await running).toEqual({ state: 'waiting' })
			expect(((await host['namzu/decision/read']({})) as { place: string }).place).toBe('off')
			expect(existsSync(join(home, 'decision-connection.json'))).toBe(false)
		})

		it('a cancel that arrives while the model is being tested puts the saved state back', async () => {
			let release: (() => void) | undefined
			const gate = new Promise<void>((resolve) => {
				release = resolve
			})
			const test = vi.fn(async () => ({ ok: true as const, ms: 50 }))
			const host = bare({
				discover: vi.fn(async () => [KEV_INSTALLED]).mockResolvedValueOnce([]),
				test,
				warm: async () => {
					await gate
					return true
				},
			})
			const { job } = await startJob(host)
			const running = host['namzu/decision/setup_check']({
				recipe: 'decision-local',
				model: 'kev-4b',
				job,
			})
			// A concurrent poll cannot finish the job or take over the pending test.
			expect(
				await host['namzu/decision/setup_check']({
					recipe: 'decision-local',
					model: 'kev-4b',
					job,
					use: true,
				}),
			).toEqual({ state: 'waiting' })
			// The connection is saved before the model loads; the cancel comes during the load.
			await vi.waitFor(async () => {
				expect(((await host['namzu/decision/read']({})) as { place: string }).place).toBe('local')
			})
			await host['namzu/decision/setup_check']({
				recipe: 'decision-local',
				model: 'kev-4b',
				job,
				cancel: true,
			})
			release?.()
			expect(await running).toEqual({ state: 'waiting', ok: false, text: '' })
			expect(test).not.toHaveBeenCalled()
			expect(((await host['namzu/decision/read']({})) as { place: string }).place).toBe('off')
		})

		it('a cancel for one job leaves another job alone', async () => {
			const host = bare({
				discover: vi
					.fn(async () => [KEV_INSTALLED])
					.mockResolvedValueOnce([])
					.mockResolvedValueOnce([]),
				test: async () => ({ ok: true as const, ms: 50 }),
				warm: async () => true,
			})
			const old = await startJob(host)
			const current = await startJob(host)
			await host['namzu/decision/setup_check']({
				recipe: 'decision-local',
				model: 'kev-4b',
				job: old.job,
				cancel: true,
			})
			expect(
				await host['namzu/decision/setup_check']({
					recipe: 'decision-local',
					model: 'kev-4b',
					job: current.job,
				}),
			).toMatchObject({ state: 'ready' })
		})

		it('refuses a model that is not on the list', async () => {
			await expect(
				bare()['namzu/decision/setup_check']({ recipe: 'decision-local', model: 'nope' }),
			).rejects.toThrow('Invalid model')
		})
	})
})

describe('through your subscription', () => {
	const signedIn = async () => ['codex' as const]
	it('declares the signed-in subscriptions, and none when nothing is signed in', async () => {
		const some = (await methods({ subscriptions: signedIn })['namzu/decision/read']({})) as {
			subscriptions: { route: string; label: string; privacy: string }[]
		}
		expect(some.subscriptions).toEqual([
			{
				route: 'codex',
				label: 'ChatGPT plan',
				privacy:
					'Short excerpts of your conversations are sent to your ChatGPT plan to answer quick questions about them.',
			},
		])
		const none = (await methods({ subscriptions: async () => [] })['namzu/decision/read']({})) as {
			subscriptions: unknown[]
		}
		expect(none.subscriptions).toEqual([])
	})

	it('connects the signed-in plan with the quiet points and no key, and reads back as that place', async () => {
		const host = methods({
			subscriptions: signedIn,
			warm: async () => true,
			test: async () => ({ ok: true, ms: 900 }),
		})
		const answer = (await host['namzu/decision/set']({
			place: 'subscription',
			route: 'codex',
		})) as {
			place: string
			connection: { kind: string; label: string; hasKey: boolean }
			points: Record<string, string>
		}
		expect(answer.place).toBe('subscription')
		expect(answer.connection).toMatchObject({
			kind: 'subscription',
			label: 'Through your ChatGPT plan',
			hasKey: false,
		})
		expect(answer.points).toMatchObject({
			notify: 'on',
			skill: 'on',
			goal: 'on',
			memory: 'shadow',
			pick: 'off',
		})
		expect(readConnection({ env: { NAMZU_HOME: home } })).toEqual({
			provider: 'subscription',
			route: 'codex',
		})
	})

	it('refuses a subscription that is not signed in now, and one that is not offered', async () => {
		const host = methods({ subscriptions: async () => [] })
		await expect(
			host['namzu/decision/set']({ place: 'subscription', route: 'codex' }),
		).rejects.toThrow(/Sign in/)
		const other = methods({ subscriptions: signedIn })
		await expect(
			other['namzu/decision/set']({ place: 'subscription', route: 'anthropic' }),
		).rejects.toThrow(/Sign in/)
	})

	it('tests the plan before saving anything, and saves nothing when it does not answer', async () => {
		const order: string[] = []
		const failing = methods({
			subscriptions: signedIn,
			warm: async () => {
				order.push('warm')
				return true
			},
			test: async () => {
				order.push('test')
				return { ok: false, reason: 'no answer within 5 s' }
			},
		})
		await expect(
			failing['namzu/decision/set']({ place: 'subscription', route: 'codex' }),
		).rejects.toThrow(/did not answer: no answer within 5 s\. Nothing was saved/)
		expect(order).toEqual(['warm', 'test'])
		expect(readConnection({ env: { NAMZU_HOME: home } })).toBeFalsy()
		expect(((await failing['namzu/decision/read']({})) as { place: string }).place).toBe('off')
		const working = methods({
			subscriptions: signedIn,
			warm: async () => true,
			test: async () => ({ ok: true, ms: 700 }),
		})
		await working['namzu/decision/set']({ place: 'subscription', route: 'codex' })
		expect(readConnection({ env: { NAMZU_HOME: home } })).toMatchObject({
			provider: 'subscription',
		})
	})

	it('shows a pause for the session asked about and for no other', async () => {
		const host = methods({
			subscriptions: signedIn,
			warm: async () => true,
			test: async () => ({ ok: true, ms: 700 }),
		})
		await host['namzu/decision/set']({ place: 'subscription', route: 'codex' })
		const block = { route: 'codex' as const }
		const route = sharedSubscriptionRoute(subscriptionRouteKey(block, 'session-1'), {
			credential: async () => ({ accessToken: 't', accountId: 'a' }),
			transport: () => ({
				listModels: async () => [{ id: 'm' }],
				run: async () => {
					throw Object.assign(new Error('usage_limit_reached'), { status: 429 })
				},
			}),
		})
		await route
			.complete({
				system: 's',
				user: 'u',
				schema: {},
				maxTokens: 8,
				signal: new AbortController().signal,
			})
			.catch(() => {})
		const read = (sessionId?: string) =>
			host['namzu/decision/read'](sessionId ? { sessionId } : {}) as Promise<{
				connection: { paused?: string }
			}>
		expect((await read('session-1')).connection.paused).toMatch(/the plan has no room/)
		expect((await read('session-2')).connection.paused).toBeUndefined()
		expect((await read()).connection.paused).toBeUndefined()
		await expect(host['namzu/decision/read']({ sessionId: 7 })).rejects.toThrow(/Invalid sessionId/)
		resetSharedSubscriptionRoutes()
	})

	it('says how long the test took in words', async () => {
		const host = methods({
			subscriptions: signedIn,
			warm: async () => true,
			test: async () => ({ ok: true, ms: 1800 }),
		})
		await host['namzu/decision/set']({ place: 'subscription', route: 'codex' })
		expect(await host['namzu/decision/test']({})).toMatchObject({
			ok: true,
			text: 'Connected · answered in 1.8 s',
		})
	})
})
