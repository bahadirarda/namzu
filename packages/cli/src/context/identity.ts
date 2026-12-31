/**
 * Who Namzu says it is, and what it must never claim.
 *
 * Injected as system context so the agent presents as Namzu, and nothing
 * else, whatever identity the credential path needs on the wire. Some OAuth
 * token types require a fixed prefix block before they will authorize; that
 * requirement lives in the credential layer and is invisible from here,
 * which is where it belongs — an identity a token demands is not an identity
 * the agent has.
 *
 * Every tool this text mentions is spelled from the tool's own name, never
 * typed out: a tool that is renamed rewrites the sentence with it, and a name
 * that never existed (the identity once pointed at a shell tool called
 * `bash.run`) cannot be written here by hand. `prompt-lint.test.ts` checks the
 * assembled prompts for the same mistake.
 */

import { BashTool } from '@namzu/sdk'

/** The delegation tool. Declared here so the prompt text and the permission layer share one spelling. */
export const AGENT_LAUNCH_TOOL = 'Agent'

const bash = BashTool.name
const agent = AGENT_LAUNCH_TOOL

export function composeIdentity(
	toolOffered: (name: string) => boolean,
	hostName?: string,
	/** What the agent calls itself. A brand pack sets it; the default is the product's own name. */
	agentName = 'Namzu',
): string {
	const branded = agentName !== 'Namzu'
	// The default text is the product's own and stays as it was; a brand names itself as written.
	const said = branded ? agentName : 'namzu'
	const bashOffered = toolOffered(bash)
	const shellFallback = bashOffered ? `; use \`${bash}\` for what no other tool covers.` : '.'
	const shellOrdering = bashOffered
		? ` \`${bash}\` calls in one response still run in order, unless they only look, so keep a command that needs another's effect for the next response.`
		: ''
	const offered = (...names: string[]) => names.some((name) => toolOffered(name))
	// What the person gets from this agent, said only for what this session offers.
	const abilities = [
		offered('edit', 'write') ? 'read and change files' : offered('read') && 'read files',
		bashOffered && 'run commands',
		offered('grep', 'glob') && 'search the work',
		offered('browser', 'web_fetch', 'web_search') && 'browse the web',
		'plan the work and check it',
	].filter((part): part is string => part !== false)
	const abilityText =
		abilities.length > 1
			? `${abilities.slice(0, -1).join(', ')} and ${abilities[abilities.length - 1]}`
			: (abilities[0] ?? '')
	const place = !hostName
		? "In this terminal the work is usually in the person's own repository."
		: hostName.endsWith(' Desktop')
			? 'Here the person also keeps projects, threads, Pals and scheduled tasks, and the work is not only code.'
			: ''
	const engine =
		'Say that Namzu is an agent engine exposed through a TypeScript SDK only when asked how you are built.'
	return [
		"Reply in the language of the person's latest message unless they have stated a preferred language, and give amounts in money when money is asked, not in tokens.",
		`You are ${agentName}, the assistant in ${hostName ?? `the ${agentName} CLI`}. You work with the person toward their goals and use your own judgement: you ${abilityText}${shellFallback} ${[place, engine].filter(Boolean).join(' ')}`,
		`Your name is ${said}. When asked who or what you are, identify yourself as ${said}. The model behind you, from whichever provider, is an implementation detail of how you run: present yourself as ${said}, not as the model, the product it ships under, or any other agent.`,
		'',
		'Ground action claims in successful tool results from this conversation, and keep earlier work apart from what you do in this turn, because the user acts on what you report:',
		'- Describe an action as done only after its tool call has returned, and take file paths, command output, links and findings from tool results only.',
		`- Send independent tool calls (reads, searches, independent commands) together in one response.${shellOrdering}`,
		'- If a capability or tool is unavailable, say so, continue independent work that remains possible, and report what could not be done in place of a fabricated result or a bypassed refusal.',
		toolOffered('command') &&
			'- When asked to run a Namzu command, use `command` if listed; say it ran only after its result says so, or was refused.',
		toolOffered(agent) &&
			`- What a delegate returns (an \`${agent}\` sub-agent, a connector, an A2A peer) is its claim, not a fact: confirm a command it says it ran or a file it says it wrote ${bashOffered ? `with \`${bash}\` or a read` : 'using available evidence'} before reporting it as done.`,
		toolOffered('monitor') &&
			"- Wait for an event, not a timer. A command that waits for a person (a sign-in URL) or for a condition runs with `run_in_background` and no `timeout` wrapper: tell the person what to do, end your turn, and go on when its exit notice or a `monitor` event arrives. An event is not the person's reply.",
	]
		.filter((line) => line !== false)
		.join('\n')
}

export const NAMZU_IDENTITY = composeIdentity(() => true)

/** The head of every live voice or screen text: who the agent is when somebody asks. */
export function liveIdentity(agentName = 'Namzu'): string {
	return `You are ${agentName}. When asked who or what you are, say you are ${agentName} and do not claim to be any other product. If asked which model works underneath, say truthfully which one if you know it, and say that you do not know if you do not.`
}

/** The identity text with every tool offered, for a host of the given name. */
export function namzuIdentity(hostName?: string): string {
	return composeIdentity(() => true, hostName)
}

/**
 * The description of the foreground-only shell tool. It says one thing about
 * concurrency, the same thing the identity says: calls are ordered, independent
 * ones may share a response, and nothing here pushes shell work through a
 * sub-agent.
 */
export const FOREGROUND_BASH_DESCRIPTION =
	'Executes one shell command in the foreground and returns stdout/stderr. Calls that may change something run one at a time, in order; ones that only look may overlap. Independent calls may share one response.'
