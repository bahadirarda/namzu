import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { userConfigPath } from '../../config/user-config.js'
import {
	claimSetupPrompt,
	resetSetupPromptClaims,
} from '../../integrations/computer-use/setup-prompt.js'
import type { FoundServer } from '../../integrations/decision/local-setup.js'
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
