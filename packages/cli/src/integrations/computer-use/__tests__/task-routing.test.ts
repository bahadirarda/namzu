import type { DecisionModel, YesNoDecision } from '@namzu/decision'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PROVIDER_REGISTRY } from '../../providers/registry.js'
import { resolveComputerModel } from '../fast-model.js'
import { chooseScreenOperator, computerDecisionConfig } from '../task-routing.js'

const reasoning = { providerId: 'anthropic', model: 'opus' }
const fast = { providerId: 'anthropic', model: 'haiku' }
const choice = { kind: 'decision', fast, reasoning } as const
const task = { goal: 'Open Settings', done_when: 'Settings is visible' }
const input = {
	active: reasoning,
	fastModel: 'haiku',
	isKnownProvider: () => true,
	decisionAvailable: true,
}
function decision(answer: YesNoDecision) {
	return { yesno: vi.fn(async () => answer), choice: vi.fn(), score: vi.fn() }
}
afterEach(() => vi.useRealTimers())

describe('which model runs a screen task', () => {
	it('keeps a named local operator separate from chat even if Ollama was offline at startup', () => {
		const local = { providerId: 'ollama', model: 'qwen3-vl:4b' }
		const start = { ...input, isKnownProvider: () => false }
		expect(resolveComputerModel({ ...start, fastModel: 'ollama/qwen3-vl:4b' })).toEqual({
			kind: 'decision',
			fast: local,
			reasoning,
		})
		expect(resolveComputerModel({ ...start, setting: 'ollama/qwen3-vl:4b' })).toEqual({
			kind: 'other',
			target: local,
			source: 'named',
		})
	})
	it('resolves both tiers, including a local override, and respects fixed choices', () => {
		expect(resolveComputerModel(input)).toEqual(choice)
		expect(
			resolveComputerModel({
				...input,
				setting: 'decision',
				fastModel: 'ollama/local',
				reasoningModel: 'openai/big',
			}),
		).toEqual({
			kind: 'decision',
			fast: { providerId: 'ollama', model: 'local' },
			reasoning: { providerId: 'openai', model: 'big' },
		})
		expect(resolveComputerModel({ ...input, setting: 'same' })).toEqual({
			kind: 'same',
		})
		expect(resolveComputerModel({ ...input, setting: 'auto' })).toMatchObject({
			kind: 'other',
			source: 'auto',
		})
		expect(resolveComputerModel({ ...input, setting: 'haiku' })).toEqual({
			kind: 'other',
			target: fast,
			source: 'named',
		})
	})
	it('does not ask for a decision with one usable model or no service', () => {
		for (const variation of [
			{ fastModel: 'opus' },
			{ refused: [fast] },
			{ readsImages: () => false },
			{ decisionAvailable: false },
		])
			expect(resolveComputerModel({ ...input, ...variation })).toEqual({
				kind: 'same',
			})
		expect(
			resolveComputerModel({
				...input,
				setting: 'decision',
				decisionAvailable: false,
				reasoningModel: 'big',
			}),
		).toMatchObject({ kind: 'other', target: { model: 'big' } })
	})
	it('uses a compact model from the actual plan listing and skips known text-only entries', () => {
		const active = { providerId: 'codex', model: 'large' }
		const listing = [
			{ id: 'mini-transcribe' },
			{ id: 'mini', inputModalities: ['text'] },
			{ id: 'served-terra' },
			{ id: 'large' },
		] as never
		expect(resolveComputerModel({ ...input, fastModel: undefined, active, listing })).toMatchObject(
			{
				kind: 'decision',
				fast: { providerId: 'codex', model: 'served-terra' },
				reasoning: active,
			},
		)
	})
	it('sends only the brief once and uses the small model on a confident yes', async () => {
		const model = decision({ p: 0.9, calibrated: 'self-reported' })
		expect(
			await chooseScreenOperator(
				choice,
				Object.assign({}, task, { secret: 'never send' }),
				model,
				'subscription',
			),
		).toEqual(fast)
		expect(model.yesno).toHaveBeenCalledExactlyOnceWith(
			JSON.stringify(task),
			expect.any(String),
			expect.objectContaining({ signal: expect.any(AbortSignal) }),
		)
	})
	it('keeps complex, uncertain, invalid or unmeasured answers on the reasoning model', async () => {
		for (const answer of [
			{ p: 0.01 },
			{ p: 0.84 },
			{ p: 0.88, calibrated: 'self-reported' },
			{ p: 1, calibrated: false },
			{ p: Number.NaN },
			{ p: 5 },
		] as const)
			expect(await chooseScreenOperator(choice, task, decision(answer), 'http')).toEqual(reasoning)
		const model = decision({ p: 1 })
		expect(
			await chooseScreenOperator(choice, { ...task, goal: 'x'.repeat(1501) }, model, 'http'),
		).toEqual(reasoning)
		expect(model.yesno).not.toHaveBeenCalled()
		model.yesno.mockRejectedValue(new Error('offline'))
		expect(await chooseScreenOperator(choice, task, model, 'local')).toEqual(reasoning)
	})
	it('bounds a stalled provider and distinguishes cancellation from a timeout', async () => {
		vi.useFakeTimers()
		const model: DecisionModel = {
			...decision({ p: 1 }),
			yesno: () => new Promise(() => {}),
		}
		const slow = chooseScreenOperator(choice, task, model, 'local')
		await vi.advanceTimersByTimeAsync(1500)
		expect(await slow).toEqual(reasoning)
		const controller = new AbortController()
		const cancelled = chooseScreenOperator(choice, task, model, 'subscription', controller.signal)
		controller.abort()
		await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
		expect(vi.getTimerCount()).toBe(0)
	})
})
describe('implicit plan routing', () => {
	const plan = (tier: string) => ({
		entry: PROVIDER_REGISTRY.codex,
		source: { kind: 'session' } as const,
		alternatives: [],
		codex: { accountId: 'acct', origin: 'codex-file' } as const,
		baseUrl: PROVIDER_REGISTRY.codex.defaultBaseUrl,
		apiKey: `h.${Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_plan_type: tier } })).toString('base64url')}.s`,
	})
	const base = {
		activeProvider: 'codex',
		plan: plan('plus'),
		disabled: false,
		declined: () => false,
	}
	it('uses a signed-in paid chat plan only in the absence of another choice', () => {
		expect(computerDecisionConfig(base)).toEqual({
			provider: 'subscription',
			route: 'codex',
		})
		const configured = {
			provider: 'local',
			url: 'http://localhost',
			model: 'small',
		} as const
		expect(computerDecisionConfig({ ...base, configured })).toBe(configured)
		for (const variation of [
			{ disabled: true },
			{ declined: () => true },
			{ plan: undefined },
			{ plan: plan('free') },
			{ plan: { ...base.plan, baseUrl: 'https://example.invalid' } },
			{ plan: { ...base.plan, codex: undefined } },
			{ activeProvider: 'other' },
			{ setting: 'same' },
			{ setting: 'auto' },
			{ setting: 'custom' },
		])
			expect(computerDecisionConfig({ ...base, ...variation })).toBeUndefined()
	})
})
