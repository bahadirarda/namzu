import { builtinCommandArguments } from '@namzu/sdk'
import type { TerminalNotificationEvent, TerminalNotificationMethod } from '../../config/schema.js'
import { pathRuleTools } from '../../permissions/path-rules.js'
import { sanitizeLine } from './desktop/sanitize.js'
import { resolveNotificationMethod, tmuxPassthrough } from './method.js'

/** What the question on screen wants a yes, or an answer, for. */
export type TerminalAsk = 'command' | 'file' | 'question' | 'plan' | 'review'

/** A semantic TUI moment, before it is rendered for a terminal protocol. */
export type TerminalNotification = (
	| { readonly kind: 'approval-required'; readonly ask?: TerminalAsk }
	/** A finished turn left alone for a minute; see `idle.ts`. */
	| { readonly kind: 'idle-prompt' }
	| {
			readonly kind: 'turn-settled'
			readonly outcome: 'completed' | 'stopped' | 'failed'
	  }
) & {
	/** The conversation's name, as the terminal title shows it; absent until it has one. */
	readonly conversation?: string
}

/**
 * What a permission question is for, from the tools it asks about: one kind when
 * they all agree, a plain review otherwise.
 */
export function permissionAsk(toolNames: readonly string[]): TerminalAsk {
	const commands = builtinCommandArguments()
	if (toolNames.length === 0) return 'review'
	if (toolNames.every((name) => name === 'exit_plan_mode')) return 'plan'
	if (toolNames.every((name) => commands.has(name))) return 'command'
	const files = pathRuleTools('edit')
	return toolNames.every((name) => files.includes(name)) ? 'file' : 'review'
}

export interface TerminalNotificationOutput {
	readonly isTTY?: boolean
	readonly write: (data: string) => void
	/** What `auto` reads to tell the terminal; the process environment unless given. */
	readonly env?: Readonly<Record<string, string | undefined>>
}

export type TerminalNotificationResult =
	| { readonly kind: 'request-sent' }
	| { readonly kind: 'unavailable'; readonly detail: string }
	| { readonly kind: 'write-failed'; readonly detail: string }

/**
 * What an unset `tui.notifications` sends: the notices that bring you back to
 * Namzu. `agent-message` (the model's own `push_notification`) is never in it.
 */
export const DEFAULT_TERMINAL_NOTIFICATIONS: readonly TerminalNotificationEvent[] = [
	'turn-settled',
	'approval-required',
	'idle-prompt',
]

/** Whether one configured setting includes this semantic event. */
export function terminalNotificationEnabled(
	setting: boolean | readonly TerminalNotificationEvent[] | undefined,
	notification: TerminalNotification,
): boolean {
	// Unset means the three notices that bring you back; `false` is none.
	// `true` keeps meaning the two moments it always meant, without the idle
	// notice, which a list asks for by name: `['idle-prompt']`.
	if (setting === undefined) return DEFAULT_TERMINAL_NOTIFICATIONS.includes(notification.kind)
	if (setting === true) return notification.kind !== 'idle-prompt'
	if (!Array.isArray(setting)) return false
	return setting.includes(notification.kind)
}

/** Whether the setting lets the model raise a notification (`agent-message`, by name). */
export function agentNotificationEnabled(
	setting: boolean | readonly TerminalNotificationEvent[] | undefined,
): boolean {
	return Array.isArray(setting) && setting.includes('agent-message')
}

/**
 * Send one notification request through Ink's stdout: a fixed sentence and the
 * conversation's name. No command, file or reply text goes into it.
 *
 * Neither protocol acknowledges that a terminal displayed anything. Success
 * therefore means only that the request was written, never that a desktop
 * notification appeared or a bell was audible.
 */
export function writeTerminalNotification(
	notification: TerminalNotification,
	method: TerminalNotificationMethod,
	output: TerminalNotificationOutput,
): TerminalNotificationResult {
	if (!output.isTTY) {
		return { kind: 'unavailable', detail: 'stdout is not an interactive terminal' }
	}

	return emitTerminalNotification(notificationText(notification), method, output)
}

/** The same notice as a title and a body, for the operating system's own notifier. */
export function desktopNotice(notification: TerminalNotification): { title: string; body: string } {
	return { title: TITLE, body: notificationText(notification) }
}

/**
 * Send one line the model wrote (the `push_notification` tool) through the same
 * protocols. The line is made safe first: an escape or bell inside it would end
 * the request early and let the rest run as terminal input.
 */
export function writeAgentTerminalNotification(
	message: string,
	method: TerminalNotificationMethod,
	output: TerminalNotificationOutput,
): TerminalNotificationResult {
	if (!output.isTTY) {
		return { kind: 'unavailable', detail: 'stdout is not an interactive terminal' }
	}
	const text = sanitizeLine(message, 200)
	if (text === '') return { kind: 'unavailable', detail: 'the message is empty' }
	return emitTerminalNotification(text, method, output)
}

function emitTerminalNotification(
	text: string,
	method: TerminalNotificationMethod,
	output: TerminalNotificationOutput,
): TerminalNotificationResult {
	try {
		const { method: protocol, passthrough } = resolveNotificationMethod(
			method,
			output.env ?? process.env,
		)
		const write = (sequence: string): void =>
			output.write(passthrough ? tmuxPassthrough(sequence) : sequence)
		if (protocol === 'bel') write('\x07')
		else if (protocol === 'kitty') {
			// Kitty's notification protocol (OSC 99): title, body, then a request
			// to focus the window when the notice is clicked, all under one id.
			const id = nextKittyId()
			write(`\x1b]99;i=${id}:d=0:p=title;${TITLE}\x07`)
			write(`\x1b]99;i=${id}:p=body;${text}\x07`)
			write(`\x1b]99;i=${id}:d=1:a=focus;\x07`)
		} else if (protocol === 'ghostty') write(`\x1b]777;notify;${TITLE};${text}\x07`)
		else write(`\x1b]9;${TITLE}: ${text}\x07`)
		return { kind: 'request-sent' }
	} catch (err) {
		return {
			kind: 'write-failed',
			detail: err instanceof Error ? err.message : String(err),
		}
	}
}

const TITLE = 'Namzu'

let kittyId = 0
/** Kitty groups the three writes of one notice by a small integer id. */
function nextKittyId(): number {
	kittyId = (kittyId + 1) % 10_000
	return kittyId
}

/** Longest conversation name put in a notice: as long as the terminal title shows. */
const CONVERSATION_NAME_MAX = 100

function notificationText(notification: TerminalNotification): string {
	// The name is data from a person or a model: an escape or bell in it would end the sequence.
	const name = sanitizeLine(notification.conversation ?? '', CONVERSATION_NAME_MAX)
	return name === '' ? sentence(notification) : `${sentence(notification)} · ${name}`
}

const ASK_SENTENCES: Readonly<Record<TerminalAsk, string>> = {
	command: 'approval required to run a command',
	file: 'approval required to change a file',
	question: 'a question is waiting for your answer',
	plan: 'a plan is waiting for your approval',
	review: 'approval required',
}

function sentence(notification: TerminalNotification): string {
	if (notification.kind === 'approval-required') {
		return ASK_SENTENCES[notification.ask ?? 'review']
	}
	if (notification.kind === 'idle-prompt') return 'waiting for your input'
	switch (notification.outcome) {
		case 'completed':
			return 'turn completed'
		case 'stopped':
			return 'turn needs attention'
		case 'failed':
			return 'turn failed'
	}
}
