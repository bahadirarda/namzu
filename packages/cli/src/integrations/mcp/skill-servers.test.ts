import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { QuestionAnswer, UserQuestion } from '../../tui/agent.js'
import {
	type SkillServer,
	missingSkillServers,
	offerSkillServers,
	skillServers,
} from './skill-servers.js'
import { readUserMcpServers } from './user-config.js'

let root: string
let cwd: string

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-skill-servers-'))
	cwd = join(root, 'project')
	mkdirSync(cwd)
	mkdirSync(join(root, 'home'))
	vi.stubEnv('NAMZU_HOME', join(root, 'home'))
})

afterEach(() => {
	vi.unstubAllEnvs()
	rmSync(root, { recursive: true, force: true })
})

/** A skill whose `agents/openai.yaml` lists these tool dependencies. */
function skill(...tools: Record<string, unknown>[]): string {
	const folder = join(root, 'skill')
	mkdirSync(join(folder, 'agents'), { recursive: true })
	// JSON is YAML.
	writeFileSync(join(folder, 'agents', 'openai.yaml'), JSON.stringify({ dependencies: { tools } }))
	return join(folder, 'SKILL.md')
}

const remote = (value: string, url = `https://${value}.example/mcp`) => ({
	type: 'mcp',
	value,
	url,
})

const program = (value: string): SkillServer => ({
	name: value,
	target: { command: `${value}-server` },
})

describe('the connectors a skill lists', () => {
	it('are those it says enough about to connect', () => {
		const path = skill(
			remote('issues'),
			{ type: 'mcp', value: 'local', transport: 'stdio', command: 'local-server' },
			remote('plain', 'http://plain.example/mcp'),
			remote('with-password', 'https://me:secret@issues.example/mcp'),
			{ type: 'mcp', value: 'arguments', transport: 'stdio', command: 'x', args: ['y'] },
			{ type: 'other', value: 'not-a-server', url: 'https://other.example/' },
		)

		expect(skillServers(path)).toEqual([
			{ name: 'issues', target: { url: 'https://issues.example/mcp' } },
			{ name: 'local', target: { command: 'local-server' } },
		])
		expect(skillServers(join(root, 'nothing', 'SKILL.md'))).toEqual([])
	})

	it('are offered only while nothing holds them and the person has not passed them over', () => {
		const path = skill(remote('issues'), remote('docs'), remote('mail'), remote('drive'))

		const missing = missingSkillServers({
			skillPath: path,
			cwd,
			held: {
				issues: { command: 'another' },
				'docs-by-another-name': { url: 'https://docs.example/mcp' },
			},
			passed: new Set(['url:https://mail.example/mcp']),
		})

		expect(missing.map((server) => server.name)).toEqual(['drive'])
	})
})

describe('the offer to install them', () => {
	const answer = (id: string): QuestionAnswer => ({ kind: 'answer', selectedOptionIds: [id] })

	function offer(missing: readonly SkillServer[], ...answers: QuestionAnswer[]) {
		const questions: UserQuestion[] = []
		const retried = vi.fn(async () => undefined)
		const passed = new Set<string>()
		const done = offerSkillServers({
			missing,
			cwd,
			passed,
			ask: async (question) => {
				questions.push(question)
				return answers.shift() ?? answer('continue')
			},
			session: { retryMcpServer: retried } as never,
			signal: new AbortController().signal,
		})
		return { done, questions, retried, passed }
	}

	const installed = () => readUserMcpServers().map((server) => server.name)

	it('writes what the person says yes to into their settings and takes it up', async () => {
		const run = offer([program('issues')], answer('install'))
		await run.done

		expect(installed()).toEqual(['issues'])
		expect(run.retried).toHaveBeenCalledWith('issues', { command: 'issues-server' }, true)
	})

	it('installs nothing and does not ask again after "continue"', async () => {
		const run = offer([program('issues')], answer('continue'))
		await run.done

		expect(installed()).toEqual([])
		expect([...run.passed]).toEqual(['stdio:issues-server'])
	})

	const command = (name: string) => `${name}-${'x'.repeat(900)}`
	const long = (name: string): SkillServer => ({ name, target: { command: command(name) } })

	it('asks in as many questions as hold every whole command', async () => {
		const run = offer([long('a'), long('b'), long('c')], answer('continue'), answer('continue'))
		await run.done

		expect(run.questions).toHaveLength(2)
		for (const { question } of run.questions) expect(question.length).toBeLessThanOrEqual(2_000)
		for (const server of ['a', 'b', 'c'])
			expect(run.questions.map((q) => q.question).join()).toContain(command(server))
	})

	it('asks nothing further once a question is put away', async () => {
		const run = offer([long('a'), long('b'), long('c')], { kind: 'abort' })
		await run.done

		expect(run.questions).toHaveLength(1)
		expect(run.passed.size).toBe(2)
		expect(installed()).toEqual([])
	})
})
