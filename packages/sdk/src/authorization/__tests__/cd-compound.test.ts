import { describe, expect, it } from 'vitest'

import type { AuthorizationGateConfig, AuthorizationRule } from '../../types/authorization/index.js'
import type { ToolDefinition } from '../../types/tool/index.js'
import { NOOP_LOGGER } from '../../utils/log/create-logger.js'
import { askReasonFor } from '../ask-reason.js'
import { cdCompoundReason, cdCompoundWrite } from '../cd-compound.js'
import { AuthorizationGate } from '../gate.js'
import { isReadOnlyCommandLine } from '../readonly-commands.js'

const START = '/work/repo'
const found = (line: string) => cdCompoundWrite(line, 'sh', START)

describe('a cd to another folder followed by something that is not a read', () => {
	it.each([
		['cd packages/b && npm test', 'packages/b', 'npm'],
		['cd packages/b; npm run build', 'packages/b', 'npm'],
		['cd out && rm -r tmp', 'out', 'rm'],
		['cd docs && mkdir x', 'docs', 'mkdir'],
		['cd /elsewhere && pnpm install', '/elsewhere', 'pnpm'],
		['cd docs && echo x > notes.md', 'docs', 'a redirect'],
		['cd docs && ls | tee out.txt', 'docs', 'tee'],
		['cd docs\nnpm test', 'docs', 'npm'],
		['builtin cd docs && npm test', 'docs', 'npm'],
		['command cd docs && npm test', 'docs', 'npm'],
		['pushd docs && npm test', 'docs', 'npm'],
		['(cd docs && npm test)', 'docs', 'npm'],
		['cd docs || npm test', 'docs', 'npm'],
	])('is found: %s', (line, folder, program) => {
		expect(found(line)).toEqual({ folder, program })
	})

	it.each([
		'npm test',
		'cd packages/b && ls',
		'cd packages/b && cat package.json | head -5',
		'cd packages/b && grep -rn foo src',
		'cd . && npm test',
		`cd ${START} && npm test`,
		'npm test && cd packages/b',
		'cd packages/b && ls 2>/dev/null',
		'git -C packages/b status',
	])('is not found: %s', (line) => {
		expect(found(line)).toBeUndefined()
	})

	it('reads a cd in cmd as nothing', () => {
		expect(cdCompoundWrite('cd x && npm test', 'cmd', START)).toBeUndefined()
	})

	it('says the folder, what runs and why in plain words', () => {
		const text = cdCompoundReason({ folder: 'packages/b', program: 'npm' })
		expect(text).toContain('`packages/b`')
		expect(text).toContain('`npm`')
		expect(text).toMatch(/changes where the rest runs/)
		expect(text).toMatch(/workdir/)
		expect(cdCompoundReason({ folder: undefined, program: 'a redirect' })).toMatch(
			/another folder and then writes to a file/,
		)
	})
})

const bash = {
	name: 'bash',
	category: 'shell',
	commandArgument: 'command',
	isReadOnly: () => false,
} as unknown as ToolDefinition

function gate(rules: AuthorizationRule[]): AuthorizationGate {
	return new AuthorizationGate(
		{
			enabled: true,
			rules,
			allowReadOnlyTools: false,
			denyDangerousPatterns: false,
			logDecisions: false,
		} as AuthorizationGateConfig,
		NOOP_LOGGER,
	)
}

const allowNpm: AuthorizationRule = {
	type: 'argument_pattern',
	toolNames: ['bash'],
	argument: 'command',
	pattern: '^npm (test|run build)',
	decision: 'allow',
}

const decide = (g: AuthorizationGate, command: string) =>
	g.evaluate({ toolName: 'bash', toolInput: { command }, toolDef: bash }).decision

describe('an allow rule for one command in a cd line', () => {
	it('still allows the command on its own', () => {
		expect(decide(gate([allowNpm]), 'npm test')).toBe('allow')
		expect(decide(gate([allowNpm]), 'npm test 2>&1 | tail -5')).toBe('allow')
	})

	it('no longer covers it behind a cd to another folder', () => {
		const g = gate([allowNpm])
		expect(decide(g, 'cd packages/b && npm test')).toBe('review')
		expect(decide(g, 'cd packages/b; npm run build')).toBe('review')
	})

	it('still allows a line the pattern matches as a whole', () => {
		const whole: AuthorizationRule = { ...allowNpm, pattern: '^cd packages/b && npm test$' }
		expect(decide(gate([whole]), 'cd packages/b && npm test')).toBe('allow')
	})

	it('does not read a pattern that matches only a part as the whole line', () => {
		const part: AuthorizationRule = { ...allowNpm, pattern: 'npm test' }
		expect(decide(gate([part]), 'cd packages/b && npm test; rm -r x')).toBe('review')
	})

	it('still allows a read after the cd', () => {
		const reads: AuthorizationRule = { ...allowNpm, pattern: '^(ls|npm test)' }
		expect(decide(gate([reads]), 'cd packages/b && ls')).toBe('allow')
	})
})

describe('the reason shown on the prompt', () => {
	const why = (command: string) => askReasonFor({ toolDef: bash, toolInput: { command } })

	it('names the folder and what runs there', () => {
		expect(why('cd packages/b && npm test')).toMatch(/moves to `packages\/b` and then runs `npm`/)
		expect(why('cd docs && echo x > notes.md')).toMatch(/writes to a file/)
	})

	it('keeps the git sentence for cd with git', () => {
		expect(why('cd packages/b && git commit -m x')).toBe(
			'It changes folder and runs git in one line, so git is not read as read-only.',
		)
	})

	it('says nothing for a line without a cd', () => {
		expect(why('npm test')).toBeUndefined()
		expect(why('cd packages/b && ls')).toBeUndefined()
	})

	it('says nothing for a folder named through workdir', () => {
		expect(
			askReasonFor({ toolDef: bash, toolInput: { command: 'npm test', workdir: '/work/repo/b' } }),
		).toBeUndefined()
	})
})

describe('lines without a cd are read as before', () => {
	it.each([
		['ls -la', true],
		['git status', true],
		['cat a.txt | head -3', true],
		['grep -rn foo src', true],
		['cd . && ls', true],
		['cd src && ls', true],
		['npm test', false],
		['rm -rf build', false],
		['echo x > f', false],
		['cd src && git status', false],
	])('read-only %s is %s', (line, expected) => {
		expect(isReadOnlyCommandLine(line, 'bash', { directory: START })).toBe(expected)
	})
})
