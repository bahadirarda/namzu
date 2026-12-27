import { AuthorizationGate, NOOP_LOGGER } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import {
	type PermissionsConfig,
	bindPermissionTableToSource,
	compilePermissions,
} from '../rules.js'

/**
 * The local settings file holds saved "don't ask again" answers beside the rules
 * a person wrote there, and `write_stdin` types a line into a running program.
 * What a rule says about either, asked of the kernel's own gate.
 */

function decide(config: PermissionsConfig, toolName: string, toolInput: unknown) {
	const { rules, diagnostics } = compilePermissions(config)
	expect(diagnostics).toEqual([])
	return new AuthorizationGate(
		{
			enabled: true,
			rules: [...rules],
			allowReadOnlyTools: false,
			denyDangerousPatterns: false,
			logDecisions: false,
		},
		NOOP_LOGGER,
	).evaluate({ toolName, toolInput, toolDef: undefined }).decision
}

/** The editable local file's table, as the loader binds it. */
const local = (table: PermissionsConfig) =>
	bindPermissionTableToSource(table, '/project/.namzu/settings.local.json', true)
/** A table a person wrote in the user or project file. */
const written = (table: PermissionsConfig) =>
	bindPermissionTableToSource(table, '/project/.namzu/settings.json')

describe('a saved allow beside a deny or an ask, in the local file', () => {
	// The more specific pattern is the saved answer's: by specificity alone it would win.
	const table: PermissionsConfig = {
		bash: { 'git push origin main': 'allow', 'git push *': 'deny', '*': 'allow' },
		web_fetch: { 'https://docs.example/a': 'allow', '*': 'ask' },
	}

	it('tries the denial and the question first', () => {
		expect(decide(local(table), 'bash', { command: 'git push origin main' })).toBe('deny')
		expect(decide(local(table), 'web_fetch', { url: 'https://docs.example/a' })).toBe('review')
		expect(decide(local(table), 'bash', { command: 'ls' })).toBe('allow')
	})

	it('leaves a user or project file read by specificity, as before', () => {
		expect(decide(written(table), 'bash', { command: 'git push origin main' })).toBe('allow')
		expect(decide(written(table), 'web_fetch', { url: 'https://docs.example/a' })).toBe('allow')
	})
})

describe('what is typed into a running program', () => {
	const typed = (chars: string) => ({ id: 'job_1', chars })

	it('is allowed only where the pattern covers the whole text', () => {
		const table: PermissionsConfig = { write_stdin: { 'y\n': 'allow' } }
		expect(decide(table, 'write_stdin', typed('y\n'))).toBe('allow')
		expect(decide(table, 'write_stdin', typed('y\nrm -rf build\n'))).toBe('review')
	})

	it('is denied for one command anywhere in the typed line', () => {
		const table: PermissionsConfig = { write_stdin: { 'rm *': 'deny' } }
		expect(decide(table, 'write_stdin', typed('echo ok; rm -rf build\n'))).toBe('deny')
		expect(decide(table, 'write_stdin', typed('echo ok\n'))).toBe('review')
	})
})
