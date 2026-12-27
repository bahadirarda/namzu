/**
 * The goals a desktop host drives, over a real conversation store: what a command
 * changes, what it must not clear without being asked, and when the permission to
 * go on by itself is held.
 */

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionId } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
	type CliSessions,
	closeSessions,
	openSessions,
	startConversation,
} from '../../integrations/sessions/store.js'
import { type DesktopGoalCommandScope, DesktopGoals } from '../desktop-goals.js'

let root: string
let folder: string
let conversations: CliSessions
let sessionId: SessionId
let goals: DesktopGoals

beforeEach(async () => {
	root = mkdtempSync(join(tmpdir(), 'namzu-desktop-goals-'))
	folder = join(root, 'project')
	mkdirSync(folder)
	conversations = await openSessions(folder, { stateRoot: join(root, 'home') })
	sessionId = await startConversation(conversations)
	goals = new DesktopGoals()
})

afterEach(() => {
	closeSessions(conversations)
	rmSync(root, { recursive: true, force: true })
})

const scope = (): DesktopGoalCommandScope => ({
	sessionId,
	conversations,
	config: undefined,
	folder,
})
const change = (action: Parameters<DesktopGoals['change']>[1], text = '') =>
	goals.change(scope(), action, text)

describe('the goal of a desktop conversation', () => {
	it('can be the first thing in a conversation, and goes on by itself', async () => {
		expect(await goals.read(scope())).toEqual({ goal: null })
		const answer = await change('line', 'Make the tests pass')
		expect(answer.goal).toMatchObject({
			objective: 'Make the tests pass',
			phase: 'active',
			continuing: true,
			rounds: 0,
		})
	})

	it('takes several lines as one objective, not as a command', async () => {
		const answer = await change('line', 'pause\nthe build until it is green')
		expect(answer.goal?.objective).toBe('pause\nthe build until it is green')
		expect(answer.goal?.phase).toBe('active')
	})

	it('asks before it replaces an unfinished goal, and changes nothing meanwhile', async () => {
		await change('line', 'First objective')
		const answer = await change('line', 'Second objective')
		expect(answer.confirmReplace).toBe(true)
		expect(answer.goal?.objective).toBe('First objective')
		expect((await change('replace', 'Second objective')).goal?.objective).toBe('Second objective')
	})

	it('keeps the old goal when the replacing words cannot set one', async () => {
		await change('line', 'First objective')
		const answer = await change('replace', 'set')
		expect(answer.refused).toBeTruthy()
		expect((await goals.read(scope())).goal).toMatchObject({
			objective: 'First objective',
			continuing: true,
		})
	})

	it('does not go on after a Stop until it is resumed, and another process never does', async () => {
		await change('line', 'Make the tests pass')
		// Permission to go on is held in the process: a reopened app only finds a saved goal.
		expect((await new DesktopGoals().read(scope())).goal?.continuing).toBe(false)
		expect((await new DesktopGoals().admit(scope())).kind).toBe('none')
		goals.stop(sessionId)
		expect((await goals.read(scope())).goal).toMatchObject({ phase: 'active', continuing: false })
		expect((await goals.admit(scope())).kind).toBe('none')
		expect((await change('resume')).goal?.continuing).toBe(true)
	})

	it('pauses, edits and clears', async () => {
		await change('line', 'Make the tests pass')
		expect((await change('pause')).goal).toMatchObject({ phase: 'paused', continuing: false })
		expect((await change('edit', 'Make all tests pass')).goal?.objective).toBe(
			'Make all tests pass',
		)
		expect((await change('clear')).goal).toBeNull()
	})

	it('admits a turn that a later command or Stop takes back', async () => {
		await change('line', 'Make the tests pass')
		const admission = await goals.admit(scope())
		if (admission.kind !== 'admitted' || admission.round.kind !== 'goal')
			throw new Error('no turn was admitted')
		expect(admission.round.text).toContain('Make the tests pass')
		expect(goals.mayRun(admission.round.goalRound)).toBe(true)
		goals.stop(sessionId)
		expect(goals.mayRun(admission.round.goalRound)).toBe(false)
	})

	it('stops going on when its turn did not finish', async () => {
		await change('line', 'Make the tests pass')
		const admission = await goals.admit(scope())
		if (admission.kind !== 'admitted' || admission.round.kind !== 'goal')
			throw new Error('no turn was admitted')
		await goals.ended(scope(), admission.round.goalRound, {
			completed: false,
			record: undefined,
			tokens: 7,
			costUsd: undefined,
		})
		expect((await goals.read(scope())).goal).toMatchObject({
			continuing: false,
			rounds: 1,
			tokensUsed: 7,
		})
	})
})
