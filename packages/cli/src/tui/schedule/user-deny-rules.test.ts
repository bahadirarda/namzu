import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { type Sandbox, confirmedJob } from '../../schedule/__tests__/fixtures.js'
import { schedulePaths } from '../../schedule/paths.js'
import { updateJob } from '../../schedule/store/jobs.js'
import { runScheduleCommand } from './host-commands.js'
import { createScheduleToolHost } from './tool-host.js'

/**
 * `NAMZU_HOME` unset: the person's `deny` rules are in `~/.namzu/config.yaml`, and what the
 * terminal app shows before a job is confirmed is held to them.
 */

let sb: Sandbox

beforeEach(() => {
	const root = mkdtempSync(join(tmpdir(), 'namzu-schedule-rules-'))
	const osHome = join(root, 'user')
	const home = join(osHome, '.namzu')
	const project = join(osHome, 'project')
	mkdirSync(home, { recursive: true })
	mkdirSync(project)
	sb = {
		root,
		home,
		osHome,
		project,
		paths: schedulePaths(home),
		cleanup: () => removeTempDir(root),
	}
	writeFileSync(join(home, 'config.yaml'), 'permissions:\n  bash: deny\n')
	vi.stubEnv('HOME', osHome)
	vi.stubEnv('USERPROFILE', osHome)
	vi.stubEnv('NAMZU_HOME', undefined)
})

afterEach(() => {
	vi.unstubAllEnvs()
	sb.cleanup()
})

const script = { body: 'echo status', shell: 'sh' as const }
const permissions = { rules: { bash: 'allow' as const }, unmatched: 'deny' as const }

describe('the person’s deny rules with NAMZU_HOME unset', () => {
	it('refuse a script the model proposes', async () => {
		const host = createScheduleToolHost({
			home: () => sb.home,
			cwd: () => sb.project,
			extraRoots: () => [],
			model: () => undefined,
			config: () => ({}),
			sessionId: () => undefined,
			say: () => undefined,
			ask: async () => ({ kind: 'skip' }),
		})
		await expect(
			host.preview({
				name: 'proposed-script',
				runKind: 'script',
				script,
				when: '0 9 * * *',
				tz: 'UTC',
				permissions,
			}),
		).rejects.toThrow(/script was refused/)
	})

	it('refuse a script at /schedule confirm', async () => {
		const job = confirmedJob(sb, { runKind: 'script', script, permissions })
		updateJob(sb.paths, job.id, job.revision, (current) => ({
			...current,
			state: 'pending-confirmation',
			confirmation: null,
		}))
		const said: string[] = []
		await runScheduleCommand(['confirm', job.name], {
			home: sb.home,
			cwd: sb.project,
			config: {},
			say: (text) => said.push(text),
			ask: async () => ({ kind: 'skip' }),
		})
		expect(said.join('\n')).toMatch(/script was refused/)
	})
})
