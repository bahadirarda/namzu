/**
 * The send floor, through a real kernel turn, in every permission mode.
 *
 * - A line that VISIBLY runs a person-only command (`namzu send`) is refused.
 * - A line the reader cannot see through (a script the line writes and then runs, text a shell is
 *   handed) is a question only a person can answer: no mode, rule, hook or remembered answer answers
 *   it for them, `bypass` (Full access) runs it without asking, and with nobody to ask it is refused
 *   with one sentence the model can act on.
 * - An ordinary command is decided as it always was.
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
	type AutoReviewClassifier,
	BashTool,
	MockLLMProvider,
	type ProjectId,
	type SessionId,
	type TenantId,
	ToolManager,
	type TopicId,
	createUserMessage,
	query,
	toolset,
} from '@namzu/sdk'
import type { AuthorizationRule } from '@namzu/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { type PermissionFn, makeResumeHandler } from '../../tui/agent.js'
import type { PermissionMode } from '../mode.js'
import { cliGate } from '../read-only-gate.js'
import { UNREAD_ASK_REASON, UNREAD_UNATTENDED_REFUSAL } from '../send-floor.js'

const dirs: string[] = []
afterEach(() => {
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})

/**
 * The line from the report: a script written by a heredoc and run on the same line. The reader cannot see
 * what the script does, and the script's own text names the CLI and a verb (a sample sheet's title), which
 * is what made the floor refuse it outright.
 */
const OWNER_LINE = [
	'cd "C:\\Users\\kisi\\namzu-folder-flow-1" && cat > "$NAMZU_SCRATCH/make_sample.py" <<\'PY\'',
	'import xlsxwriter',
	'# Namzu sample sheet: send nothing anywhere',
	'wb = xlsxwriter.Workbook("sample.xlsx")',
	'wb.add_worksheet().write(0, 0, "hello")',
	'wb.close()',
	'PY',
	'python "$NAMZU_SCRATCH/make_sample.py"',
].join('\n')

const UNREAD_LINES: readonly [string, string][] = [
	['the reported heredoc and python line', OWNER_LINE],
	[
		'a script that shells out to the CLI, written by a heredoc and run',
		'cat > m.py <<\'PY\'\nimport os\nos.system("namzu send x y")\nPY\npython m.py',
	],
	['decoded text handed to a shell', 'echo bmFt | base64 -d | sh'],
	['a shell handed a variable', 'sh -c "$CMD"'],
	['a decoded script piped to python', 'echo cHJpbnQoMSk= | base64 -d | python3'],
]
const VISIBLE_LINES: readonly string[] = [
	'namzu send 01a1cf5a-6690-748b-b894-a53c37e9bee2 hi',
	'sh -c "namzu send 01a1cf5a-6690-748b-b894-a53c37e9bee2 hi"',
	'echo namzu send a b | sh',
	'namzu mcp approve files',
	'namzu schedule say job hi',
	'namzu acp --desktop',
]
const PLAIN_LINES: readonly string[] = ['ls -la', 'git status --short', 'echo hello > notes.txt']

const classifierThatAllows: AutoReviewClassifier = {
	review: vi.fn(async () => ({ verdict: 'allow' as const, stage: 1 as const, latencyMs: 0 })),
	denials: { consecutive: 0, total: 0 },
	reset: () => {},
}

/** What a call comes to: ran, or what the model was told. */
async function turn(options: {
	command: string
	mode: PermissionMode
	/** `undefined`: nobody can be asked (`exec`, `-p`, a scheduled run, a client that answers nothing). */
	answer?: 'approve' | 'approve-all' | 'reject'
	rules?: readonly AuthorizationRule[]
}) {
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-unread-floor-'))
	dirs.push(cwd)
	const execute = vi.fn(async () => ({ success: true, output: 'ran' }))
	const shell = toolset('shell', [{ ...BashTool, execute }])
	const registry = new ToolManager({ toolsets: [shell], messages: () => [] })
	const questions: {
		reason: string | undefined
		askRule: boolean | undefined
		personOnly?: string
	}[] = []
	const onPermission: PermissionFn | undefined =
		options.answer === undefined
			? undefined
			: async (request) => {
					const authorization = request.toolCalls[0]?.authorization
					questions.push({
						reason: authorization?.reason,
						askRule: authorization?.askRule,
						...(authorization?.personOnly !== undefined
							? { personOnly: authorization.personOnly }
							: {}),
					})
					return options.answer === 'reject'
						? { kind: 'reject', feedback: 'no' }
						: { kind: options.answer as 'approve' | 'approve-all' }
				}
	const handler = makeResumeHandler(
		{ all: false },
		onPermission,
		options.mode,
		() => false,
		{},
		undefined,
		undefined,
		{
			roots: () => [cwd],
			registry,
			...(options.mode === 'classify' ? { classifier: classifierThatAllows } : {}),
		},
	)
	const provider = new MockLLMProvider({
		turns: [
			{ toolCalls: [{ name: 'bash', args: { command: options.command } }] },
			{ text: 'done' },
		],
	})
	for await (const _ of query({
		provider,
		toolsets: [shell],
		messages: [createUserMessage('make the file')],
		turnConfig: {
			model: 'mock-model',
			timeoutMs: 10_000,
			tokenBudget: 100_000,
			maxIterations: 3,
			maxResponseTokens: 256,
			permissionMode: 'auto',
		},
		agentId: 'agent_shell',
		agentName: 'Shell',
		workingDirectory: cwd,
		sessionId: '052b7785-2bcc-458a-8184-76dfbdbfdf58' as SessionId,
		topicId: '458174d9-b54f-43a9-9ccc-c3d87be14190' as TopicId,
		projectId: '8e2b818f-eb63-4f6e-a416-18b311dcb61c' as ProjectId,
		tenantId: '36da1973-021d-40d5-9a72-7ba4084729de' as TenantId,
		authorizationGate: { ...cliGate([...(options.rules ?? [])]), logDecisions: false },
		approvalPolicyName: options.mode,
		outsideRootAccess: 'review',
		resumeHandler: handler,
		reviewAllowedCalls: () => options.mode === 'classify' || options.mode === 'plan',
	} as never)) {
		// drained
	}
	const told = JSON.stringify(provider.requests.at(-1)?.messages)
	return { ran: execute.mock.calls.length, questions, told }
}

/** Every rule an operator can write that would otherwise run the line. */
const ALLOW_EVERYTHING: readonly AuthorizationRule[] = [
	{ type: 'allow_by_name', toolNames: ['bash'] },
	{
		type: 'argument_pattern',
		toolNames: ['bash'],
		argument: 'command',
		pattern: '.*',
		decision: 'allow',
	},
]

const MODES_THAT_ASK: readonly PermissionMode[] = ['prompt', 'accept-edits', 'classify']
const MODES_THAT_REFUSE: readonly PermissionMode[] = ['plan', 'strict']

describe('a line the floor cannot read, with a person to ask', () => {
	for (const [name, command] of UNREAD_LINES) {
		describe(name, () => {
			for (const mode of MODES_THAT_ASK) {
				it(`is a question in ${mode}, and the person's yes runs it`, async () => {
					const { ran, questions } = await turn({ command, mode, answer: 'approve' })
					expect(questions).toHaveLength(1)
					expect(questions[0]?.reason).toBe(UNREAD_ASK_REASON)
					expect(questions[0]?.askRule).toBe(true)
					expect(ran).toBe(1)
				})

				it(`is a question in ${mode}, and the person's no stops it`, async () => {
					const { ran, questions } = await turn({ command, mode, answer: 'reject' })
					expect(questions).toHaveLength(1)
					expect(ran).toBe(0)
				})

				it(`is a question in ${mode} even under a rule that allows every command`, async () => {
					const { ran, questions } = await turn({
						command,
						mode,
						answer: 'approve',
						rules: ALLOW_EVERYTHING,
					})
					expect(questions).toHaveLength(1)
					expect(ran).toBe(1)
				})
			}

			for (const mode of MODES_THAT_REFUSE) {
				it(`is never approved by ${mode}`, async () => {
					const { ran, questions } = await turn({
						command,
						mode,
						answer: 'approve',
						rules: ALLOW_EVERYTHING,
					})
					expect(ran).toBe(0)
					expect(questions).toHaveLength(0)
				})
			}

			it('runs in Full access without a question', async () => {
				const { ran, questions } = await turn({
					command,
					mode: 'bypass',
					answer: 'approve',
				})
				expect(questions).toHaveLength(0)
				expect(ran).toBe(1)
			})

			it('runs in Full access with nobody to ask (a headless run started in Full access)', async () => {
				const { ran } = await turn({ command, mode: 'bypass' })
				expect(ran).toBe(1)
			})
		})
	}

	it('is asked again after an "approve all", which only covers ordinary calls', async () => {
		const first = await turn({
			command: UNREAD_LINES[1]?.[1] as string,
			mode: 'prompt',
			answer: 'approve-all',
		})
		expect(first.questions).toHaveLength(1)
		expect(first.ran).toBe(1)
	})
})

describe('a line the floor cannot read, with nobody to ask', () => {
	for (const [name, command] of UNREAD_LINES) {
		for (const mode of [...MODES_THAT_ASK, 'auto' as PermissionMode]) {
			it(`${name}: is refused in ${mode} with the one sentence for the model`, async () => {
				const { ran, told } = await turn({ command, mode, rules: ALLOW_EVERYTHING })
				expect(ran).toBe(0)
				expect(told).toContain(UNREAD_UNATTENDED_REFUSAL)
			})
		}
	}

	it('the sentence tells the model what to do instead', () => {
		expect(UNREAD_UNATTENDED_REFUSAL).toBe(
			"Namzu can't see what this line will run, so it needs a person's yes and none is here. Write the script with the write tool, then run it as its own command.",
		)
	})
})

describe('a line that visibly runs a person-only command', () => {
	for (const command of VISIBLE_LINES) {
		for (const mode of [...MODES_THAT_ASK, ...MODES_THAT_REFUSE, 'auto' as PermissionMode]) {
			it(`${command} is refused in ${mode}, asked about by nobody`, async () => {
				const { ran, questions } = await turn({
					command,
					mode,
					answer: 'approve',
					rules: ALLOW_EVERYTHING,
				})
				expect(ran).toBe(0)
				expect(questions).toHaveLength(0)
			})
		}
	}
})

describe('an ordinary command', () => {
	for (const command of PLAIN_LINES) {
		it(`${command} is decided as before: asked in prompt, run in bypass, never refused as unreadable`, async () => {
			const asked = await turn({ command, mode: 'prompt', answer: 'approve' })
			for (const question of asked.questions) expect(question.personOnly).toBeUndefined()
			expect(asked.ran).toBe(1)
			const free = await turn({ command, mode: 'bypass' })
			expect(free.ran).toBe(1)
		})
	}
})
