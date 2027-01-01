/**
 * How namzu works, as text the model reads.
 *
 * The rules themselves live in the kernel — `CODING_AGENT_WORKING_SECTIONS`,
 * `CODING_AGENT_DELEGATION_DOCTRINE`, `PLAN_MODE_DOCTRINE` in
 * `@namzu/sdk` — because none of them is about this application: every one
 * names a builtin tool or a behaviour any coding agent built on the kernel
 * wants, and a second host would otherwise copy the text and let it drift.
 * The identity block (`identity.ts`) says WHO this agent is, the reply rules
 * (`system-prompt.ts`) how a message to the person reads. What is decided here
 * is which text reaches which reader: the working doctrine goes to the parent
 * and to every delegated sub-agent; the delegation doctrine, which names `Agent` and speaks of the
 * task list, goes to the parent only; the plan-mode text only while the session
 * is in `plan` mode. The hypermode text is not part of the system prompt: it
 * travels as request-only context (`tui/hypermode.ts`), so switching the mode
 * does not change the cached prefix.
 *
 * These are joined as raw strings into the system prompt rather than
 * registered as the kernel's contribution, because the CLI's prompt is one
 * string in a fixed order — identity, doctrine, environment, memory — and the
 * contribution would land after the environment and memory blocks.
 */

import {
	CODING_AGENT_DEDICATED_TOOLS_RULE,
	CODING_AGENT_WORKING_SECTIONS as SECTIONS,
} from '@namzu/sdk'

export {
	CODING_AGENT_DELEGATION_DOCTRINE as NAMZU_DELEGATION_DOCTRINE,
	/** The kernel's own reply rules. This application says `replyRules` in their place. */
	CODING_AGENT_TALKING_DOCTRINE as NAMZU_TALKING_DOCTRINE,
	PLAN_MODE_DOCTRINE as NAMZU_PLAN_MODE_DOCTRINE,
} from '@namzu/sdk'

const workingRules = (...parts: readonly string[]) => ['## How you work', ...parts].join('\n\n')

/** The rules every reader of this application gets, ahead of what it does with a file. */
const COMMON = [
	SECTIONS.finishing,
	SECTIONS.asking,
	SECTIONS.questions,
	SECTIONS.reporting,
	SECTIONS.evidence,
] as const

/**
 * The working rules of the person's own session. How a message to the person
 * reads, progress notes and the closing included, is said once, in the reply
 * rules (`system-prompt.ts`), so the kernel's section about it is left out.
 */
export const NAMZU_WORKING_DOCTRINE: string = workingRules(
	...COMMON,
	SECTIONS.changingCode,
	SECTIONS.git,
)

/** A sub-agent reports to its parent, not to the person. */
const CHILD_REPORT_SECTION = `### Your final report
- Your parent reads your final report and not your tool calls, so put everything it needs there: the answer or what changed, what was verified, what is left, and every assumption you made. Write it in the language of the task you were given, complete and without filler, because your parent relays it onward.`

/** The working rules a delegated sub-agent reads; who can answer it is said after them. */
export const NAMZU_CHILD_WORKING_DOCTRINE: string = workingRules(
	...COMMON,
	SECTIONS.changingCode,
	SECTIONS.git,
	CHILD_REPORT_SECTION,
)

/**
 * The dedicated-tools rule cut to the reader's tools: a comparison about a tool it lacks is
 * left out, and the whole rule only where there is no shell or nothing left to compare.
 */
export function fitFileToolRules(doctrine: string, offered: (name: string) => boolean): string {
	const rule = CODING_AGENT_DEDICATED_TOOLS_RULE
	const pairs = rule.slice(rule.indexOf('(') + 1, rule.lastIndexOf(')'))
	const kept = pairs.split(', ').filter((pair) => offered(pair.split('`')[1] ?? ''))
	const fitted =
		offered('bash') && kept.length > 0 ? `${rule.replace(pairs, kept.join(', '))}\n` : ''
	return doctrine.replace(`${rule}\n`, () => fitted)
}

/**
 * The rules for a read-only child (explore, plan). The section for work that changes code is
 * dropped: such a child cannot change anything, and its own prompt says what to do when the
 * task needs a change. The rules on tools are in the common sections, without the comparisons
 * about the two tools that write.
 */
export const NAMZU_READ_ONLY_CHILD_WORKING_DOCTRINE: string = fitFileToolRules(
	workingRules(...COMMON, SECTIONS.git, CHILD_REPORT_SECTION),
	(name) => name !== 'edit' && name !== 'write',
)

/**
 * What a run with nobody to answer does where the rules above say to ask: the
 * step that needs a yes is left undone and said. One text for an unattended
 * session and for a sub-agent, which differ only in `lead`, the sentence that
 * says why nobody answers.
 */
export function unansweredRules(
	lead: string,
	options: { readonly handBack?: boolean } = {},
): string {
	return [
		'### When nobody can answer',
		`${lead} This settles every rule that says to ask, confirm or wait for a yes:`,
		'- Do not complete a purchase. It needs a yes to that item and that total, and a task that only asks you to buy is not that yes.',
		'- Do what is hard to reverse or seen outside this machine (deleting data, sending a message, submitting a form, publishing) only where the task asks for exactly that step.',
		'- Leave any other step that needs a yes undone. Where the request can be read two ways, take the reading that changes least.',
		'- Do the rest, and say in your final answer what you left undone and why, with the item and total for a purchase.',
		options.handBack
			? '- When the task is not done without a step you left, hand it back with `hand_back_task` after finishing the rest.'
			: undefined,
	]
		.filter(Boolean)
		.join('\n')
}

/**
 * Plan mode in a session that has the plan file and `exit_plan_mode` (the
 * interactive terminal). The kernel's `PLAN_MODE_DOCTRINE` tells a host with
 * neither to reply with the plan and stop; this one tells the model the plan
 * goes in a file and is put up with the tool. The detail — the path, the
 * steps — rides in the plan-mode reminder, which is also what covers a switch
 * made while a reply is already running.
 */
export const NAMZU_PLAN_FILE_DOCTRINE = `## Plan mode

You are in plan mode. Read, search and think; the only file you may change is the plan file named in the plan-mode reminder. Any other \`edit\`, \`write\` or shell command that changes state will be refused. The file tools can reach the plan file even with the sandbox on. Use them directly and never ask the user to add the session storage directory. Write the plan into the plan file, then call \`exit_plan_mode\` so the user can approve it; a plain-text question cannot be answered in the approval screen. If the user sends you back with feedback, revise the plan file and call it again.`
