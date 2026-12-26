/**
 * What a system notification says about one waiting request, and whether it can be answered there.
 *
 * A notification shows outside the app, on a locked screen and to whoever is looking, and it holds
 * only a line or two. So there are two sets of words: `sentence`, which holds nothing from the
 * conversation, and `text`, which names what is asked and is for an unlocked screen only. A request
 * gets buttons only where `text` names the whole of it; everything else is answered on its card.
 */
import { COMMAND_TOOLS, DELETE_TOOLS, FILE_TOOLS, riskyCommand } from './conversation-allows.js'
import type { PermissionView } from './protocol.js'

export interface NoticeAsk {
	/**
	 * The kind of ask where it has a sentence of its own, with nothing from the conversation in it.
	 * Absent, the notification keeps its one plain sentence.
	 */
	sentence?: string
	/** What is asked: a command, a path, an address, a question. Absent where a line cannot say it. */
	text?: string
	/** The person can allow or deny it from the notification, having read all of `text`. */
	answerable: boolean
}

/** How much of a command, path or address a notification shows. */
export const NOTICE_SUBJECT_MAX = 160

type Call = PermissionView['calls'][number]

/** Tools that only look: what each does, and the argument that says at what. */
const LOOKING: Readonly<Record<string, { verb: string; keys: readonly string[] }>> = {
	read: { verb: 'read', keys: ['path', 'file_path', 'filePath'] },
	view_image: { verb: 'read', keys: ['path', 'file_path', 'filePath'] },
	glob: { verb: 'search', keys: ['pattern'] },
	grep: { verb: 'search', keys: ['pattern'] },
	web_fetch: { verb: 'fetch', keys: ['url'] },
	web_search: { verb: 'search', keys: ['query'] },
}

/** Arguments of a command that change neither what runs nor where. */
const INERT = new Set(['command', 'description', 'timeout', 'run_in_background'])

/** Characters that draw as nothing or reorder what is around them, apart from tabs and line breaks. */
const UNSEEN = /(?![\t\n\r])[\p{Cc}\p{Cf}]/u

function argument(call: Call, keys: readonly string[]): string | undefined {
	const input = call.input
	if (typeof input !== 'object' || input === null) return undefined
	for (const key of keys) {
		const value = (input as Record<string, unknown>)[key]
		if (typeof value === 'string' && value.trim()) return value
	}
	return undefined
}

function inFolder(path: string, folder: string | undefined): string {
	const root = folder?.replace(/[\\/]+$/u, '')
	if (!root || !path.startsWith(root)) return path
	const rest = path.slice(root.length)
	return /^[\\/]./u.test(rest) ? rest.slice(1) : path
}

/** The command comes with nothing else that changes it, such as another folder to run in. */
function bare(call: Call): boolean {
	if (typeof call.input !== 'object' || call.input === null) return false
	return Object.entries(call.input).every(
		([key, value]) =>
			INERT.has(key) || value === undefined || value === null || value === false || value === '',
	)
}

/**
 * One line of at most {@link NOTICE_SUBJECT_MAX} characters; `whole` says nothing was left out,
 * the spacing inside it included.
 */
function oneLine(value: string): { line: string; whole: boolean } {
	const line = value
		.trim()
		.replace(/\s*[\r\n]+\s*/gu, ' ⏎ ')
		.replace(/\s+/gu, ' ')
	const characters = Array.from(line)
	return characters.length <= NOTICE_SUBJECT_MAX
		? { line, whole: !/\n\s*\n|[^\S\r\n]{2}|\t/u.test(value.trim()) }
		: {
				line: `${characters.slice(0, NOTICE_SUBJECT_MAX).join('').trimEnd()}…`,
				whole: false,
			}
}

export function noticeAsk(
	request: PermissionView,
	{ name, folder }: { name: string; folder?: string | undefined },
): NoticeAsk {
	const plain: NoticeAsk = { answerable: false }
	const only = (sentence: string): NoticeAsk => ({ sentence, answerable: false })
	// A plan, and saving a skill or a scheduled task, are read on their cards.
	if (request.planApproval || request.skillSave || request.scheduleReview) return plain
	if (request.question) {
		const asked = request.question.questions[0]?.question
		// Only read, never answered from here, so it is shown as it is written.
		return asked?.trim() ? { text: oneLine(asked).line, answerable: false } : plain
	}
	const [call, another] = request.calls
	// A yes to these lasts longer than one call, and one line cannot name several calls.
	if (!call || another || request.appRequest || request.sharesScreen) return plain
	const tool = call.name.toLowerCase()
	const open = `Open ${name} to review.`
	if (DELETE_TOOLS.has(tool)) return only(`${name} wants to delete a file. ${open}`)
	if (tool === 'workflow') return only(`${name} wants to run a workflow. ${open}`)
	if (call.settingChange || call.computer) return plain

	const command = COMMAND_TOOLS.has(tool)
	const file = FILE_TOOLS.has(tool)
	const looking = LOOKING[tool]
	const verb = command ? 'run' : file ? (tool === 'write' ? 'write' : 'edit') : looking?.verb
	// Any other tool (a connector, the browser, the computer, a message) may send or pay, and what
	// it would send is on the card.
	if (!verb) return plain
	const subject = argument(
		call,
		command ? ['command'] : file ? ['path', 'file_path', 'filePath'] : (looking?.keys ?? []),
	)
	if (subject === undefined || UNSEEN.test(subject)) return plain
	// Only a path is named from the project's folder; a pattern or an address stays as it is.
	const path = file || looking?.keys[0] === 'path'
	const named = path ? inFolder(subject, folder) : subject
	const { line, whole } = oneLine(named)
	// A search whose line leaves out where it looks is not the whole ask.
	const elsewhere = looking?.keys[0] === 'pattern' && argument(call, ['path']) !== undefined
	return {
		text: `Allow ${name} to ${verb} ${line}?`,
		answerable:
			whole &&
			// A space at either end of a name makes it another name, and the line does not show it.
			(command || named === named.trim()) &&
			!elsewhere &&
			(!command || bare(call)) &&
			call.alwaysAsk !== true &&
			call.personOnly !== true &&
			// A command that deletes or cannot be taken back is read on its card.
			!(command && (call.isDestructive || riskyCommand(subject))),
	}
}
