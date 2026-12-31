/**
 * The assembled prompts, read the way a model reads them.
 *
 * Three mistakes cost a turn each and are invisible in a diff: a sentence that
 * points at a tool that is not mounted (the identity once told the model to
 * confirm work "with a real shell like `bash.run`"), a prompt that names some
 * other product, and wording that tells the person to start over. This test
 * assembles the prompt of the main session, of plan mode and of a delegated
 * sub-agent from the same pieces the runtime joins, and checks all three.
 */

import * as sdk from '@namzu/sdk'
import { createRuntimeContextMessage, createUserMessage } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import { COMPUTER_BAR_PROMPT } from '../../integrations/computer-use/operator.js'
import { liveVoiceInstructions } from '../../integrations/computer-use/screen-voice.js'
import { CONVERSATION_EVIDENCE_GUIDANCE } from '../../integrations/sessions/conversation-search.js'
import { subagentParentFixture } from '../../integrations/subagents/__fixtures__/parent.js'
import {
	EXPLORE_PROMPT,
	PLAN_PROMPT,
	SUBAGENT_PROMPT,
	createSubagentRuntime,
} from '../../integrations/subagents/runtime.js'
import { WORKFLOW_TOOL_NAME } from '../../integrations/workflows/offering.js'
import { composeMemoryGuidance } from '../../memory/typed.js'
import { EXIT_PLAN_MODE_TOOL_NAME } from '../../plan/approval.js'
import { hypermodeReminders } from '../../reminders/hypermode.js'
import { modeReminders } from '../../reminders/mode.js'
import { planModeReminders } from '../../reminders/plan-mode.js'
import { DEFERRED_TOOL_GUIDANCE } from '../../tui/agent.js'
import {
	NAMZU_CHILD_WORKING_DOCTRINE,
	NAMZU_PLAN_FILE_DOCTRINE,
	NAMZU_PLAN_MODE_DOCTRINE,
	NAMZU_WORKING_DOCTRINE,
} from '../doctrine.js'
import { type EnvironmentFacts, composeEnvironmentPrompt } from '../environment.js'
import { composeFilePlacementGuidance } from '../file-placement.js'
import { AGENT_LAUNCH_TOOL, FOREGROUND_BASH_DESCRIPTION, NAMZU_IDENTITY } from '../identity.js'
import { composeSessionSystemPrompt, replyRules, sessionPromptInput } from '../system-prompt.js'

/** Every builtin tool the SDK ships, by the name the model calls it. */
function sdkToolNames(): Set<string> {
	const names = new Set<string>()
	for (const value of Object.values(sdk as Record<string, unknown>)) {
		if (typeof value !== 'object' || value === null) continue
		const tool = value as { name?: unknown; execute?: unknown }
		if (typeof tool.name === 'string' && typeof tool.execute === 'function') names.add(tool.name)
	}
	return names
}

/**
 * Tools the CLI mounts that the SDK does not ship, and the other tool-shaped
 * words the prompts use on purpose: tool-call parameters, an A2A method name
 * and a few commands. A word added here is a decision that it is not a tool.
 */
const NOT_A_SDK_TOOL = new Set<string>([
	AGENT_LAUNCH_TOOL,
	WORKFLOW_TOOL_NAME,
	EXIT_PLAN_MODE_TOOL_NAME,
	'ask_user_question',
	'task_create',
	'task_update',
	'todo_write',
	'search_tools',
	'save_memory',
	'search_memory',
	'computer_use',
	'agent_task_list',
	'stop_task',
	// parameters and methods
	'run_id',
	'tasks/send',
	'dangerously_disable_sandbox',
	'run_in_background',
	'subagent_type',
	'window_id',
	'wslpath',
	'user.name',
	'user.email',
	'cmd.exe',
	'powershell.exe',
	'explorer.exe',
])

const TOOL_SHAPED = /^[a-z][a-z0-9]*([_.][a-z0-9]+)+$/

const FACTS: EnvironmentFacts = {
	today: '2026-10-26',
	branch: 'main',
	isRepository: true,
}

function environments(): readonly string[] {
	return [
		composeEnvironmentPrompt(FACTS),
		composeEnvironmentPrompt({
			...FACTS,
			boundary: { escape: 'ask', interactive: true },
		}),
		composeEnvironmentPrompt({
			...FACTS,
			boundary: { escape: 'refused', interactive: false },
		}),
		composeEnvironmentPrompt({
			...FACTS,
			boundary: {
				sandbox: {
					environment: 'linux-bwrap',
					enforced: ['filesystem', 'network'],
				},
				escape: 'ask',
				interactive: true,
			},
			wsl: { distro: 'Ubuntu', interop: true, drives: ['/mnt/c'] },
		}),
	]
}

/** The assembled main prompt with the largest environment block, in characters. */
// 16,050: the rule to load a listed tool as the next step when it matches added about 150 to the earlier 15,900 (which the rule to wait for an event and never cap a wait for a person had raised by about 360 from 15,500).
// 16,700: the three git habits (hooks and signing, files staged by name, multi-line text on standard input) added about 610 to the earlier 16,050.
// 16,750: the reporting rules asking for the failing line and `path:line` only when the person asks about code added about 50.
// 17,650: the identity naming what the person gets and the talking block added about 850.
const MAIN_CEILING = 17_650

const join = (parts: readonly string[]): string => parts.join('\n\n')

/** The rule that what was opened for the work is closed afterwards, by its first words. */
const PUT_AWAY = /Close what you opened only for your own work/g

function assembled(): ReadonlyArray<readonly [string, string]> {
	const common = [
		NAMZU_IDENTITY,
		NAMZU_WORKING_DOCTRINE,
		replyRules(),
		// Not part of the prompt: it arrives as a reminder once content has left the context.
		CONVERSATION_EVIDENCE_GUIDANCE,
		DEFERRED_TOOL_GUIDANCE,
	]
	const out: Array<readonly [string, string]> = []
	for (const [i, env] of environments().entries()) {
		out.push([`main ${i}`, join([...common, env])])
		out.push([`plan (file) ${i}`, join([...common, NAMZU_PLAN_FILE_DOCTRINE, env])])
		out.push([`plan (reply) ${i}`, join([...common, NAMZU_PLAN_MODE_DOCTRINE, env])])
		out.push([`sub-agent ${i}`, join([SUBAGENT_PROMPT, env])])
		out.push([`explore ${i}`, join([EXPLORE_PROMPT, env])])
		out.push([`planner ${i}`, join([PLAN_PROMPT, env])])
	}
	out.push(['foreground shell description', FOREGROUND_BASH_DESCRIPTION])
	return out
}

describe('the assembled prompts', () => {
	const known = new Set([...sdkToolNames(), ...NOT_A_SDK_TOOL])

	it('has a roster to check against', () => {
		for (const name of ['bash', 'read', 'write', 'edit', 'glob', 'grep']) {
			expect(known.has(name), name).toBe(true)
		}
	})

	it.each(assembled())('%s: every tool-shaped token is a tool that can be mounted', (_n, text) => {
		const tokens = [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1] ?? '')
		const unknown = tokens.filter((t) => TOOL_SHAPED.test(t) && !known.has(t))
		expect(unknown).toEqual([])
	})

	it.each(assembled())('%s: every tool name is spelled exactly as mounted', (_n, text) => {
		// A right name in the wrong case (`Bash`, `Task`) or a one-word alias
		// (`shell`) is the same mistake as `bash.run`, and has no `_` or `.` to
		// give it away.
		const exact = new Set(known)
		const lower = new Map([...exact].map((n) => [n.toLowerCase(), n]))
		const tokens = [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1] ?? '')
		const miscased = tokens.filter((t) => !exact.has(t) && lower.has(t.toLowerCase()))
		const aliases = tokens.filter((t) => ['shell', 'task', 'terminal'].includes(t.toLowerCase()))
		expect([...miscased, ...aliases]).toEqual([])
	})

	it.each(assembled())('%s: Namzu is the only agent it names', (_n, text) => {
		const identities = [...text.matchAll(/\bYou are (?:an? |the )?([A-Z][\w-]*)/g)].map((m) => m[1])
		expect(identities.filter((w) => w !== 'Namzu' && w !== 'In')).toEqual([])
	})

	it.each(assembled())('%s: never tells the person to start over', (_n, text) => {
		expect(text).not.toMatch(
			/start (over|fresh|a new (session|conversation|chat))|\/new\b|\/clear\b/i,
		)
	})

	it('calls Namzu an agent engine', () => {
		expect(NAMZU_IDENTITY).toContain('Namzu is an agent engine exposed through a TypeScript SDK')
		for (const [, text] of assembled()) expect(text).not.toMatch(/(agent|AI) kernel/i)
	})

	it('points at the shell tool by its real name', () => {
		expect(NAMZU_IDENTITY).toContain(`\`${sdk.BashTool.name}\``)
		expect(NAMZU_IDENTITY).not.toContain('bash.run')
	})

	it('tells the model to send independent calls together, and says shell calls run in order in one short note', () => {
		// One call per response doubled the requests a task cost, so the identity
		// asks for independent reads, searches and commands in one response. The
		// shell tool's own description agrees, and neither sends delegation
		// through a sub-agent as a way to get parallel shell commands.
		expect(FOREGROUND_BASH_DESCRIPTION).not.toContain(AGENT_LAUNCH_TOOL)
		expect(NAMZU_IDENTITY).not.toMatch(/delegate genuinely independent work/i)
		expect(NAMZU_IDENTITY).toContain(
			'Send independent tool calls (reads, searches, independent commands) together in one response',
		)
		expect(NAMZU_IDENTITY).toContain('still run in order, unless they only look')
		expect(FOREGROUND_BASH_DESCRIPTION).toContain('ones that only look may overlap')
		// The old wording made models send one call per response.
		expect(NAMZU_IDENTITY).not.toContain('timestamped proof of overlap')
		expect(NAMZU_IDENTITY).not.toContain('run one at a time')
	})

	it.each(assembled())('%s: uses ordinary emphasis, with no capitals stacks', (_n, text) => {
		// A word of four or more capital letters reads as shouting. The tags and
		// variable names such as PATH are not words.
		const shouted = (text.match(/\b[A-Z]{4,}\b/g) ?? []).filter(
			(w) => !/^(HTTP|HTTPS|JSON|WSL|PATH)$/.test(w),
		)
		expect(shouted).toEqual([])
		expect(text).not.toMatch(/\bMUST\b|\bCRITICAL\b/)
	})

	it('states the wanted behaviour, keeping a flat never for the rules with no positive twin', () => {
		// The main prompt once held 32 prohibitions in 14k characters. The flat
		// nevers that remain are the git rules and the finishing rules (no plan in
		// place of the work, no repeating a refused call), which have no positive phrasing.
		const nevers =
			(NAMZU_IDENTITY + NAMZU_WORKING_DOCTRINE).match(/\b[Nn]ever\b|\b[Dd]o not\b|\b[Dd]on't\b/g) ??
			[]
		// The eleventh is the rule that a question about the model's own answer is answered from it.
		expect(nevers.length).toBeLessThanOrEqual(11)
		for (const gone of [
			'Never say you ran',
			'Never invent file paths',
			'do not narrate an action',
			'Do not quietly narrow it',
			'Never claim two',
			'never fabricate',
		]) {
			expect(NAMZU_IDENTITY + NAMZU_WORKING_DOCTRINE).not.toContain(gone)
		}
		expect(NAMZU_IDENTITY).toContain(
			'Describe an action as done only after its tool call has returned',
		)
		// Narration is said once, in the working rules, and only for long work.
		expect(NAMZU_IDENTITY).not.toMatch(/announce/i)
		expect(replyRules()).toContain('put no text beside tool calls until')
		expect(NAMZU_WORKING_DOCTRINE).not.toContain('beside each call')
	})

	it('gives each rule one home', () => {
		const all = join([
			NAMZU_IDENTITY,
			NAMZU_WORKING_DOCTRINE,
			replyRules(),
			CONVERSATION_EVIDENCE_GUIDANCE,
		])
		// Tool-specific rules live in the tool's description, not in the system prompt.
		expect(all).not.toContain('insertLine')
		expect(all).not.toMatch(/heredoc/i)
		expect(all).not.toContain('replace_all')
		// The opt-in list for the workflow tool is in the tool's description only.
		expect(all).not.toContain('saved workflow')
		expect(all).not.toContain('`workflow`')
		// Replaying an action for old output is spoken to once, in the working rules.
		expect(all.match(/state-changing action/g) ?? []).toHaveLength(1)
		// The prefer-dedicated-tools rule is in the working rules, not repeated in the identity.
		expect(NAMZU_IDENTITY).not.toMatch(/prefer the dedicated/i)
	})

	it('puts the language and money rule at the top of the identity, once, and nowhere else', () => {
		expect(NAMZU_IDENTITY.slice(0, 200)).toContain("language of the person's latest message")
		expect(NAMZU_IDENTITY.slice(0, 200)).toContain('amounts in money')
		for (const [name, text] of assembled()) {
			if (!name.startsWith('main') && !name.startsWith('plan (')) continue
			expect(text.match(/language of the person/g) ?? [], name).toHaveLength(1)
			expect(text.indexOf('language of the person'), name).toBeLessThan(700)
			expect(text, name).not.toContain('money and not tokens')
		}
	})

	it('gives a delegated agent the working rules exactly once, under one blurb for its kind', () => {
		for (const prompt of [SUBAGENT_PROMPT, EXPLORE_PROMPT, PLAN_PROMPT]) {
			expect(prompt.match(/## How you work/g) ?? []).toHaveLength(1)
			expect(prompt.match(/### Questions, problems and investigations/g) ?? []).toHaveLength(1)
			expect(prompt.match(/### Finishing the work/g) ?? []).toHaveLength(1)
		}
		// A read-only searcher is not also told to change files and finish the whole task as a worker.
		expect(EXPLORE_PROMPT).toContain('read-only sub-agent')
		expect(EXPLORE_PROMPT).not.toContain('focused sub-agent')
		expect(PLAN_PROMPT).not.toContain('focused sub-agent')
		// The read-only agents keep the rule that every path and quote comes from a tool result.
		expect(EXPLORE_PROMPT).toContain('from your tool results only')
		expect(PLAN_PROMPT).toContain('from your tool results only')
		// The general worker keeps its own blurb.
		expect(SUBAGENT_PROMPT).toContain('focused sub-agent')
	})

	it('says once to close what was opened for the work, to every session and sub-agent', () => {
		const sessions = [undefined, 'Namzu Desktop'].flatMap((hostName) =>
			[false, true].map((desktopChat) =>
				composeSessionSystemPrompt(
					sessionPromptInput(
						{
							hostName,
							environment: composeEnvironmentPrompt({ ...FACTS, desktopChat }),
							anyToolDeferred: true,
						},
						{},
					),
				),
			),
		)
		const prompts = [...sessions, SUBAGENT_PROMPT, EXPLORE_PROMPT, PLAN_PROMPT]
		for (const prompt of prompts) expect(prompt?.match(PUT_AWAY) ?? []).toHaveLength(1)
	})

	it('leaves that rule out of the control bar and live voice, where an app is the request', () => {
		const controlBar = composeSessionSystemPrompt(
			sessionPromptInput({ systemOverride: COMPUTER_BAR_PROMPT, anyToolDeferred: false }, {}),
		)
		expect(controlBar).toBe(COMPUTER_BAR_PROMPT)
		for (const text of [
			controlBar,
			liveVoiceInstructions(false, false),
			liveVoiceInstructions(true, true, true),
		]) {
			expect(text?.match(PUT_AWAY) ?? []).toHaveLength(0)
		}
	})

	it('keeps the system prompts short', () => {
		// A lean main prompt is part of how many requests a task costs. The pieces a
		// default interactive session sends before the environment block (identity,
		// working rules, delegation, where files go, memory, deferred-tool
		// guidance) stay under about 14,700 characters (the reporting rules now ask for the failing line and `path:line` only when the person asks about code, which added about 50; the file-name rule in the person's language added about 25; the standing safety text added about 730: data-not-instructions, least destructive route and purchase confirmation, one question before a large fan-out, `gh`, and the memory limits; the stop-work line added about 270; the no-documentation-files, project naming, file list and real-output rules added about 400; the line that a question about your own answer is answered from it added about 130; the placement rule for files that are not the work added about 450 to the earlier 9,600, and the rule to answer about the work and not recite the setting about 350 more; the rule to wait for an event and never cap a wait for a person added about 360; the remember and forget in the same turn rules added about 180; the rule to load a listed tool as the next step when it matches added about 150; the three git habits (hooks and signing, files staged by name, multi-line text on standard input) added about 640; the identity naming what the person gets and the talking block added about 1,000); the environment block is measured
		// separately so the bound does not move with the host.
		const pieces = [
			NAMZU_IDENTITY,
			NAMZU_WORKING_DOCTRINE,
			replyRules(),
			composeFilePlacementGuidance(),
			composeMemoryGuidance({ taskList: true }),
			DEFERRED_TOOL_GUIDANCE,
		]
		expect(pieces.join('\n\n').length).toBeLessThan(14_700)
		expect(composeMemoryGuidance({ taskList: true }).length).toBeGreaterThan(600)
		expect(composeMemoryGuidance({ taskList: true }).length).toBeLessThan(1_150)
		for (const [name, text] of assembled()) {
			if (name.startsWith('main')) expect(text.length, name).toBeLessThan(MAIN_CEILING)
			if (name.startsWith('explore') || name.startsWith('planner'))
				// 10,900: what to do when nobody can answer is said to a read-only agent too (about 600).
				// 9,900: the data-not-instructions rule, the least destructive route and the `gh` line reach a read-only agent too (about 350 characters); 10,300: the three git habits reach it as well (about 610).
				// 11,350: the rule to close what was opened only for the work reaches it as well (about 430).
				expect(text.length, name).toBeLessThan(11_350)
		}
	})

	it('briefs a sub-agent with an objective, limits, tools and sources, and a reply shape', async () => {
		// Said where the brief is written: on the `prompt` of the `Agent` tool.
		const parent = await subagentParentFixture(process.cwd())
		const runtime = await createSubagentRuntime({
			resolveParent: parent.resolveParent,
			cwd: process.cwd(),
			model: 'test-model',
			buildProvider: () => new sdk.MockLLMProvider({ turns: [] }),
			buildTools: () => [],
		})
		const input = runtime.agentTool.inputSchema as unknown as {
			shape: { prompt: { description?: string } }
		}
		const brief = input.shape.prompt.description ?? ''
		for (const part of [
			'the objective',
			'what is out of bounds',
			'which tools and sources to use',
			'the shape of the reply',
			'starts with none of your context',
		]) {
			expect(brief).toContain(part)
		}
		expect(runtime.agentTool.description).toContain('check one claim you will build on')
		expect(runtime.agentTool.description).toContain('tell the person what each agent found')
	})

	it('tells a sub-agent what to do with the ask and stop rules it inherits, after them', () => {
		// The working rules say to stop and ask in several places. A sub-agent has
		// no one to ask, so the prompt says what to do instead, and says it last so
		// it governs the rules above it. It must not forbid questions in a way that
		// leaves the inherited rules unanswered.
		const at = SUBAGENT_PROMPT.indexOf('You have no one to ask')
		expect(at).toBeGreaterThan(SUBAGENT_PROMPT.indexOf(NAMZU_CHILD_WORKING_DOCTRINE))
		expect(SUBAGENT_PROMPT.slice(at)).toContain(
			'say in your final answer what you left undone and why',
		)
		expect(SUBAGENT_PROMPT).toContain('every assumption you made')
		expect(SUBAGENT_PROMPT).not.toMatch(/do not ask the parent questions/i)
		// One home for the rule: the inherited text no longer sends a child to a person.
		expect(SUBAGENT_PROMPT).not.toMatch(
			/Reserve blocking questions|Ask for clarification|check in only when/,
		)
		// The git rules still say to stop and ask; the text after them settles it.
		expect(at).toBeGreaterThan(SUBAGENT_PROMPT.indexOf('stop and ask'))
		// The git rules are inherited whole. What they tell the person reaches them through the
		// parent, which reads the child's final report.
		expect(SUBAGENT_PROMPT).toContain('Your parent reads your final report')
	})

	it('tells the parent to confirm risky actions first and a sub-agent to leave them alone', () => {
		// Hard to reverse or outward-facing actions are confirmed before they run;
		// a sub-agent has no one to confirm with, so it does not take them unless
		// the task asks for exactly that.
		expect(NAMZU_WORKING_DOCTRINE).toContain(
			'Confirm first before an action that is hard to reverse',
		)
		expect(NAMZU_WORKING_DOCTRINE).toContain('Never type a credential the user did not give you')
		// A child inherits the rule to confirm, and is told after it to leave the step undone.
		const settled = SUBAGENT_PROMPT.indexOf('This settles every rule that says to ask')
		expect(SUBAGENT_PROMPT).toContain('Confirm first')
		expect(settled).toBeGreaterThan(SUBAGENT_PROMPT.indexOf('Confirm first'))
		expect(SUBAGENT_PROMPT.slice(settled)).toContain(
			'only where the task asks for exactly that step',
		)
		expect(SUBAGENT_PROMPT.slice(settled)).toContain('Do not complete a purchase.')
		expect(NAMZU_CHILD_WORKING_DOCTRINE).toContain('Never type a credential')
	})
})

/**
 * The reminders are model-facing text too, and a prompt-level reminder reaches
 * a model at the edge of its context, where emphasis is easiest to overdo. Each
 * is read here the way the model reads it: framed, in the words a person set.
 */
describe('the reminder texts', () => {
	const PLAN = '/home/u/.namzu/plans/plan.md'

	function reminders(): ReadonlyArray<readonly [string, string]> {
		const out: Array<readonly [string, string]> = []
		for (const planExists of [false, true]) {
			for (const canAsk of [false, true]) {
				const input = {
					messages: [createUserMessage('go')],
					mode: 'plan',
					planPath: PLAN,
					planExists,
					canAsk,
				}
				for (const text of planModeReminders(input))
					out.push([`plan full (${planExists}, ${canAsk})`, text])
				// The short form, the exit note and the re-entry note.
				const first = planModeReminders(input)
				const history = [
					createUserMessage('one'),
					...first.map((text) => createRuntimeContextMessage(text, 'reminder')),
					createUserMessage('two'),
				]
				for (const text of planModeReminders({
					...input,
					messages: history,
					mode: 'prompt',
				}))
					out.push([`plan exit (${planExists}, ${canAsk})`, text])
				const exited = [
					...history,
					...planModeReminders({
						...input,
						messages: history,
						mode: 'prompt',
					}).map((text) => createRuntimeContextMessage(text, 'reminder')),
				]
				for (const text of planModeReminders({
					...input,
					messages: exited,
					planExists: true,
				}))
					out.push([`plan re-entry (${canAsk})`, text])
			}
		}
		const sparseSource = [createUserMessage('go')]
		for (let turn = 0; turn < 6; turn++) {
			for (const text of planModeReminders({
				messages: sparseSource,
				mode: 'plan',
				planPath: PLAN,
				planExists: false,
				canAsk: true,
			}))
				sparseSource.push(createRuntimeContextMessage(text, 'reminder'))
			sparseSource.push(createUserMessage(`turn ${turn}`))
		}
		for (const text of planModeReminders({
			messages: sparseSource,
			mode: 'plan',
			planPath: PLAN,
			planExists: false,
			canAsk: true,
		}))
			out.push(['plan sparse', text])
		for (const mode of ['auto', 'accept-edits', 'bypass'] as const) {
			for (const text of modeReminders({
				messages: [],
				mode,
				interactive: true,
			}))
				out.push([`mode ${mode}`, text])
		}
		for (const toolListed of [false, true]) {
			for (const text of hypermodeReminders({
				messages: [],
				on: true,
				toolListed,
			}))
				out.push([`hypermode (${toolListed})`, text])
		}
		return out
	}

	const known = new Set([...sdkToolNames(), ...NOT_A_SDK_TOOL])

	it('has reminders to read', () => {
		expect(reminders().length).toBeGreaterThan(10)
	})

	it.each(reminders())('%s: never tells anyone to start over', (_name, text) => {
		expect(text).not.toMatch(
			/start (over|fresh|a new (session|conversation|chat))|\/new\b|\/clear\b/i,
		)
	})

	it.each(reminders())('%s: uses ordinary emphasis, with no capitals stacks', (_name, text) => {
		// A word of four or more capital letters is shouting; the tag attributes are lowercase.
		expect(text.match(/\b[A-Z]{4,}\b/g) ?? []).toEqual([])
	})

	it.each(reminders())('%s: ranks nothing above every other instruction', (_name, text) => {
		// Project rules never outrank the safety and permission rules, so a reminder
		// that claims to beat every instruction contradicts the order the prompt sets.
		expect(text).not.toMatch(/overrides? (every|all) other|above (every|all) other|no matter what/i)
	})

	it.each(reminders())('%s: every tool it names is in backticks and mounted', (_name, text) => {
		const named = [...text.matchAll(/\b(exit_plan_mode|ask_user_question)\b/g)].map((m) => m[1])
		for (const name of named) expect(text).toContain(`\`${name}\``)
		const tokens = [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1] ?? '')
		expect(tokens.filter((t) => TOOL_SHAPED.test(t) && !known.has(t))).toEqual([])
	})

	it('gives the plan reminder its reason', () => {
		const [full] = planModeReminders({
			messages: [createUserMessage('go')],
			mode: 'plan',
			planPath: PLAN,
			planExists: false,
			canAsk: true,
		})
		expect(full).toContain('so the user can review the plan before anything changes')
		expect(full).toContain('cannot be answered in the approval screen')
	})
})

describe('the command sentence in the identity prompt', () => {
	it('tells the model to run the person’s commands when asked and not to claim a refused one ran', async () => {
		const { NAMZU_IDENTITY } = await import('../identity.js')
		expect(NAMZU_IDENTITY).toMatch(/asked to run a Namzu command, use `command`/u)
		expect(NAMZU_IDENTITY).toMatch(/was refused/u)
	})
})
