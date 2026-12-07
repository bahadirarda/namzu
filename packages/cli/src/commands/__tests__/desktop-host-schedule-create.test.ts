import { mkdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { preferencesPath, writePreferences } from '../../integrations/providers/preferences.js'
import { type Sandbox, sandbox } from '../../schedule/__tests__/fixtures.js'
import { readHistory } from '../../schedule/store/history.js'
import { listJobs, readJob } from '../../schedule/store/jobs.js'
import { createDesktopScheduleActions } from '../desktop-host-schedule-actions.js'

let sb: Sandbox
let pal = false
let folder: string

beforeEach(() => {
	sb = sandbox()
	pal = false
	hostModel = undefined
	folder = join(sb.osHome, 'work')
	mkdirSync(folder, { recursive: true })
	vi.stubEnv('NAMZU_HOME', sb.home)
	// The task runs on the model Namzu is set to use, so the home needs one.
	writePreferences({ version: 3, providers: [{ id: 'deepseek', model: 'deepseek-chat' }] }, sb.home)
})
afterEach(() => {
	vi.unstubAllEnvs()
	sb.cleanup()
})

let hostModel: string | undefined
const create = (params: unknown) =>
	createDesktopScheduleActions({
		pal: () => pal,
		defaultModel: async () => hostModel,
	}).methods['namzu/schedule/create'](params as Record<string, unknown>)
const good = () => ({
	name: 'morning-briefing',
	prompt: 'Write a short briefing of what needs my attention today.',
	when: '0 8 * * 1-5',
	folder,
	access: 'read-only',
})

describe('namzu/schedule/create', () => {
	it('writes the task waiting for confirmation, so nothing runs before the person reads it', async () => {
		const answer = await create(good())
		expect(answer).toMatchObject({ v: 1, ok: true, name: 'morning-briefing' })
		expect(answer.id).toMatch(/^[0-9a-f-]{36}$/)
		const listed = listJobs(sb.paths).jobs
		expect(listed).toHaveLength(1)
		expect(listed[0]).toMatchObject({ name: 'morning-briefing', state: 'pending-confirmation' })
		expect(listed[0]?.permissions.preset).toBe('read-only')
		expect(readHistory(sb.paths, answer.id as string).map((e) => e.kind)).toContain('job')
	})

	it('keeps the access the person chose', async () => {
		await create({ ...good(), access: 'edit-in-folder' })
		expect(listJobs(sb.paths).jobs[0]?.permissions.preset).toBe('edit-in-folder')
	})

	it("refuses with the engine's own reason, in a line, and creates nothing", async () => {
		for (const [change, text] of [
			[{ when: 'whenever' }, /schedule|whenever/i],
			[{ name: 'Not A Slug' }, /not a job name/],
			[{ folder: '/definitely/not/here' }, /./],
			[{ prompt: '   ' }, /Write what the task should do\./],
			[{ folder: 'relative/path' }, /Choose a folder/],
		] as const) {
			const answer = await create({ ...good(), ...change })
			expect(answer.ok).toBe(false)
			expect(answer.message).toMatch(text)
			expect(answer.message).not.toContain('namzu schedule')
			expect(answer.message).not.toContain('--')
		}
		expect(listJobs(sb.paths).jobs).toHaveLength(0)
	})

	it('uses the service the host is signed in to when the preferences file is empty, and never asks for a flag', async () => {
		unlinkSync(preferencesPath(sb.home))
		const noModel = await create(good())
		expect(noModel.ok).toBe(false)
		expect(noModel.message).not.toContain('--')
		expect(noModel.message).toContain('Sign in to a model service')
		hostModel = 'codex/gpt-5.1-codex'
		const answer = await create(good())
		expect(answer.ok).toBe(true)
		const job = readJob(sb.paths, answer.id as string)
		expect(job?.model).toEqual({ provider: 'codex', model: 'gpt-5.1-codex' })
	})

	it('keeps a model the person chose on the form over the host default, and refuses an unknown service in plain words', async () => {
		hostModel = 'codex/gpt-5.1-codex'
		const chosen = await create({ ...good(), model: 'deepseek/deepseek-chat' })
		expect(readJob(sb.paths, chosen.id as string)?.model).toEqual({
			provider: 'deepseek',
			model: 'deepseek-chat',
		})
		const unknown = await create({ ...good(), name: 'other-task', model: 'nope/x' })
		expect(unknown.ok).toBe(false)
		expect(unknown.message).not.toContain('--')
		await expect(create({ ...good(), model: 5 })).rejects.toThrow('Invalid schedule request.')
	})

	it('refuses a second task with the same name', async () => {
		await create(good())
		expect((await create(good())).ok).toBe(false)
		expect(listJobs(sb.paths).jobs).toHaveLength(1)
	})

	it('takes exactly name, prompt, when, folder and access, and refuses a Pal host', async () => {
		await expect(create(undefined)).rejects.toThrow('Invalid schedule request.')
		await expect(create({ ...good(), extra: 1 })).rejects.toThrow('Invalid schedule request.')
		await expect(create({ ...good(), access: 'everything' })).rejects.toThrow(
			'Invalid schedule request.',
		)
		await expect(create({ ...good(), name: 'x'.repeat(65) })).rejects.toThrow(
			'Invalid schedule request.',
		)
		pal = true
		await expect(create(good())).rejects.toThrow('Pals do not change')
		expect(listJobs(sb.paths).jobs).toHaveLength(0)
	})
})
