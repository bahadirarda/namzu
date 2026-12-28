/**
 * Checking a change in the browser, for a project that has a development server written down in
 * `.namzu/launch.json`: how to do it, said once, and a reminder after the first web file a reply
 * changes. Both are for the model alone, and neither holds a reply back.
 */

import type { Message } from '@namzu/sdk'

import { autoVerifyOf, readLaunchFile } from '../integrations/dev-servers/launch-file.js'
import { frameReminder, reminderKindOf } from './frame.js'
import { snapshotReminders } from './snapshot.js'

const RULES = `This project starts its app from .namzu/launch.json. After a change of yours that the page could show (something the server renders, serves or logs), check it in the browser yourself before you say it works:
1. Start the server with dev_server if it is not running, unless the person stopped it. Reload the page unless it updates itself.
2. Look for errors the page logged (browser read_console), requests that failed (read_network) and errors in the server's log (dev_server logs with errors).
3. Read the page, and try what you changed with browser_act.
4. Only when you changed layout or colours, look at another size or in the dark (browser resize).
5. Fix what you find and check again. Then show what you saw: a screenshot, or what the log or a request returned.
Do not check tests, types, tooling, code that runs elsewhere or work you have not finished, and leave out a step that does not apply. Never ask the person to check it for you.`

const OFF =
	'The person turned automatic checking off for this project. Do not open the app to check your changes unless they ask.'

const GONE =
	'.namzu/launch.json no longer names a server, so what you were told about checking changes in the browser no longer applies.'

const WEB_FILE = /\.(?:[jt]sx?|vue|svelte|astro|s?css|less|html?)$/iu
/** A design canvas of its own, not a page of the app. */
const NOT_A_PAGE = /\.dc\.html$/iu
const WRITES = new Set(['edit', 'write'])

/** The messages of the reply under way: those after the person's latest, a steering one aside. */
function thisReply(messages: readonly Message[]): readonly Message[] {
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i] as Message
		if (message.role !== 'user') continue
		if (message.source === undefined || message.source.type === 'goal-round')
			return messages.slice(i + 1)
	}
	return messages
}

/** Whether a web file was changed, by a call that succeeded. */
function changedAWebFile(messages: readonly Message[]): boolean {
	const asked = new Set<string>()
	for (const message of messages) {
		if (message.role === 'assistant') {
			for (const call of message.toolCalls ?? []) {
				if (!WRITES.has(call.function.name)) continue
				try {
					const input = JSON.parse(call.function.arguments) as Record<string, unknown>
					const path = input.path ?? input.file_path
					if (typeof path === 'string' && WEB_FILE.test(path) && !NOT_A_PAGE.test(path))
						asked.add(call.id)
				} catch {
					// A call that could not be read changed nothing.
				}
			}
		} else if (message.role === 'tool' && !message.isError && asked.has(message.toolCallId))
			return true
	}
	return false
}

export interface WebCheckInput {
	readonly messages: readonly Message[]
	/** Ask only for what stands, after a compaction took it. */
	readonly standingOnly: boolean
	/** The conversation's project folder. */
	readonly root: string
	/** Which development servers run for that folder, told the names its launch file has. */
	readonly running: (named: readonly string[]) => Running
}

/** `stopped`: none of this conversation's runs because the person stopped it. */
export interface Running {
	readonly mine: boolean
	readonly others: boolean
	readonly stopped: boolean
}

/** `on` and `off` for a project whose file names a server; undefined for any other. */
async function stateOf(
	root: string,
): Promise<{ readonly is: 'on' | 'off'; readonly named: readonly string[] } | undefined> {
	try {
		const file = await readLaunchFile(root)
		if (!file || file.entries.length === 0) return undefined
		const named = file.entries.map((entry) => entry.name)
		return { is: (await autoVerifyOf(root)) ? 'on' : 'off', named }
	} catch {
		return undefined
	}
}

function wording(running: Running): string {
	const then =
		'check the change in the browser before you end this reply, unless the page cannot show it. This note is for you alone.'
	if (running.mine)
		return `You changed a web file and a development server of this conversation is running: ${then}`
	if (running.stopped)
		return 'You changed a web file, and the person stopped the development server of this conversation: do not start one to check the change unless they ask. This note is for you alone.'
	if (running.others)
		return `You changed a web file. A development server for this folder is running in another conversation: leave it, start your own with dev_server (it takes another port if that one is used), and ${then}`
	return `You changed a web file and no development server is running: start one with dev_server and ${then}`
}

export async function webCheckReminders(input: WebCheckInput): Promise<string[]> {
	const state = await stateOf(input.root)
	const out = snapshotReminders({
		messages: input.messages,
		kind: 'web-check-rules',
		tag: 'web-check',
		first: 'About checking your changes in this project. It needs no announcement.',
		changed:
			'How your changes are checked changed. This replaces what you were told before; it needs no announcement.',
		sections: [
			{
				key: 'rules',
				text: state?.is === 'on' ? RULES : state?.is === 'off' ? OFF : null,
				gone: GONE,
			},
		],
	})
	if (input.standingOnly || state?.is !== 'on') return out
	const reply = thisReply(input.messages)
	if (reply.some((message) => reminderKindOf(message) === 'web-check')) return out
	if (changedAWebFile(reply))
		out.push(frameReminder('web-check', wording(input.running(state.named))))
	return out
}
