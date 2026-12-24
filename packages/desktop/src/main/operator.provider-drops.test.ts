import { expect, it } from 'vitest'
import type { ProviderView } from '../shared/protocol.js'
import { Operator } from './operator.js'

const row = (id: string, label: string) => ({ id, label, defaultModel: 'm' })

function observer(last: ProviderView | undefined) {
	const kept: ProviderView[] = []
	return { kept, last: () => last, remember: (view: ProviderView) => kept.push(view) }
}

async function drops(
	last: ProviderView | undefined,
	live: ProviderView,
	answer: (provider: string) => Promise<unknown>,
) {
	const owner = new Operator({ program: process.execPath, args: [], env: {} }, () => {})
	const seen = observer(last)
	owner.providerObserver = seen
	const project = {
		view: {},
		client: { request: (_: string, p: { provider: string }) => answer(p.provider) },
	}
	const named = await (
		owner as unknown as {
			noteProviderDrops(p: unknown, v: ProviderView): Promise<NonNullable<ProviderView['dropped']>>
		}
	).noteProviderDrops(project, live)
	await owner.close()
	return { named, seen }
}

it('names a provider the live answer dropped, with the engine reason for an expired Claude sign-in', async () => {
	const kept: ProviderView = {
		available: [row('anthropic', 'Claude'), row('codex', 'Codex')],
		selected: { id: 'anthropic' },
	}
	const live: ProviderView = { available: [row('codex', 'Codex')], selected: null }
	const { named, seen } = await drops(kept, live, async () => {
		throw new Error(
			'The Claude sign-in on this computer has expired. This provider is not configured until you sign in to Claude again.',
		)
	})
	expect(named).toEqual([
		{ id: 'anthropic', label: 'Claude', reason: 'The Claude sign-in on this computer has expired' },
	])
	expect(seen.kept).toEqual([live])
})

it('names a dropped provider without a reason when the engine gives none, and keeps nothing from an empty answer', async () => {
	const kept: ProviderView = { available: [row('zen', 'Zen')], selected: null }
	const { named, seen } = await drops(kept, { available: [], selected: null }, async () => {
		throw new Error('This provider is not configured. Set it up in Namzu first.')
	})
	expect(named).toEqual([{ id: 'zen', label: 'Zen' }])
	expect(seen.kept).toEqual([])
})

it('says nothing when nothing was kept or nothing is missing, and never keeps a marker', async () => {
	const live: ProviderView = {
		available: [row('codex', 'Codex')],
		selected: null,
		checking: true,
		dropped: [{ id: 'x', label: 'X' }],
	}
	const first = await drops(undefined, live, async () => undefined)
	expect(first.named).toEqual([])
	expect(first.seen.kept[0]).toEqual({ available: [row('codex', 'Codex')], selected: null })
	const same = await drops(
		{ available: [row('codex', 'Codex')], selected: null },
		live,
		async () => undefined,
	)
	expect(same.named).toEqual([])
})

it('says nothing about this list for an outside engine’s answer, and keeps nothing from it', async () => {
	const { named, seen } = await drops(
		{ available: [row('codex', 'Codex'), row('ollama', 'Ollama (local)')], selected: null },
		{ available: [row('codex-cli', 'Codex CLI')], selected: { id: 'codex-cli' } },
		async () => undefined,
	)
	expect(named).toEqual([])
	expect(seen.kept).toEqual([])
})

it('remembers why a provider went on later reads, until it is back', async () => {
	const owner = new Operator({ program: process.execPath, args: [], env: {} }, () => {})
	let kept: ProviderView = {
		available: [{ ...row('anthropic', 'Claude'), via: 'sign-in' }, row('codex', 'Codex')],
		selected: null,
	}
	owner.providerObserver = {
		last: () => kept,
		remember: (view) => {
			kept = view
		},
	}
	let asked = 0
	const project = {
		view: {},
		client: {
			request: async () => {
				asked++
				throw new Error('Your Claude sign-in could not be read right now.')
			},
		},
	}
	const read = (live: ProviderView) =>
		(
			owner as unknown as {
				noteProviderDrops(p: unknown, v: ProviderView): Promise<ProviderView['dropped']>
			}
		).noteProviderDrops(project, live)
	const without: ProviderView = { available: [row('codex', 'Codex')], selected: null }
	const first = await read(without)
	expect(first).toEqual([
		{
			id: 'anthropic',
			label: 'Claude',
			via: 'sign-in',
			reason: 'The Claude sign-in could not be read',
		},
	])
	expect(await read(without)).toEqual(first)
	expect(asked).toBe(1)
	// The one that came back is forgotten; the one now missing is named.
	const later = await read({ available: [row('anthropic', 'Claude')], selected: null })
	expect(later?.map((item) => item.id)).toEqual(['codex'])
	await owner.close()
})

it('restarts no project when none is open', async () => {
	const owner = new Operator({ program: process.execPath, args: [], env: {} }, () => {})
	expect(await owner.restartIdleProjects()).toEqual({ restarted: 0, busy: 0 })
	await owner.close()
})
