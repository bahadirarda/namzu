import { describe, expect, it } from 'vitest'
import {
	readDecisionModel,
	readDecisionSetupCheck,
	readDecisionSetupStart,
} from './decision-model-protocol.js'

const POINTS = { notify: 'off', memory: 'off', skill: 'off', pick: 'off', goal: 'off' }

describe('the setup recipe on the read', () => {
	it('keeps a well-formed recipe id and drops anything else', () => {
		const read = (setupRecipe: unknown) =>
			readDecisionModel({ place: 'off', points: POINTS, switchedOff: false, setupRecipe })
		expect(read('decision-local')?.setupRecipe).toBe('decision-local')
		expect(read(undefined)?.setupRecipe).toBeUndefined()
		expect(read('Not A Recipe!')?.setupRecipe).toBeUndefined()
		expect(read(7)?.setupRecipe).toBeUndefined()
		expect(read('x'.repeat(200))?.setupRecipe).toBeUndefined()
	})
})

describe('the prepared conversation from the engine', () => {
	const start = {
		job: 'engine-job',
		recipe: 'decision-local',
		title: 'Set up the local decision model',
		message: 'Rules: ask me before every command.',
		permissionMode: 'prompt',
		workingLine: 'Setting up in a conversation…',
		model: { id: 'kev-4b', label: 'Kev 4B' },
		idleGraceMs: 45_000,
		maxWatchMs: 1_800_000,
	}
	it('reads the shape it expects', () => {
		expect(readDecisionSetupStart(start)).toEqual(start)
	})
	it('never reads a mode other than ask-first, and drops an answer that lacks a part', () => {
		for (const mode of ['bypass', 'auto', 'accept-edits', 'classify', undefined, 7])
			expect(readDecisionSetupStart({ ...start, permissionMode: mode })).toBeNull()
		expect(readDecisionSetupStart({ ...start, message: '' })).toBeNull()
		expect(readDecisionSetupStart({ ...start, model: {} })).toBeNull()
		// The watch limits come from the engine: an answer without them is not used.
		expect(readDecisionSetupStart({ ...start, idleGraceMs: undefined })).toBeNull()
		expect(readDecisionSetupStart({ ...start, maxWatchMs: 0 })).toBeNull()
		expect(readDecisionSetupStart(null)).toBeNull()
	})
})

describe('the setup check from the engine', () => {
	it('reads a known state with its line, and takes anything else for waiting', () => {
		expect(readDecisionSetupCheck({ state: 'ready', ok: true, text: 'Ready.' })).toEqual({
			state: 'ready',
			ok: true,
			text: 'Ready.',
		})
		expect(
			readDecisionSetupCheck({ state: 'failed', ok: false, text: 'Setup did not finish.' }),
		).toMatchObject({
			state: 'failed',
			ok: false,
		})
		expect(
			readDecisionSetupCheck({
				state: 'found',
				ok: true,
				text: 'Found Kev 4B on this computer. Use it?',
			}),
		).toEqual({ state: 'found', ok: true, text: 'Found Kev 4B on this computer. Use it?' })
		expect(readDecisionSetupCheck({ state: 'whatever' }).state).toBe('waiting')
		expect(readDecisionSetupCheck(null).state).toBe('waiting')
	})
})
