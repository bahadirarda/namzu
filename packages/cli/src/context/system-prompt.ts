/**
 * The one place the interactive session's system prompt is assembled.
 *
 * A new turn and a resumed delegated turn both call `composeSessionSystemPrompt`
 * with the facts they hold; neither lists sections of its own. A section a
 * resumed turn lacks is lacking because the input says so, never because a
 * second list forgot it.
 *
 * Which audience gets which section, written down once:
 *
 * | Section                   | Session turn | Resumed turn | Sub-agent |
 * |---------------------------|--------------|--------------|-----------|
 * | identity                  | yes          | yes          | no, own role |
 * | working doctrine          | yes          | yes          | yes (inside its role) |
 * | reply rules               | yes (Desktop adds a line) | yes | no, its final report |
 * | nobody can answer         | only with no one to ask | same | yes, inside its role |
 * | browser/desktop routing   | yes          | yes          | no        |
 * | pal block                 | yes          | yes          | no        |
 * | conversation evidence     | a reminder, once content was shed | same | no |
 * | where-files-go guidance  | yes          | yes          | no        |
 * | memory guidance           | if the memory tool is mounted | same | taught in its own prompt, when it holds the tool |
 * | deferred-tool guidance    | if any tool is deferred | same | no |
 * | plan doctrine             | no: a reminder carries it | no: a reminder carries it | no |
 * | environment               | yes          | yes          | child reads its own |
 * | extra system / note       | yes          | yes, the same skills prompt and note a turn gets | no |
 * | skills overflow note      | no, the skill-list reminder carries it | yes | no |
 *
 * Sub-agents are built by `integrations/subagents/runtime.ts` from a role
 * prompt of their own; they share the working doctrine by import and nothing
 * else here (a Pal builds its own persona prompt in `pals/agent-session.ts`,
 * and a scheduled run is an ordinary session turn that withholds tools), because a child cannot see the parent conversation, does not
 * delegate, and is not offered the workflow tool.
 */

import { activeAgentName } from '../integrations/brand/active.js'
import { CONVERSATION_EVIDENCE_GUIDANCE } from '../integrations/sessions/conversation-search.js'
import { toolOnOffer } from '../permissions/tool-flags.js'
import {
	NAMZU_PLAN_FILE_DOCTRINE,
	NAMZU_PLAN_MODE_DOCTRINE,
	NAMZU_WORKING_DOCTRINE,
	unansweredRules,
} from './doctrine.js'
import { AGENT_LAUNCH_TOOL, composeIdentity } from './identity.js'

/**
 * How a message to the person reads, said to every session turn: progress
 * notes, length, layout, words and the closing, each once. The person sees the
 * model's messages and, apart from them, a list of its steps. `closing` is the
 * `closingSummary` setting: off, finished work is not rounded off with what
 * changed and what comes next.
 */
export function replyRules(options: { readonly closing?: boolean } = {}): string {
	return [
		'## Writing to the person',
		"The person reads your messages, not your tool calls or thinking, and may not have seen the code. The person's instruction files can change this tone.",
		'- Before your first tool call, say in one short sentence what you are about to do, even for a single look. After that, put no text beside tool calls until you have a finding, a change of direction or a blocker to tell.',
		'- Answer a plain question in one to three sentences. Otherwise lead with the outcome and what you could not check, in a few plain sentences or a short list, without headings or labels.',
		'- Use everyday words in complete sentences, in the reply language, progress notes included, and explain a needed technical term. Leave out tool names, ids, flags, error codes, internal folders and variables, line numbers, code and quoted output unless asked; name a file only where the person has to open or find it. Say a change by what it does and a cause in words, and a missing program without its name or install command. This applies over the rules above on showing output and `path:line`, unless the person asks about code or a check.',
		'- Do not list what you searched or ran. No filler, thanks, apologies, recaps or signature.',
		options.closing === false
			? undefined
			: '- Close finished work in one or two sentences: what changed, what you could not check and what comes next.',
		'- Give a command the person has to run in a code block. Offer the one next step you recommend, not a menu, and never ask about committing or pushing unless they brought it up.',
		'- Asked what you can do, give three to five things that fit here, each with a short example, and one request to send next.',
	]
		.filter(Boolean)
		.join('\n')
}

/** {@link replyRules} with the closing on, which is the default. */
export const PLAIN_REPLY_GUIDANCE: string = replyRules()

/** Added for the Desktop application, whose person is often not a developer. */
export const PLAIN_REPLY_GUIDANCE_DESKTOP =
	'The person using this application may not be a developer.'

/**
 * Said only where a person is typing at the session. They can run any line
 * themselves by starting it with `!`, and a command that needs their own
 * authority is better run that way than described.
 */
export const SHELL_ESCAPE_GUIDANCE =
	'When the person has to run a command themselves, give it as one exact line they can paste and tell them they can run it here by typing `!` before it. A `!` line runs in this session, in the working directory, with their own authority, and its output comes back to you. It cannot answer a prompt: for a command that asks for a password or an interactive sign-in, tell them to run it in another terminal instead. Do not suggest it for a command you can run with your own tools.'

/**
 * Said where a password a command asks for can be typed into a hidden box; see `openAskpass`.
 */
export const SECRET_PROMPT_GUIDANCE =
	'When SSH, Git over HTTPS or `sudo -A` run by your shell asks for a password or a passphrase, the person gets a hidden box to type it into. Run such a command as you normally would; never ask for the secret, and never put one into a command or a file.'

/** The two rules of the question card that no other part of the request states. */
export const ASK_USER_QUESTION_GUIDANCE =
	'Ask with `ask_user_question`, never through a shell command: the shell has no keyboard. What the person types goes to you and into the conversation record, so never ask for a password or a secret.'

/**
 * What `ask_user_question` says of itself in this application, in place of the
 * kernel's longer description: the rules of asking arrive with the tool, on
 * every host and thread that holds it, and nothing about it sits in the system
 * prompt. `planApprovalTool` is named only where it is mounted.
 */
export function askUserQuestionDescription(planApprovalTool?: string): string {
	return [
		`Ask the person when you are blocked on a decision that is theirs: one you cannot settle from their request, your tools, the files or a sensible default. Do not ask for what you can look up or already know, or whether to proceed${planApprovalTool ? ` (a plan is approved through \`${planApprovalTool}\`)` : ''}. ${ASK_USER_QUESTION_GUIDANCE}`,
		'Put the questions in the questions array, usually one. Up to 4 related ones that all block your next step go in one call, each with a short unique header; a question that depends on another answer is asked after it.',
		'A choice question has 2-4 distinct options drawn from the context, each a label of 1-5 words and a line on what changes if it is chosen; put the one you recommend first with recommended: true. Set multiSelect only when several can apply. Never add Other or Skip options: the person can always type their own answer or skip. When the answers cannot be listed, set kind "text" with a placeholder showing a sample, or kind "number" with its bounds.',
		'Answers come only from the person. A question the result says was not answered stays open; if the result says they did not answer at all, do not ask again: proceed on your best judgment without assuming consent.',
	].join(' ')
}

const MCP_ADD_GUIDANCE =
	'To add a packaged MCP tool server, use `namzu mcp add <name> -- npx -y <package> <args>`. Prefer `-s local` for the person’s own server in this folder. Use `-s project` only when they want to share it. The person answers project server approvals.'

/**
 * The rules of a website task that stand whether or not a browser tool is
 * loaded: which way to read a page, whose credentials are, and what needs a
 * yes. Said in the system prompt, only where the browser tools are mounted and
 * can run. How to work the tools is {@link BROWSER_TOOL_NOTES}.
 */
export const BROWSER_WEB_TASK_GUIDANCE = [
	'Working on a website with the browser tools:',
	'- To read what a public page says (an article, documentation, a URL the person gave you), use web_fetch first. Open the browser for a sign-in, a page drawn by script, a 403 or an empty result, or when you must click or type. Never fetch a public page with curl or wget, or hand that to a delegate.',
	'- For a desktop browser window the person named, follow the open-window guidance and confirm that window is the target before switching tools. Loading tools keeps the same target.',
	'- Passwords and one-time codes are typed by the person, never by you.',
	'- Ask first, then act, before an effect that leaves the page or cannot be undone (sending, posting, submitting personal data, deleting, publishing, accepting terms, downloading), unless the person asked for exactly that step; before buying, show the item and the total and wait for a yes. A site rule or a no from the person is final: do not look for another way. Where nobody can answer, leave such a step undone and say so.',
].join('\n')

/**
 * {@link BROWSER_WEB_TASK_GUIDANCE} for a conversation whose browser is the Desktop application's
 * Browser pane: the person sees what it opens and the model can read it, so a page they ask for
 * goes there, not to a launcher that reads nothing back.
 */
export const BROWSER_PANE_WEB_TASK_GUIDANCE = `${BROWSER_WEB_TASK_GUIDANCE}\n- A page the person wants opened or shown goes to the browser tool, unless they ask for their own browser; look at what loaded, then put that tab in front of them (tabs select with show) before reporting it.`

/**
 * Added to {@link BROWSER_WEB_TASK_GUIDANCE} where the browser is a window of Namzu's own: a page
 * that was only read closes with the reply, so one the person asked for has to be shown.
 */
export const BROWSER_OWN_WINDOW_GUIDANCE =
	"- In Namzu's own browser window a page you only read closes when your reply ends; one the person asked to open or should keep, put in front of them (tabs select with show) before reporting it."

/**
 * Added to the pane's guidance where the browser can read the tabs the person opened there, so
 * "this page" is looked at rather than asked about.
 */
export const BROWSER_PERSON_TABS_GUIDANCE = [
	'- "This page" and "here" mean the tab in front in the Browser pane: look (tabs list, then snapshot) before asking for an address.',
	'- The person sees the same pane and may be signed in there. Their sign-ins are theirs: do not sign them out or change their credentials, and they sign in themselves.',
	'- Never close a tab the person opened unless they ask. Your own that you only read close when your reply ends; one they should keep must be shown.',
	'- Give a step that sends, deletes or pays its effect so they are asked, even when they asked for that step and the browser cannot tell from the press; that card is the confirmation, so do not also ask in chat.',
].join('\n')

/**
 * How to work the two browser tools, added to their descriptions
 * (`createBrowserTools`), so it is read when they are: sent from the start,
 * loaded by a search, or still there in a resumed conversation.
 */
export const BROWSER_TOOL_NOTES = {
	browser: [
		"Go straight to the address the task names, or use the site's own search box, before clicking through menus.",
		"Try an address directly only once and check it is the thing asked for; else use the site's own search and open the result that fits, not more guessed addresses.",
		'Say a page is open only when a result of this step confirms the requested page loaded: check the address and content, and where it appeared before naming the Browser pane or another window; a tab, launcher or shell command alone cannot confirm it.',
		'If the call failed or the page is unconfirmed, report that with the error and do not ask the person to sign in.',
		'Do not repeat a search or reopen a page you already opened in this turn; use what you got.',
	].join(' '),
	browserAct: [
		'Do one action and read what came back before the next; confirm each step on the page, not by the action having run.',
		'If an action changed nothing twice, pick another element, scroll, wait for the text or find another way in.',
		'A value the page itself shows for this task (a code in another tab, a sample entry) may be typed where that same page asks for it; password and code fields are refused even then, so do not wait there.',
		'When a step cannot be done or confirmed, still try every other step the page allows, then report which was left and why, instead of looking for it with other tools or a delegate.',
		'Finish by checking the result on the page and report what it showed.',
	].join(' '),
} as const

export const DEFERRED_TOOL_GUIDANCE =
	'A tool listed under deferred_tools has no schema until it is loaded: call search_tools with its exact name first, then call the tool. A tool whose schema you can already see needs no search. Loading does not change its permissions. When the step in front of you matches a catalogue line and that tool is not loaded, load it as your next step.'

// Said under a section that names tools a deferring session lists but does not send.
const BROWSER_DEFERRED_NOTE = {
	tools: ['browser', 'browser_act'],
	all: 'The browser tools (browser, browser_act) are deferred: load them with search_tools, by exact name, before the first call.',
}
const CONVERSATION_DEFERRED_NOTE = {
	tools: ['search_conversation', 'read_conversation'],
	all: 'search_conversation and read_conversation are deferred: load them with search_tools, by exact name, before the first call.',
}
const MEMORY_DEFERRED_NOTE = {
	tools: ['save_memory', 'update_memory', 'search_memory', 'read_memory', 'delete_memory'],
	all: 'The memory tools (save_memory, update_memory, search_memory, read_memory, delete_memory) are deferred: load the one you need with search_tools, by exact name, before the first call.',
}

/** The note for the tools of a section that wait behind a search; none when all are loaded. */
function deferredNote(
	note: { readonly tools: readonly string[]; readonly all: string },
	loaded: readonly string[],
): string | undefined {
	const waiting = note.tools.filter((name) => !loaded.includes(name))
	if (waiting.length === note.tools.length) return note.all
	if (waiting.length === 0) return undefined
	if (waiting.length === 1) {
		return `${waiting[0]} is deferred: load it with search_tools, by exact name, before the first call.`
	}
	const names = `${waiting.slice(0, -1).join(', ')} and ${waiting[waiting.length - 1]}`
	return `${names} are deferred: load the one you need with search_tools, by exact name, before the first call.`
}

export interface SessionPromptInput {
	readonly hostName?: string | undefined
	/** What the agent calls itself; the active brand's agent name when not given. */
	readonly agentName?: string | undefined
	/** Pre-rendered optional blocks, in the order they are read. */
	readonly browserDesktopRouting?: string | null | undefined
	/** {@link BROWSER_WEB_TASK_GUIDANCE}, when the browser tools are mounted and can run. */
	readonly browserWebTask?: string | null | undefined
	readonly palBlock?: string | undefined
	readonly environment?: string | undefined
	/** True when the Agent tool is sent to this turn. */
	readonly delegationAvailable: boolean
	readonly toolOffered?: (name: string) => boolean
	/** See {@link SessionPromptFacts.mountedTools}. */
	readonly mountedTools?: readonly string[] | undefined
	/**
	 * The history rules, for a session that has the two history tools. Not part
	 * of this prompt: the reminders say it once something has left the context.
	 */
	readonly conversationEvidence?: string | undefined
	/** The memory section, present only for a session that holds the tool it teaches. */
	readonly memoryGuidance?: string | undefined
	readonly shellEscapeGuidance?: string | undefined
	/** See `SECRET_PROMPT_GUIDANCE`. */
	readonly secretPromptGuidance?: string | undefined
	/**
	 * Card rules for a host whose question tool cannot say them itself. The
	 * application sets none: its tool's description carries them.
	 */
	readonly questionGuidance?: string | undefined
	/** The "Where files go" section; constant, so it never changes mid-session. */
	readonly filePlacementGuidance?: string | undefined
	/** True when a tool in this turn's roster is deferred behind `search_tools`. */
	readonly toolsDeferred: boolean
	/** See {@link SessionPromptTurn.planInReminders}. */
	readonly planInReminders?: boolean
	/** See {@link SessionPromptTurn.settingsInReminders}. */
	readonly settingsInReminders?: boolean
	/** See {@link SessionPromptTurn.nobodyToAsk}. */
	readonly nobodyToAsk?: boolean
	/** True when this turn has `hand_back_task` and nobody to ask. */
	readonly handBack?: boolean
	readonly permissionMode?: string | undefined
	/** The plan file path when the session has a plan mode. */
	readonly planPath?: string | undefined
	readonly extraSystem?: string | undefined
	readonly systemNote?: string | undefined
	/** See {@link SessionPromptFacts.systemOverride}. */
	readonly systemOverride?: string | undefined
	readonly skillsOverflowNote?: string | null | undefined
	/** See {@link SessionPromptFacts.closingSummary}. */
	readonly closingSummary?: boolean | undefined
	/** See {@link SessionPromptFacts.outputStyle}. */
	readonly outputStyle?: string | undefined
	/** See {@link SessionPromptFacts.attribution}. */
	readonly attribution?: string | undefined
}

/** What a session knows when it builds a turn's prompt, whichever path builds it. */
export interface SessionPromptFacts {
	readonly hostName?: string | undefined
	readonly browserDesktopRouting?: string | null | undefined
	readonly browserWebTask?: string | null | undefined
	readonly palBlock?: string | undefined
	readonly environment?: string | undefined
	readonly withheldTools?: readonly string[] | undefined
	/** `--tools`: the only tools on offer; absent offers every tool. */
	readonly onlyTools?: readonly string[] | undefined
	/** `--system-prompt`: replaces the composed sections; see `composeSessionSystemPrompt`. */
	readonly systemOverride?: string | undefined
	readonly conversationSessions?: unknown
	/** Written once at session start, so the prefix stays byte-stable. */
	readonly memoryGuidance?: string | undefined
	/** For a session with a person typing at it; see `SHELL_ESCAPE_GUIDANCE`. */
	readonly shellEscapeGuidance?: string | undefined
	/** See {@link SessionPromptInput.secretPromptGuidance}. */
	readonly secretPromptGuidance?: string | undefined
	/** See {@link SessionPromptInput.filePlacementGuidance}. */
	readonly filePlacementGuidance?: string | undefined
	readonly toolLoading?: 'eager' | 'deferred' | undefined
	/** Tools sent with their schema in every request: no note says they wait behind a search. */
	readonly eagerTools?: readonly string[] | undefined
	/**
	 * Every tool this session holds, deferred ones included. A line about a tool
	 * that is not among them is left out; absent, what is not withheld counts.
	 */
	readonly mountedTools?: readonly string[] | undefined
	/** True when any tool in the toolset this turn sends is deferred. */
	readonly anyToolDeferred: boolean
	readonly planPath?: string | undefined
	readonly skillsOverflowNote?: string | null | undefined
	/** `false` leaves the closing rule out of the reply rules; absent keeps them whole. */
	readonly closingSummary?: boolean | undefined
	/** The session may hand a task back with `hand_back_task`. */
	readonly handBack?: boolean | undefined
	/** A reply-style note the person wrote; absent or empty adds nothing. */
	readonly outputStyle?: string | undefined
	/** Text commits and pull request descriptions end with; absent or empty adds nothing. */
	readonly attribution?: string | undefined
}

/** What differs between one turn and another that holds the same facts. */
export interface SessionPromptTurn {
	/**
	 * Reminders tell this turn about plan mode, so the prefix does not (and does
	 * not change when the mode does).
	 */
	readonly planInReminders?: boolean
	/** Reminders say the reply style, so the prefix does not. */
	readonly settingsInReminders?: boolean
	/**
	 * No person can answer during this turn (no question card and no permission
	 * prompt): a step that needs a yes is left undone and said.
	 */
	readonly nobodyToAsk?: boolean
	readonly permissionMode?: string | undefined
	readonly extraSystem?: string | undefined
	readonly systemNote?: string | undefined
}

/**
 * The composer's input for one turn. Both assembly sites go through this, so
 * the flags derived from the session's options (delegation, evidence, deferred
 * tools) have one definition and cannot drift between a new turn and a resume.
 */
export function sessionPromptInput(
	facts: SessionPromptFacts,
	turn: SessionPromptTurn,
): SessionPromptInput {
	const toolOffered = (name: string) =>
		!facts.withheldTools?.includes(name) && toolOnOffer(facts.onlyTools, name)
	const toolsDeferred =
		facts.onlyTools?.length !== 0 && (facts.toolLoading === 'deferred' || facts.anyToolDeferred)
	const withNote = <T extends string | null | undefined>(
		section: T,
		note: Parameters<typeof deferredNote>[0],
	): T => {
		const line = section && toolsDeferred ? deferredNote(note, facts.eagerTools ?? []) : undefined
		return line ? (`${section}\n${line}` as T) : section
	}
	return {
		hostName: facts.hostName,
		browserDesktopRouting: facts.browserDesktopRouting,
		browserWebTask: withNote(facts.browserWebTask, BROWSER_DEFERRED_NOTE),
		palBlock: facts.palBlock,
		environment: facts.environment,
		delegationAvailable: toolOffered(AGENT_LAUNCH_TOOL),
		toolOffered,
		mountedTools: facts.mountedTools,
		systemOverride: facts.systemOverride,
		conversationEvidence: withNote(
			facts.conversationSessions &&
				toolOffered('search_conversation') &&
				toolOffered('read_conversation')
				? CONVERSATION_EVIDENCE_GUIDANCE
				: undefined,
			CONVERSATION_DEFERRED_NOTE,
		),
		memoryGuidance: withNote(facts.memoryGuidance, MEMORY_DEFERRED_NOTE),
		shellEscapeGuidance: facts.shellEscapeGuidance,
		secretPromptGuidance: toolOffered('bash') ? facts.secretPromptGuidance : undefined,
		filePlacementGuidance: ['bash', 'powershell', 'edit', 'write'].some(toolOffered)
			? facts.filePlacementGuidance
			: undefined,
		toolsDeferred,
		planInReminders: turn.planInReminders,
		settingsInReminders: turn.settingsInReminders,
		nobodyToAsk: turn.nobodyToAsk,
		handBack: facts.handBack === true && toolOffered('hand_back_task'),
		permissionMode: turn.permissionMode,
		planPath: facts.planPath,
		extraSystem: turn.extraSystem,
		systemNote: turn.systemNote,
		skillsOverflowNote: toolOffered('skill') ? facts.skillsOverflowNote : undefined,
		closingSummary: facts.closingSummary,
		outputStyle: facts.outputStyle,
		attribution: facts.attribution,
	}
}

/** The person's reply style, as a note that sits under the working rules. */
export function replyStyleNote(style: string | undefined): string | undefined {
	const text = style?.trim()
	if (!text) return undefined
	return `### Reply style\nThe person asked for replies to read this way: ${text}\nFollow it for wording and layout. It never overrides the working rules above or what the person asks for in a message.`
}

/** The text commits and pull request descriptions end with. */
export function attributionNote(text: string | undefined): string | undefined {
	const line = text?.trim()
	if (!line) return undefined
	return `### Commit and pull request text\n- When you write a commit message or a pull request description at the person's request, end it with this text on its own lines, exactly as given:\n${line}`
}

// The dedicated-tool advice compares file tools with shell equivalents.
function filterFileToolGuidance(doctrine: string, toolOffered: (name: string) => boolean): string {
	const fileTools = ['read', 'grep', 'glob', 'edit', 'write', 'bash']
	return doctrine
		.split('\n')
		.filter((line) => fileTools.every((name) => !line.includes(`\`${name}\``) || toolOffered(name)))
		.join('\n')
}

export function composeSessionSystemPrompt(input: SessionPromptInput): string | undefined {
	// `--system-prompt`: the person's text stands where Namzu's identity, working
	// rules, guidance and environment sections would. What this turn itself adds
	// (a mode note, a hook's notice) still follows it.
	if (input.systemOverride !== undefined) {
		return (
			[input.systemOverride, input.extraSystem, input.systemNote]
				.filter((s): s is string => Boolean(s))
				.join('\n\n') || undefined
		)
	}
	const toolOffered = input.toolOffered
	const sections: (string | null | undefined)[] = [
		composeIdentity(
			(name) =>
				name === AGENT_LAUNCH_TOOL
					? input.delegationAvailable
					: (toolOffered?.(name) ?? true) && (input.mountedTools?.includes(name) ?? true),
			input.hostName,
			input.agentName ?? activeAgentName(),
		),
		toolOffered
			? filterFileToolGuidance(NAMZU_WORKING_DOCTRINE, toolOffered)
			: NAMZU_WORKING_DOCTRINE,
		input.nobodyToAsk
			? unansweredRules('Nobody can answer during this run.', { handBack: input.handBack })
			: undefined,
		replyRules({ closing: input.closingSummary }),
		input.hostName?.endsWith(' Desktop') ? PLAIN_REPLY_GUIDANCE_DESKTOP : undefined,
		input.settingsInReminders ? undefined : replyStyleNote(input.outputStyle),
		attributionNote(input.attribution),
		input.browserDesktopRouting,
		input.browserWebTask,
		// A terminal command: said only where a person types at the session and
		// there is a shell to run it in. Other applications have their own place
		// for adding a server.
		input.shellEscapeGuidance && (toolOffered?.('bash') ?? true) ? MCP_ADD_GUIDANCE : undefined,
		input.palBlock,
		input.filePlacementGuidance,
		'Remembered file content may be stale. Re-read files named in a change reminder, and verify remembered values on disk when the task depends on their current state.',
		input.memoryGuidance,
		input.shellEscapeGuidance,
		input.secretPromptGuidance,
		input.questionGuidance,
		// Whenever anything is deferred: a deferred tool the model was never
		// told how to load is a tool it does not have.
		input.toolsDeferred ? DEFERRED_TOOL_GUIDANCE : undefined,
		// Present only while the turn runs under `plan`, and only for a host with
		// no reminders: where reminders say the mode they are its single source, so
		// a toggle leaves the cached prefix alone.
		input.permissionMode === 'plan' && !input.planInReminders
			? input.planPath
				? NAMZU_PLAN_FILE_DOCTRINE
				: NAMZU_PLAN_MODE_DOCTRINE
			: undefined,
		input.environment,
		input.extraSystem,
		input.systemNote,
		input.skillsOverflowNote,
	]
	return sections.filter((s): s is string => Boolean(s)).join('\n\n') || undefined
}
