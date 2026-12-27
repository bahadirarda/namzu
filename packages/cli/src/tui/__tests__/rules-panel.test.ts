/**
 * The list `/permissions rules` opens: rules of every file with their file, deleting one after a
 * question, adding one to the chosen file, and the change holding in the running session.
 */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AuthorizationGate, NOOP_LOGGER } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { loadConfigWithProvenance } from '../../config/load.js'
import { userConfigPath } from '../../config/user-config.js'
import { createLivePermissionRules } from '../../permissions/live-rules.js'
import { permissionLayersOf } from '../../permissions/rules.js'
import type { Panel, PanelHost } from '../panel.js'
import { type RulesEnv, openRules } from '../rules-panel.js'

let cwd: string
let live: ReturnType<typeof createLivePermissionRules>
let panel: Panel | null
let question: Parameters<PanelHost['ask']>[0] | undefined
let said: string[]

const userFile = () => userConfigPath()
const projectFile = () => join(cwd, '.namzu', 'settings.json')
const read = (file: string) => {
	try {
		return readFileSync(file, 'utf8')
	} catch {
		return ''
	}
}

beforeEach(() => {
	cwd = mkdtempSync(join(tmpdir(), 'namzu-rules-panel-'))
	mkdirSync(join(cwd, '.namzu'))
	writeFileSync(userFile(), '# mine\ntui:\n  recap: false\npermissions:\n  write: deny\n')
	writeFileSync(projectFile(), '{"permissions":{"read":"allow"}}')
	const { config } = loadConfigWithProvenance({
		cwd,
		managedPath: join(cwd, 'managed.json'),
	})
	live = createLivePermissionRules({
		cwd,
		layers: permissionLayersOf(config),
		trusted: () => true,
	})
	panel = null
	question = undefined
	said = []
})
afterEach(() => {
	writeFileSync(userFile(), '')
	removeTempDir(cwd)
})

const host: PanelHost = {
	say: (text) => said.push(text),
	show: (next) => {
		panel = next
	},
	ask: (next) => {
		panel = null
		question = next
	},
}
const env = (): RulesEnv => ({
	cwd,
	trusted: () => true,
	remembered: () => ({}),
	forget: () => false,
	reload: live.reload,
})
const decide = (toolName: string) =>
	new AuthorizationGate(
		{
			enabled: true,
			rules: live.rules,
			allowReadOnlyTools: false,
			denyDangerousPatterns: false,
			logDecisions: false,
		},
		NOOP_LOGGER,
	).evaluate({ toolName, toolInput: { path: 'safe.txt' }, toolDef: undefined }).decision
const rows = () => panel?.options.map((o) => `${o.label} | ${o.description}`) ?? []
const chooseRow = (label: string) => {
	const index = panel?.options.findIndex((o) => o.label.startsWith(label)) ?? -1
	expect(index, rows().join('\n')).toBeGreaterThanOrEqual(0)
	panel?.choose(panel.values[index] as string)
}

it('lists each rule with its effect and file, and searches by both', () => {
	openRules(host, env())
	expect(rows()).toEqual([
		'Add a rule | Allow, ask or deny, then the file to save it in',
		'read | Allowed without asking · this project',
		'write | Never allowed · your user settings',
	])
	expect(panel?.searchable).toBe(true)
	expect(panel?.options[2]?.searchText).toContain('deny')
})

it('deletes a user rule only after yes, keeps the rest of the file, and lifts it at once', () => {
	expect(decide('write')).toBe('deny')
	openRules(host, env())
	chooseRow('write')
	expect(panel?.title).toBe('Delete this deny rule?')
	chooseRow('No')
	expect(read(userFile())).toContain('write: deny')

	chooseRow('write')
	chooseRow('Yes')
	expect(read(userFile())).not.toContain('write')
	expect(read(userFile())).toContain('# mine')
	expect(decide('write')).not.toBe('deny')
	expect(said.join('\n')).toContain(
		'Removed write from your user settings. Applied to later calls.',
	)
	expect(rows().join('\n')).not.toContain('write |')
})

it('takes a project allow out of the shared file, so the next call is no longer allowed', () => {
	expect(decide('read')).toBe('allow')
	openRules(host, env())
	chooseRow('read')
	chooseRow('Yes')
	expect(read(projectFile())).not.toContain('read')
	expect(decide('read')).not.toBe('allow')
})

it.each([
	['Project, local', () => join(cwd, '.namzu', 'settings.local.json')],
	['User', userFile],
	['Project', projectFile],
])('adds a rule to %s, the local file first in the list', (where, file) => {
	openRules(host, env())
	chooseRow('Add a rule')
	chooseRow('Deny')
	question?.answer('Edit')
	expect(panel?.title).toBe('Where should this rule be saved?')
	expect(panel?.options[0]?.label).toBe('Project, local')
	const index = panel?.options.findIndex((o) => o.label === where) as number
	panel?.choose(panel.values[index] as string)
	expect(read(file())).toMatch(/edit/i)
	expect(decide('edit')).toBe('deny')
	expect(rows().join('\n')).toContain('Never allowed')
})

it('leaves an administrator rule where it is and says why', () => {
	const managed = join(cwd, 'managed.json')
	writeFileSync(managed, '{"permissions":{"bash":"deny"}}')
	openRules(host, { ...env(), managedPath: managed })
	const row = panel?.options.find((o) => o.label === 'bash')
	expect(row?.description).toBe('Never allowed · managed settings')
	expect(row?.selectedDescription).toBe('Set by your administrator, so it cannot be changed here.')
	const shown = panel
	chooseRow('bash')
	// No question is asked and nothing is written.
	expect(panel).toBe(shown)
	expect(read(managed)).toBe('{"permissions":{"bash":"deny"}}')
})

it('deletes only the listed rule when another file or effect names the same tool', () => {
	mkdirSync(join(cwd, '.namzu'), { recursive: true })
	writeFileSync(join(cwd, '.namzu', 'settings.local.json'), '{"permissions":{"write":"allow"}}')
	writeFileSync(join(cwd, 'namzu.config.local.json'), '{"permissions":{"write":"deny"}}')
	openRules(host, env())
	const index = rows().findIndex(
		(row) => row === 'write | Allowed without asking · this project, local',
	)
	expect(index, rows().join('\n')).toBeGreaterThan(0)
	panel?.choose(panel.values[index] as string)
	panel?.choose('yes')
	expect(read(join(cwd, 'namzu.config.local.json'))).toContain('"deny"')
	expect(read(join(cwd, '.namzu', 'settings.local.json'))).not.toContain('allow')
})

it('deletes a rule written in a list however it is spelled, and keeps what is written beside the rest', () => {
	writeFileSync(
		userFile(),
		['permissions:', '  allow:', '    - Bash(git status:*)', '    - Read # wanted', ''].join('\n'),
	)
	openRules(host, env())
	chooseRow('bash(git status *)')
	panel?.choose('yes')
	expect(said.at(-1)).toContain('Removed')
	expect(read(userFile())).not.toContain('git status')
	expect(read(userFile())).toContain('- Read # wanted')
})

it('refuses a rule named like a list or setting of the table, which it would write over', () => {
	writeFileSync(userFile(), 'permissions:\n  deny:\n    - write\n')
	openRules(host, env())
	chooseRow('Add a rule')
	panel?.choose('allow')
	question?.answer('deny')
	panel?.choose('user')
	expect(said.at(-1)).toContain('not a tool')
	expect(read(userFile())).toBe('permissions:\n  deny:\n    - write\n')
})

it('leaves a stricter rule in place, and writes nothing the next start could not read', () => {
	const add = (effect: string, rule: string, where: string) => {
		openRules(host, env())
		chooseRow('Add a rule')
		panel?.choose(effect)
		question?.answer(rule)
		panel?.choose(where)
	}
	const before = read(userFile())
	add('allow', 'write', 'user')
	expect(said.at(-1)).toContain('stricter')
	expect(read(userFile())).toBe(before)
	add('allow', 'WebFetch(*example.org:8080)', 'user')
	expect(said.at(-1)).toContain('not saved')
	expect(read(userFile())).toBe(before)
})

it('deletes the spelling the row shows when two say the same', () => {
	writeFileSync(
		userFile(),
		'permissions:\n  bash:\n    "git status *": allow\n    "git status:*": allow\n',
	)
	openRules(host, env())
	chooseRow('bash(git status:*)')
	panel?.choose('yes')
	expect(read(userFile())).not.toContain('git status:*')
	expect(read(userFile())).toContain('git status *')
})

it('names the file when two shared files hold the same rule, and reads past a key a project may not set', () => {
	writeFileSync(join(cwd, 'namzu.config.json'), '{"model":"a/b","permissions":{"read":"allow"}}')
	openRules(host, env())
	expect(rows()).toContain('read | Allowed without asking · this project (namzu.config.json)')
	expect(rows()).toContain('read | Allowed without asking · this project (settings.json)')
})

it('does not edit a table that another key shares by a YAML alias', () => {
	const written = 'permissions:\n  bash: &shell\n    "rm *": deny\n  powershell: *shell\n'
	writeFileSync(userFile(), written)
	openRules(host, env())
	chooseRow('bash(rm *)')
	panel?.choose('yes')
	expect(said.at(-1)).toContain('anchors')
	expect(read(userFile())).toBe(written)
})

it('deletes a hand-written rule whose pattern holds parentheses', () => {
	writeFileSync(userFile(), 'permissions:\n  deny:\n    - Bash(echo \\(hi\\))\n    - write\n')
	openRules(host, env())
	chooseRow('bash(echo (hi))')
	panel?.choose('yes')
	expect(said.at(-1)).toContain('Removed')
	expect(read(userFile())).not.toContain('echo')
	expect(read(userFile())).toContain('- write')
})

it('leaves the file as it was written when an addition is refused', () => {
	const written = 'permissions: {write: deny}\n'
	writeFileSync(userFile(), written)
	openRules(host, env())
	chooseRow('Add a rule')
	panel?.choose('allow')
	question?.answer('write')
	panel?.choose('user')
	expect(read(userFile())).toBe(written)
})
