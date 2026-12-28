import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { AuthorizationGate, type AuthorizationRule, type ToolDefinition } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
	TOOL_CHANGED_REASON,
	connectorChoiceRules,
	readToolChoices,
	serverIdentity,
	setSkillsChoice,
	setToolChoices,
	toolChoicesPath,
} from './tool-choices.js'

let home: string

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-tool-choices-'))
})

afterEach(() => {
	rmSync(home, { recursive: true, force: true })
})

const SERVER = { url: 'https://issues.example/mcp' }
const at = serverIdentity(SERVER, '/work')

/** The connector's `create_issue`, as the connection built it from what the server offered. */
const tool = {
	name: 'mcp__issues__create_issue',
	metadata: {
		mcpTool: { server: 'issues', name: 'create_issue', fingerprint: 'seen' },
	},
} as unknown as ToolDefinition

/** The rules as a turn has them: the page's block or ask, the person's own, then an always allow. */
function decide(own: readonly AuthorizationRule[] = [], offered = 'seen', mounted = tool.name) {
	const toolDef = { ...tool, name: mounted } as ToolDefinition
	const call = { toolName: mounted, toolInput: {}, toolDef }
	const rules = connectorChoiceRules({
		namzuHome: () => home,
		seen: () => ({ at, hash: offered }),
		elsewhere: () => {
			const { decision, matchedRule } = gate(own).evaluate(call)
			if (decision === 'deny') return 'deny'
			return decision === 'review' && matchedRule !== null ? 'ask' : undefined
		},
	})
	const verdict = gate([rules.tighter, ...own, rules.allow]).evaluate(call)
	const matched = verdict.matchedRule
	const predicate = matched?.type === 'predicate' ? matched : undefined
	return {
		decision: verdict.decision,
		chosen: matched !== null,
		/** Whether a mode that runs without asking may answer the question itself. */
		aModeMayAnswer: predicate?.defaultAsk?.({ ...call, commandDialect: 'sh' }) ?? false,
		reason: predicate?.askReason?.(call) ?? undefined,
	}
}

function gate(rules: readonly AuthorizationRule[]) {
	const quiet = {
		child: () => quiet,
		debug() {},
		info() {},
		warn() {},
		error() {},
	}
	return new AuthorizationGate(
		{
			enabled: true,
			rules: [...rules],
			allowReadOnlyTools: false,
			denyDangerousPatterns: false,
			logDecisions: false,
		},
		quiet as never,
	)
}

const choose = (effect: 'allow' | 'ask' | 'deny', hash = 'seen') =>
	setToolChoices(home, 'issues', at, [{ name: 'create_issue', hash }], effect)

const written = (decision: 'allow' | 'deny' | 'review'): AuthorizationRule => ({
	type: 'predicate',
	description: 'a rule they wrote',
	decide: () => decision,
})

describe('a choice made on a connector’s page', () => {
	it('decides nothing before the person has chosen', () => {
		expect(decide()).toMatchObject({ chosen: false })
	})

	it('runs an always allowed tool without asking, unless their own rules deny it', () => {
		choose('allow')

		expect(decide()).toMatchObject({ decision: 'allow' })
		expect(decide([written('deny')])).toMatchObject({ decision: 'deny' })
	})

	it('says nothing about a tool a plugin mounts for a server with the same name', () => {
		const plugins = 'plug__mcp_issues_create_issue'
		for (const effect of ['allow', 'deny', 'ask'] as const) {
			choose(effect)
			expect(decide([], 'seen', plugins)).toMatchObject({ chosen: false })
		}
	})

	it('refuses a blocked tool whatever their own rules allow', () => {
		choose('deny')

		expect(decide([written('allow')])).toMatchObject({ decision: 'deny' })
	})

	it('asks before a tool they chose to be asked about, and no mode answers for them', () => {
		choose('ask')

		expect(decide([written('allow')])).toMatchObject({
			decision: 'review',
			aModeMayAnswer: false,
		})
		expect(decide([written('deny')])).toMatchObject({ decision: 'deny' })
	})

	it('asks again, saying why, about a tool that changed since it was always allowed', () => {
		choose('allow', 'what it was')

		expect(decide()).toMatchObject({
			decision: 'review',
			reason: TOOL_CHANGED_REASON,
			aModeMayAnswer: true,
		})
	})

	it('asks about a tool the server now offers differently from the one that would run', () => {
		choose('allow')

		expect(decide([], 'offered now')).toMatchObject({ decision: 'review' })
	})

	it('keeps a yes to the server it was said to, and a no to the name', () => {
		const moved = serverIdentity({ url: 'https://elsewhere.example/mcp' }, '/work')
		setSkillsChoice(home, 'docs', at, true)
		setSkillsChoice(home, 'notes', at, false)
		choose('allow')
		const stateAt = (where: string) =>
			readToolChoices(home).stateOf('issues', 'create_issue', {
				at: where,
				hash: 'seen',
			})

		expect(stateAt(at)).toBe('allow')
		expect(stateAt(moved)).toBe('changed')
		expect(readToolChoices(home).skills('docs', moved)).toBe(false)
		expect(readToolChoices(home).skills('notes', moved)).toBe(false)

		choose('deny')
		expect(stateAt(moved)).toBe('deny')
	})

	it('asks about every connector tool while the file cannot be read, and leaves the file alone', () => {
		writeFileSync(toolChoicesPath(home), '{ not json')

		expect(decide([written('allow')])).toMatchObject({ decision: 'review' })
		expect(readToolChoices(home).problem).toContain(toolChoicesPath(home))
		expect(() => choose('allow')).toThrow()
		expect(readFileSync(toolChoicesPath(home), 'utf8')).toBe('{ not json')
	})
})

describe('which server a yes was said to', () => {
	const inFolders = (spec: Parameters<typeof serverIdentity>[0]) =>
		serverIdentity(spec, '/one') === serverIdentity(spec, '/two')

	it('is the same from any folder for an address, a package or a program named in full', () => {
		expect(inFolders(SERVER)).toBe(true)
		expect(inFolders({ command: 'npx', args: ['-y', 'some-server'] })).toBe(true)
		expect(inFolders({ command: 'node', args: ['/opt/server/main.js'] })).toBe(true)
	})

	it('is another server in another folder when the folder decides what runs', () => {
		expect(inFolders({ command: 'node', args: ['server.js'] })).toBe(false)
		expect(inFolders({ command: './bin/server' })).toBe(false)
		expect(inFolders({ command: 'npm', args: ['start'] })).toBe(false)
		expect(inFolders({ command: 'npx', args: ['--no-install', 'some-server'] })).toBe(false)
	})

	it('changes with the command and its arguments', () => {
		const one = serverIdentity({ command: 'npx', args: ['-y', 'some-server'] }, '/work')

		expect(serverIdentity({ command: 'npx', args: ['-y', 'other-server'] }, '/work')).not.toBe(one)
	})
})
