import { SCREEN_GOES_TO_PROVIDER, alwaysAllowNote } from '../shared/computer-protocol.js'
import {
	COMMAND_TOOLS,
	DELETE_TOOLS,
	FILE_TOOLS,
	riskyCommand,
} from '../shared/conversation-allows.js'
import { PERMISSION_FEEDBACK_MAX, pageWords } from '../shared/permission-protocol.js'
import type {
	PermissionPreview,
	PermissionView,
	SedEditView,
	WorkflowReviewView,
} from '../shared/protocol.js'
import { fullPath } from './activity-actions.js'
import { changeTotals } from './changes-totals.js'
import { displayPath, projectRelative } from './path-display.js'

type Call = PermissionView['calls'][number]

export type ApprovalKind = 'edit' | 'create' | 'delete' | 'command' | 'other'

export interface ApprovalCardModel {
	kind: ApprovalKind
	title: string
	fileName?: string
	/** The full path, for the tooltip. */
	path?: string
	/** The diff to draw: the real preview, or the fragment the call itself carries. */
	diff?: { path: string; before: string; after: string; fragment: boolean }
	added?: number
	removed?: number
	/** The engine cut the preview to a bounded size; the counts cover only what is shown. */
	cut?: true
	/** A file change from an engine that sent no preview: the card says so. */
	previewMissing: boolean
	/** The call writes a whole file rather than editing part of one. */
	write?: boolean
	/** The file already holds exactly what the call would write. */
	unchanged?: boolean
	/** A write to a path that already holds a file. Unknown without a preview. */
	overwrites?: boolean
	command?: string
	/** For a command that is one `sed -i` of plain substitutions: what it changes in each file. Preview only. */
	sedEdit?: SedEditView
	/** What the command is for, in the model's own words: the card's headline. Absent when it said nothing useful. */
	headline?: string
	/** The agent could not read what the command will run; only the person can answer. */
	unread?: true
	/** Why the agent asks about this command, in its own one sentence. Absent when it gave none. */
	askReason?: string
	/** The script file the command runs, as the command names it, when it names one. */
	script?: { name: string; path: string }
	/** The text a message to a Pal would carry, drawn whole rather than summarised. */
	message?: string
	/** Who the message is for, when the Pal list names it. */
	palName?: string
	/** A readable summary of any other tool's arguments. */
	entries: { label: string; value: string }[]
	destructive: boolean
	/** The one-time question that an application needs the keyboard and mouse for a moment. */
	/** The engine's question that needs the person's own answer: the real keyboard and mouse for a moment, or a browser window to click and type in. */
	screenMoment?: { app: string; browser?: true }
	/** The question whether Namzu may use these applications in this conversation. */
	appAccess?: { apps: string[]; browser?: true; look?: true }
	/** The site a question about reading a page is about. */
	site?: string
	/** A change to one of the person's settings: its name and the old and new value in Settings' words. */
	settingChange?: { setting: string; from: string; to: string }
	/** The start of a workflow: what it is, its steps and limits, and the script behind a disclosure. */
	workflow?: WorkflowReviewView
	/** An act on a page in the browser: the card shows the page's own words for it. */
	page?: true
	/** Titles of the other calls of the same batch, which one answer covers. */
	others: string[]
}

const VALUE_MAX = 240
/** The name of the tool an ordinary conversation uses to message a Pal. */
export const PAL_MESSAGE_TOOL = 'send_pal_message'
/** The request the engine sends when an application needs the real keyboard and mouse for a moment. */
export const SCREEN_MOMENT_TOOL = 'screen_moment'
/** The request the engine sends when Namzu asks to click and type in the person's own browser window. */
export const BROWSER_WINDOW_TOOL = 'browser_window'

/** The application a screen-moment call names, in words a person reads. */
function screenApp(call: Call): string {
	const app = record(call.input) && typeof call.input.app === 'string' ? call.input.app.trim() : ''
	return app || 'an application'
}

/** What saying yes lets happen, and for how long. */
export function screenMomentNote(app: string): string {
	return `Namzu needs your keyboard and mouse for a moment to use ${app}. It cannot do this in the background. Your window and pointer are put back afterwards, and Escape stops it. A yes covers ${app} for the rest of this conversation; another application is asked again.`
}

/** What saying yes to a browser window lets happen, and for how long. */
export function browserWindowNote(app: string): string {
	return `Namzu clicks and types in ${app} like in any other app, so it can act where you are signed in. Namzu is told to ask before it sends, deletes, pays, accepts terms or changes admin settings, and it does not type into a password field. A yes to a named window covers that window for the rest of this conversation.`
}

const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)

export function baseName(path: string): string {
	const trimmed = path.replace(/[\\/]+$/, '')
	return trimmed.split(/[\\/]/).pop() || trimmed || path
}

/** What each tool does, as a verb phrase that completes "Waiting to ...". */
const TOOL_VERBS: Readonly<Record<string, string>> = {
	write_stdin: 'send input to a terminal',
	web_fetch: 'read a web page',
	web_search: 'search the web',
	read: 'read a file',
	glob: 'find files',
	grep: 'search the files',
	ls: 'list a folder',
	view_image: 'look at an image',
	save_memory: 'save a note',
	update_memory: 'change a note',
	delete_memory: 'delete a note',
	read_memory: 'look through notes',
	search_memory: 'look through notes',
	search_docs: 'search the documentation',
	search_tools: 'look for a tool',
	create_task: 'add a task',
	task_create: 'add a task',
	update_task: 'change a task',
	task_update: 'change a task',
	todo_write: 'update the checklist',
	approve_plan: 'approve the plan',
	consult_advisor: 'ask an advisor',
	update_goal: 'change the goal',
	browser: 'use the browser',
	browser_act: 'use the browser',
	skill: 'use a skill',
	computer_use: 'use your computer',
	rename_conversation: 'rename a conversation',
	pin_conversation: 'pin a conversation',
	archive_conversation: 'archive a conversation',
	unarchive_conversation: 'unarchive a conversation',
}

/**
 * The action a tool stands for, in words a person uses: "read a web page", not "web fetch". A tool
 * from a connected tool server ("mcp__name__tool") is "use a connected tool"; any other name
 * reads as its own words.
 */
function plainName(name: string): string {
	const key = name.trim().toLowerCase()
	const known = TOOL_VERBS[key]
	if (known) return known
	if (/^mcp[_-]/.test(key)) return 'use a connected tool'
	return name.replace(/[_-]+/g, ' ').trim() || 'do this'
}

/** An argument's name as words: "max_results" reads as "max results". */
function plainKey(name: string): string {
	return name.replace(/[_-]+/g, ' ').trim() || 'value'
}

function sentenceCase(value: string): string {
	return value ? value[0]?.toUpperCase() + value.slice(1) : value
}

function clip(text: string): string {
	return text.length > VALUE_MAX ? `${text.slice(0, VALUE_MAX)}…` : text
}

/** The input of a conversation tool with the conversation's title where its id stood. */
function namingConversation(input: unknown, names?: ReadonlyMap<string, string>): unknown {
	if (!record(input) || typeof input.conversation_id !== 'string') return input
	const { conversation_id: id, ...rest } = input
	const title = names?.get(id)
	return title ? { conversation: title, ...rest } : input
}

export function summarizeInput(input: unknown): { label: string; value: string }[] {
	if (!record(input)) {
		if (input === undefined || input === null) return []
		return [{ label: 'Input', value: clip(String(input)) }]
	}
	return Object.entries(input)
		.slice(0, 8)
		.map(([key, value]) => ({
			label: sentenceCase(plainKey(key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase())),
			value:
				typeof value === 'string'
					? clip(value)
					: typeof value === 'number' || typeof value === 'boolean'
						? String(value)
						: clip(JSON.stringify(value) ?? ''),
		}))
}

/** The pieces of a file change a call carries in its own arguments, joined into one before and after. */
function fragmentOf(call: Call): { before: string; after: string } | undefined {
	const input = call.input
	if (!record(input)) return undefined
	const name = call.name.toLowerCase()
	const text = (value: unknown) => (typeof value === 'string' ? value : undefined)
	if (name === 'write') {
		const body = text(input.content) ?? text(input.newStr)
		return body === undefined
			? undefined
			: { before: '', after: body.endsWith('\n') || body === '' ? body : `${body}\n` }
	}
	const pairs: { before: string; after: string }[] = []
	const edits = Array.isArray(input.edits) ? input.edits : [input]
	for (const edit of edits) {
		if (!record(edit)) continue
		const before = text(edit.old_string) ?? text(edit.oldStr)
		const after = text(edit.new_string) ?? text(edit.newStr)
		if (after === undefined) continue
		pairs.push({ before: before ?? '', after })
	}
	if (pairs.length === 0) return undefined
	// A fragment is not a whole file, so it ends in the newline a diff expects rather than
	// drawing "No newline at end of file" under every side.
	const joined = (parts: string[]) => {
		const text = parts.join('\n')
		return text === '' || text.endsWith('\n') ? text : `${text}\n`
	}
	return {
		before: joined(pairs.map((pair) => pair.before)),
		after: joined(pairs.map((pair) => pair.after)),
	}
}

function pathOf(call: Call): string | undefined {
	if (call.preview) return call.preview.path
	if (!record(call.input)) return undefined
	const path = call.input.path ?? call.input.file_path ?? call.input.filePath
	return typeof path === 'string' && path.trim() ? path : undefined
}

function counts(
	before: string,
	after: string,
	path: string,
	cut = false,
	reported?: { added?: number; removed?: number },
) {
	// The engine's own count of the whole change wins over counting what a cut preview holds.
	if (reported && (reported.added !== undefined || reported.removed !== undefined))
		return {
			added: reported.added ?? 0,
			removed: reported.removed ?? 0,
			...(cut ? { cut: true as const } : {}),
		}
	const totals = changeTotals([{ path, before, after, ...(cut ? { cut } : {}) }])
	return {
		added: totals.added,
		removed: totals.removed,
		...(totals.cut ? { cut: true as const } : {}),
	}
}

function fromPreview(preview: PermissionPreview) {
	return {
		path: preview.path,
		before: preview.before ?? '',
		after: preview.after,
		fragment: false,
	}
}

function palNameOf(call: Call, palNames?: ReadonlyMap<string, string>): string | undefined {
	const id = record(call.input) && typeof call.input.palId === 'string' ? call.input.palId : ''
	return palNames?.get(id)?.trim() || undefined
}

/** "Message to Review", or "Message to a Pal" while the Pal's name is unknown. */
function palMessageTitle(call: Call, palNames?: ReadonlyMap<string, string>): string {
	const name = palNameOf(call, palNames)
	return name ? `Message to ${name}` : 'Message to a Pal'
}

export { alwaysAllowNote }

/** What saying yes to an application lets happen, and for how long. */
export function appAccessNote(apps: readonly string[], look = false): string {
	const them = apps.join(' and ')
	const lets = look
		? `Allow lets Namzu see ${them} and click, type and press keys there for the rest of this conversation without asking again. ${SCREEN_GOES_TO_PROVIDER} Your whole screen and your list of windows are asked about separately.`
		: `Allow lets Namzu click, type and press keys in ${them} for the rest of this conversation without asking again.`
	return `${lets} It still asks before steps it recognises as closing, deleting, sending or submitting, and is told to ask before it sends or deletes, but that is no guarantee. Access is to the whole application, every window in it. You can take it back from the conversation details.${look ? '' : ' Allow once covers this step only.'}`
}

export function buildApprovalCard(
	permission: PermissionView,
	palNames?: ReadonlyMap<string, string>,
): ApprovalCardModel {
	if (permission.appRequest && permission.appRequest.apps.length > 0) {
		const apps = permission.appRequest.apps
		const browser = permission.appRequest.browser === true
		const look = permission.appRequest.look === true
		return {
			kind: 'other',
			title: browser
				? `Let Namzu click and type in ${apps.join(' and ')} in this conversation?`
				: `Allow Namzu to ${look ? 'see and ' : ''}use ${apps.join(' and ')} in this conversation?`,
			appAccess: browser ? { apps, browser: true } : { apps, ...(look ? { look: true } : {}) },
			previewMissing: false,
			entries: [],
			destructive: false,
			others: [],
		}
	}
	// Where every call is in the browser, the one that sends, deletes or pays is the one drawn.
	const inBrowser = permission.calls.every((call) => /^browser(?:_act)?$/i.test(call.name))
	const lasting = inBrowser ? permission.calls.find((call) => effectOf(call)) : undefined
	const calls = lasting
		? [lasting, ...permission.calls.filter((call) => call !== lasting)]
		: permission.calls
	const [first, ...rest] = calls
	const others = rest.map((call) => cardTitle(call, palNames))
	if (!first) {
		return {
			kind: 'other',
			title: 'Allow this action?',
			previewMissing: false,
			entries: [],
			destructive: false,
			others,
		}
	}
	// A page of a site nobody listed is asked about as that site.
	if (first.site && permission.calls.every((call) => call.site === first.site)) {
		return {
			kind: 'other',
			title: `Allow Namzu to use ${first.site}?`,
			site: first.site,
			previewMissing: false,
			entries: [],
			destructive: false,
			others,
		}
	}
	const name = first.name.toLowerCase()
	const destructive = permission.calls.some((call) => call.isDestructive)
	const path = pathOf(first)
	const input = record(first.input) ? first.input : undefined

	if (FILE_TOOLS.has(name) && path) {
		const fileName = baseName(path)
		const created = name === 'write' && first.preview?.before === null
		const kind: ApprovalKind = created ? 'create' : 'edit'
		const title = `${created ? 'Create' : name === 'write' ? 'Write' : 'Edit'} ${fileName}?`
		const write = name === 'write'
		if (first.preview) {
			const diff = fromPreview(first.preview)
			return {
				kind,
				title,
				fileName,
				path,
				diff,
				...counts(diff.before, diff.after, path, first.preview.truncated === true, first.preview),
				previewMissing: false,
				...(!created && diff.before === diff.after ? { unchanged: true } : {}),
				...(write ? { write, overwrites: !created } : {}),
				entries: [],
				destructive,
				others,
			}
		}
		const fragment = fragmentOf(first)
		return {
			kind,
			title,
			fileName,
			path,
			...(fragment
				? {
						diff: { path, ...fragment, fragment: true },
						...counts(fragment.before, fragment.after, path),
					}
				: {}),
			previewMissing: true,
			...(write ? { write } : {}),
			entries: [],
			destructive,
			others,
		}
	}

	if (DELETE_TOOLS.has(name) && path) {
		return {
			kind: 'delete',
			title: `Delete ${baseName(path)}?`,
			fileName: baseName(path),
			path,
			previewMissing: false,
			entries: [],
			destructive: true,
			others,
		}
	}

	if (name === 'workflow' && first.workflow) {
		const review = first.workflow
		return {
			kind: 'other',
			title: review.resume ? 'Continue this workflow?' : 'Start a workflow?',
			workflow: review,
			previewMissing: false,
			entries: [],
			destructive: false,
			others,
		}
	}

	if (first.settingChange) {
		const change = first.settingChange
		return {
			kind: 'other',
			title: `Change ${change.setting}?`,
			settingChange: change,
			previewMissing: false,
			entries: [
				{ label: 'Now', value: change.from },
				{ label: 'Change to', value: change.to },
			],
			destructive: false,
			others,
		}
	}

	if (name === BROWSER_WINDOW_TOOL) {
		const app = screenApp(first)
		const windowId = record(first.input) ? first.input.windowId : undefined
		const target = typeof windowId === 'string' ? `${app} window ${windowId}` : app
		return {
			kind: 'other',
			title: `Let Namzu click and type in ${target} in this conversation?`,
			screenMoment: { app, browser: true },
			previewMissing: false,
			entries: [],
			destructive: false,
			others,
		}
	}

	if (name === SCREEN_MOMENT_TOOL) {
		const app = screenApp(first)
		return {
			kind: 'other',
			title: `Let ${app} use your keyboard and mouse for a moment?`,
			screenMoment: { app },
			previewMissing: false,
			entries: [],
			destructive: false,
			others,
		}
	}

	if (name === PAL_MESSAGE_TOOL && typeof input?.body === 'string') {
		const body = input.body
		return {
			kind: 'other',
			title: palMessageTitle(first, palNames),
			message: body,
			...(palNameOf(first, palNames) ? { palName: palNameOf(first, palNames) } : {}),
			previewMissing: false,
			entries: [],
			destructive: false,
			others,
		}
	}

	// Typing into a command that already runs: which one, and exactly what, with line ends and
	// control keys written out so none of them is hidden.
	if (name === 'write_stdin' && typeof input?.chars === 'string') {
		return {
			kind: 'other',
			title: 'Send input to the terminal?',
			previewMissing: false,
			entries: [
				{ label: 'Terminal', value: typeof input.id === 'string' ? clip(input.id) : '' },
				{ label: 'Input', value: JSON.stringify(input.chars) },
			],
			destructive,
			others,
		}
	}

	if (name === 'skill') {
		const skill = typeof input?.name === 'string' ? input.name.trim() : ''
		return {
			kind: 'other',
			title: skill ? `Let Namzu use the \u201c${skill}\u201d skill?` : 'Let Namzu use a skill?',
			previewMissing: false,
			entries: [],
			destructive: false,
			others,
		}
	}

	if (name === BROWSER_ACT) {
		return {
			kind: 'other',
			title: `Allow Namzu to ${actPhrase(first)}?`,
			page: true,
			previewMissing: false,
			entries: actEntries(first),
			destructive,
			others,
		}
	}

	if (name === BROWSER) {
		return {
			kind: 'other',
			title: `Allow Namzu to ${visitPhrase(first)}?`,
			page: true,
			previewMissing: false,
			entries: visitEntries(first),
			destructive,
			others,
		}
	}

	const command = typeof input?.command === 'string' ? input.command : undefined
	if (command !== undefined && (COMMAND_TOOLS.has(name) || !input?.path)) {
		const headline = commandHeadline(input?.description)
		const script = scriptOfCommand(command)
		return {
			kind: 'command',
			title: 'Run this command?',
			command,
			...(headline ? { headline } : {}),
			...(script ? { script } : {}),
			...(first.sedEdit ? { sedEdit: first.sedEdit } : {}),
			...(first.personOnly === true ? { unread: true as const } : {}),
			...(first.askReason ? { askReason: first.askReason } : {}),
			previewMissing: false,
			entries: [],
			destructive,
			others,
		}
	}

	// One yes answers the whole batch: what each connector call is asked for is said with it.
	const reasons = [
		...new Set(
			calls.flatMap((call) =>
				call.askReason && (call === first || call.name.startsWith('mcp__')) ? [call.askReason] : [],
			),
		),
	].join(' ')
	return {
		kind: 'other',
		title: `Allow Namzu to ${plainName(first.name)}?`,
		// Why this one is asked, when the engine said: a file leaving for a connector, a tool that
		// changed since it was always allowed.
		...(reasons ? { askReason: reasons } : {}),
		previewMissing: false,
		entries: summarizeInput(namingConversation(first.input, palNames)),
		destructive,
		others,
	}
}

/**
 * What the model said a command is for, as one plain sentence for the card's headline. A template
 * the model copied ("(one line: ...)") is unwrapped; nothing useful gives nothing.
 */
export function commandHeadline(description: unknown): string | undefined {
	if (typeof description !== 'string') return undefined
	let text = description.replace(/\s+/g, ' ').trim()
	const wrapped = /^\((?:one line:\s*)?(.*)\)$/i.exec(text)
	if (wrapped) text = (wrapped[1] ?? '').trim()
	text = text.replace(/^one line:\s*/i, '').trim()
	if (text.length < 3) return undefined
	return sentenceCase(clip(text))
}

const SCRIPT_EXTENSIONS =
	/\.(?:py|pyw|js|mjs|cjs|ts|ps1|psm1|sh|bash|zsh|bat|cmd|rb|pl|php|lua|r|jl|vbs)$/i

/**
 * The script a command runs: the first word that names a script file (`python "$NAMZU_SCRATCH/x.py"`,
 * `node tools\\run.js`). Read from the command's own text; absent when it runs no script file.
 */
export function scriptOfCommand(command: string): { name: string; path: string } | undefined {
	const words = command.match(/"[^"\r\n]*"|'[^'\r\n]*'|[^\s;&|<>]+/g) ?? []
	for (const word of words) {
		const path = word.replace(/^["']|["']$/g, '')
		if (path.startsWith('-') || !SCRIPT_EXTENSIONS.test(path)) continue
		const name = baseName(path)
		if (name) return { name, path }
	}
	return undefined
}

/**
 * Where the script a command runs is, for "Open script": the file the conversation wrote under that
 * name (newest first), else the path the command gives when it has no variable in it. The command's
 * own `$NAMZU_SCRATCH/x.py` cannot be opened as written; the write that made it knows the real path.
 */
export function scriptFilePath(
	tools: Readonly<
		Record<
			string,
			{ view: { kind: string; path?: string }; facts?: { kind: string; path?: string } }
		>
	>,
	script: { name: string; path: string },
): string | undefined {
	const written = Object.values(tools)
		.map((tool) =>
			tool.view.kind === 'diff' && tool.view.path
				? tool.view.path
				: tool.facts?.kind === 'write' || tool.facts?.kind === 'edit'
					? tool.facts.path
					: undefined,
		)
		.filter((path): path is string => path !== undefined && baseName(path) === script.name)
	const latest = written[written.length - 1]
	if (latest) return latest
	return /[$%~]/.test(script.path) ? undefined : script.path
}

const BROWSER_ACT = 'browser_act'
/** What an act that leaves a lasting mark does, as the call says it. */
const EFFECT_WORDS: Readonly<Record<string, string>> = {
	send: 'send something to',
	delete: 'delete something on',
	pay: 'make a payment on',
}
const ACT_WORDS: Readonly<Record<string, string>> = {
	click: 'click on',
	type: 'type text into',
	fill_form: 'fill in fields on',
	upload: 'upload a file to',
	drag: 'drag on',
}
const BROWSER = 'browser'
/** The actions of `browser` that only read what the page holds. */
const READ_ACTIONS: ReadonlySet<string> = new Set([
	'snapshot',
	'screenshot',
	'wait_for',
	'value',
	'read_console',
	'read_network',
])

/** What a `browser` call does to a tab, where its title does not already say it. */
const MOVE_WORDS: Readonly<Record<string, string>> = {
	back: 'Go back',
	forward: 'Go forward',
	reload: 'Reload the page',
	resize: 'Resize the page',
	scroll: 'Scroll',
	list: 'List the tabs',
	select: 'Switch to a tab',
	close: 'Close a tab',
	new: 'Open a new tab',
}

/** "navigate to https://shop.example": what a `browser` call does, and where if that is known. */
function visitPhrase(call: Call): string {
	const input = record(call.input) ? call.input : {}
	const action = typeof input.action === 'string' ? input.action : ''
	const address = typeof input.url === 'string' ? input.url : undefined
	const site = pageWords(address ? originOf(address) : input.origin, 300) ?? call.browser?.site
	if (!site) return 'use the browser'
	if (action === 'navigate' || action === 'reload') return `navigate to ${site}`
	if (READ_ACTIONS.has(action)) return `read page content on ${site}`
	return `${address ? 'navigate to' : 'access'} ${site}`
}

function visitEntries(call: Call): { label: string; value: string }[] {
	const input = record(call.input) ? call.input : {}
	const word = input.action === 'tabs' ? input.op : input.action
	return typeof word === 'string' && Object.hasOwn(MOVE_WORDS, word)
		? [{ label: 'Action', value: MOVE_WORDS[word] as string }]
		: []
}

function originOf(address: string): string {
	try {
		const url = new URL(address)
		return url.origin === 'null' ? address : url.origin
	} catch {
		return address
	}
}

const ELEMENT_WORDS: Readonly<Record<string, string>> = {
	button: 'Button',
	link: 'Link',
	field: 'Field',
	checkbox: 'Checkbox',
	radio: 'Option',
	list: 'List',
	item: 'Item',
}

const effectOf = (call: Call): string | undefined =>
	record(call.input) &&
	typeof call.input.effect === 'string' &&
	Object.hasOwn(EFFECT_WORDS, call.input.effect)
		? call.input.effect
		: undefined

/** Where the act is: the page as the engine read it, else the origin the call names. */
function actSite(call: Call): string {
	const named = record(call.input) ? call.input.origin : undefined
	return call.browser?.site ?? pageWords(named, 300) ?? 'this page'
}

/** "send something to https://shop.example": what will happen and where. */
function actPhrase(call: Call): string {
	const effect = effectOf(call)
	const action = record(call.input) ? call.input.action : undefined
	const right = record(call.input) && call.input.button === 'right'
	const words = effect
		? EFFECT_WORDS[effect]
		: action === 'click' && right
			? 'right-click on'
			: typeof action === 'string'
				? ACT_WORDS[action]
				: undefined
	return `${words ?? 'act on'} ${actSite(call)}`
}

/** The page's own words, marked as quoted so they never read as ours: no mark inside ends it. */
const quotedWords = (words: string): string =>
	`\u201c${words.replace(/["\u201c\u201d\u201e\u201f\u00ab\u00bb\uff02]/g, "'")}\u201d`

/** What a field holds is the page's, quoted; "hidden" and "empty" are Namzu's own words. */
const fieldValue = (field: { value?: string; hidden?: true }): string =>
	field.hidden ? 'hidden' : field.value ? quotedWords(field.value) : 'empty'

function fieldLine(field: { name?: string; value?: string; hidden?: true }): string {
	const value = fieldValue(field)
	return field.name ? `${quotedWords(field.name)}: ${value}` : value
}

/** What the card of an act says: the control, what goes into it, and what is sent. */
function actEntries(call: Call): { label: string; value: string }[] {
	const input = record(call.input) ? call.input : {}
	const page = call.browser
	const action = typeof input.action === 'string' ? input.action : ''
	const entries: { label: string; value: string }[] = []
	const add = (label: string, value: string | undefined) => {
		if (value) entries.push({ label, value })
	}
	const element = page?.element
	if (element) {
		const name = element.name ? quotedWords(element.name) : 'with no name'
		add(ELEMENT_WORDS[element.kind] ?? 'Item', name)
	}
	// Where the page could not be asked, a press is said by the words the call finds it with.
	if (!element && action === 'click') {
		const target = pageWords(input.name ?? input.text, 80)
		if (target) add(ELEMENT_WORDS[String(input.role)] ?? 'Item', quotedWords(target))
	}
	const first = page?.fields?.[0]
	const written = first ? fieldValue(first) : undefined
	const lines = page?.fields?.map(fieldLine).join('\n')
	if (action === 'type') add('Text', first ? written : pageWords(input.text, 200))
	else if (action === 'fill_form') add('Fill in', lines)
	else if (action === 'select') add('Choose', written)
	else if (action === 'press') add('Key', pageWords(input.key, 40))
	else if (action === 'upload' && typeof input.path === 'string')
		add('File', pageWords(baseName(input.path), 120))
	else if (action === 'dialog') {
		add('Page says', page?.message ? quotedWords(page.message) : undefined)
		add('Answer', input.accept === true ? 'OK' : 'Cancel')
		add('Text', pageWords(input.promptText, 200))
	}
	add('Sends', page?.sends?.map(fieldLine).join('\n'))
	add('To', page?.destination)
	return entries
}

/** One-line title for a call that is only mentioned, not drawn. */
function cardTitle(call: Call, palNames?: ReadonlyMap<string, string>): string {
	const name = call.name.toLowerCase()
	if (name === PAL_MESSAGE_TOOL) return palMessageTitle(call, palNames)
	if (name === BROWSER_ACT) return sentenceCase(actPhrase(call))
	if (name === BROWSER) return sentenceCase(visitPhrase(call))
	if (call.settingChange) return `Change ${call.settingChange.setting}`
	const path = pathOf(call)
	if (FILE_TOOLS.has(name) && path)
		return `${name === 'write' ? 'Write' : 'Edit'} ${baseName(path)}`
	if (DELETE_TOOLS.has(name) && path) return `Delete ${baseName(path)}`
	if (record(call.input) && typeof call.input.command === 'string')
		return `Run ${clip(call.input.command)}`
	return sentenceCase(plainName(call.name))
}

const FEEDBACK_PREFIX = 'The user declined this change and said: '
/** What the person can type, so the note plus its prefix still fits the wire limit. */
export const FEEDBACK_NOTE_MAX = PERMISSION_FEEDBACK_MAX - FEEDBACK_PREFIX.length

/** The text that reaches the model when the person redirects instead of just rejecting. */
export function declineFeedback(note: string): string {
	return `${FEEDBACK_PREFIX}${note.trim()}`
}

/** Why the card has no "before" to show, and what is shown instead, in plain words. */
export function previewNote(model: ApprovalCardModel): string {
	if (model.kind === 'create') return 'This creates a new file.'
	if (model.unchanged) return `No change to ${model.fileName ?? 'the file'}. It already holds this.`
	if (!model.diff) return 'Namzu couldn’t show a preview of this change.'
	return model.write
		? `Namzu couldn’t show what’s in ${model.fileName ?? 'the file'} now. This is what it wants to write.`
		: 'Namzu couldn’t show the whole file. This is the part it wants to change.'
}

/** The caution under a change that removes or replaces something, naming what it touches. */
export function approvalWarning(model: ApprovalCardModel): string {
	const file = model.fileName
	switch (model.kind) {
		case 'delete':
			return file ? `This deletes ${file}.` : 'This deletes a file.'
		case 'edit':
			if (file && model.overwrites) return `This replaces ${file}, which already exists.`
			if (file && model.write) return `This writes over ${file} if it already exists.`
			return file ? `This changes ${file}.` : 'This changes a file.'
		case 'command':
			return 'This command can change or remove files on your computer.'
		default:
			return 'This action can change or remove data.'
	}
}

export { riskyCommand }

/**
 * Tools that act on the person's screen or accounts rather than on the project's files: a card for
 * one never offers to save a rule.
 */
const OUTSIDE_PROJECT_TOOLS = new Set(['computer_use', 'browser', 'browser_act'])

/** A call that changes nothing already on disk: a write to a path that held no file. */
function createsFile(call: Call): boolean {
	return call.name.toLowerCase() === 'write' && call.preview?.before === null
}

/**
 * Whether one call is too consequential to save a rule for: the agent marked it as one it asks about
 * every time, it deletes, it looks like a command that deletes or overwrites, it reaches the screen
 * or the web, or the agent flagged it destructive and it is not a brand-new file (a write whose
 * before cannot be shown might replace one).
 */
function withholdsStandingYes(call: Call): boolean {
	if (call.alwaysAsk === true) return true
	const name = call.name.toLowerCase()
	if (DELETE_TOOLS.has(name) || OUTSIDE_PROJECT_TOOLS.has(name)) return true
	const command = record(call.input) ? call.input.command : undefined
	if (typeof command === 'string' && riskyCommand(command)) return true
	return call.isDestructive && !createsFile(call)
}

/**
 * @deprecated The blanket "Allow for this conversation" is no longer on any card; see
 * `allowOffer`. Nothing in the application reads these two: they stay until the tests that
 * describe the old card are rewritten.
 */
export const CONVERSATION_ALLOWANCE_SCOPE =
	'Applies to this conversation only. Namzu stops asking about most actions in it, deletes and commands included, but still asks before the few things that always need you.'

/** @deprecated See {@link CONVERSATION_ALLOWANCE_SCOPE}. */
export function offersConversationAllowance(permission: PermissionView): boolean {
	if (permission.calls.some((call) => call.name === 'workflow')) return false
	return permission.calls.length > 0 && !permission.calls.some(withholdsStandingYes)
}

export interface ApprovalRuleDraft {
	tool: string
	pattern: string
	target: string
}

/** Suggest a rule only when the settings matcher can name the reviewed input literally. */
export function approvalRuleDraft(
	permission: PermissionView,
	folder?: string,
): ApprovalRuleDraft | undefined {
	const [call] = permission.calls
	if (!call || permission.calls.length !== 1 || withholdsStandingYes(call)) return undefined
	if (!record(call.input)) return undefined

	const { command, path, url } = call.input
	if (
		call.name === 'bash' &&
		typeof command === 'string' &&
		command.trim() === command &&
		/^[\p{L}\p{N}_./-]+(?: +[\p{L}\p{N}_./-]+)*$/u.test(command) &&
		call.input.dangerously_disable_sandbox !== true
	) {
		return { tool: call.name, pattern: command, target: command }
	}
	if (
		call.name === 'write' &&
		call.preview?.before === null &&
		!call.preview.truncated &&
		typeof path === 'string' &&
		path.trim() === path &&
		path !== '' &&
		!path.startsWith('~') &&
		!path
			.replace(/^\.[\\/]/u, '')
			.split(/[\\/]/u)
			.some((part) => part === '.' || part === '..') &&
		!/[*?{}\[\]()<>\r\n]/u.test(path)
	) {
		if ((folder?.startsWith('/') || path.startsWith('/')) && path.includes('\\')) return undefined
		const absolutePath = fullPath(path, folder).replaceAll('\\', '/')
		const previewPath = call.preview.path.replaceAll('\\', '/')
		if (
			absolutePath !== previewPath ||
			/[*?{}\[\]()<>\r\n]/u.test(absolutePath) ||
			absolutePath.trimEnd() !== absolutePath ||
			absolutePath.endsWith('/')
		)
			return undefined
		const pattern = /^[A-Za-z]:\//u.test(absolutePath)
			? absolutePath
			: /^\/[^/]/u.test(absolutePath)
				? `/${absolutePath}`
				: undefined
		if (pattern) return { tool: call.name, pattern, target: absolutePath }
	}
	if (
		call.name === 'web_fetch' &&
		typeof url === 'string' &&
		/^https?:\/\/[^\s*?\\#]+$/u.test(url)
	) {
		const parsed = URL.canParse(url) ? new URL(url) : undefined
		if (parsed && !parsed.username && !parsed.password)
			return { tool: call.name, pattern: url, target: url }
	}
	return undefined
}

/**
 * Whether a bare Enter must not be one keystroke from running the request: a delete, a command that
 * looks like it deletes, or another tool the agent flagged destructive. The card then puts the
 * keyboard on Reject. A file write keeps Enter on Accept even when it replaces a file, because the
 * card already says so in its warning and the diff shows what changes.
 */
export function rejectsFirst(model: ApprovalCardModel, permission: PermissionView): boolean {
	if (model.kind === 'delete') return true
	// The person is using the keyboard when this card appears, so a stray Enter must not allow it.
	if (model.screenMoment || model.appAccess) return true
	// Enter must not start a run of many agents by a stray press.
	if (model.workflow) return true
	return permission.calls.some((call) => {
		if (DELETE_TOOLS.has(call.name.toLowerCase())) return true
		const command = record(call.input) ? call.input.command : undefined
		if (typeof command === 'string' && riskyCommand(command)) return true
		return model.kind === 'other' && call.isDestructive
	})
}

/**
 * Where a command runs, the one fact the foot of its card states. Nothing for any other card: a
 * file change already names its target in the question, and a flag says what is risky about it.
 */
export function approvalConsequence(
	model: ApprovalCardModel,
	folder?: string,
	projectName?: string,
	noProject?: boolean,
): string | undefined {
	if (model.kind !== 'command') return undefined
	// The project's name when there is one; its folder, shortened, when there is not.
	if (noProject) return 'Runs in this conversation’s folder.'
	const where = projectName?.trim() || (folder?.trim() ? displayPath(folder) : undefined)
	return where ? `Runs in ${where}.` : 'Runs on your computer.'
}

/** The full path the sentence above shortens, for the tooltip. */
export function approvalConsequenceTitle(
	model: ApprovalCardModel,
	folder?: string,
): string | undefined {
	if (model.kind === 'command') return folder?.trim() || undefined
	return model.path ? fullPath(model.path, folder) : undefined
}

/**
 * What a request waiting for an answer is about, as the one line of the turn in flight says it:
 * "Waiting to edit session.ts", "Waiting to run command". Built from the request's own call, so it
 * names the action before any row for it exists.
 */
export function waitingLabel(permission: PermissionView | undefined): string {
	const first = permission?.calls[0]
	if (!permission || !first) return 'Waiting for your decision'
	const model = buildApprovalCard(permission)
	if (model.screenMoment || model.appAccess || model.settingChange)
		return 'Waiting for your decision'
	switch (model.kind) {
		case 'command':
			return 'Waiting to run command'
		case 'create':
			return `Waiting to create ${model.fileName ?? 'a file'}`
		case 'delete':
			return `Waiting to delete ${model.fileName ?? 'a file'}`
		case 'edit':
			return `Waiting to ${first.name.toLowerCase() === 'write' ? 'write' : 'edit'} ${model.fileName ?? 'a file'}`
		default:
			return `Waiting to ${plainName(first.name)}`
	}
}

const ELEVATED_COMMAND = /(^|[\s;&|(])sudo\s/i

/** True when a command line asks for elevated rights. */
export function elevatedCommand(command: string): boolean {
	return ELEVATED_COMMAND.test(command)
}

/** An absolute path with its `.` and `..` segments resolved; `undefined` when it climbs above the root. */
function collapseDots(path: string): string | undefined {
	const text = path.replace(/\\/g, '/')
	const drive = /^[A-Za-z]:(?=\/|$)/.exec(text)?.[0] ?? ''
	const parts: string[] = []
	for (const part of text.slice(drive.length).split('/')) {
		if (part === '' || part === '.') continue
		if (part === '..') {
			if (parts.length === 0) return undefined
			parts.pop()
		} else parts.push(part)
	}
	return `${drive}/${parts.join('/')}`
}

/**
 * True when a path lies outside the project folder: absolute and not under it, or relative and
 * stepping out through `..`. Unknown (false) without a folder, so nothing is claimed. A path in one
 * of the project's further folders (`more`) is inside.
 */
export function outsideProject(
	path: string,
	folder?: string,
	more: readonly string[] = [],
): boolean {
	if (!folder?.trim()) return false
	if (more.length > 0) {
		if (!outsideProject(path, folder)) return false
		const slashed = path.replace(/\\/g, '/')
		const absolute = slashed.startsWith('/') || /^[A-Za-z]:\//.test(slashed)
		const full = collapseDots(absolute ? slashed : `${folder.replace(/\\/g, '/')}/${slashed}`)
		return (
			full === undefined ||
			!more.some((root) => projectRelative(full, collapseDots(root) ?? root) !== undefined)
		)
	}
	const text = path.replace(/\\/g, '/')
	// A home-relative path is not claimed either way: the screen does not know whose home it is.
	if (text.startsWith('~')) return false
	const absolute = text.startsWith('/') || /^[A-Za-z]:\//.test(text)
	if (absolute) {
		const resolved = collapseDots(text)
		// A path that climbs above the root cannot be judged inside anything.
		return (
			resolved === undefined ||
			projectRelative(resolved, collapseDots(folder) ?? folder) === undefined
		)
	}
	let depth = 0
	for (const part of text.split('/')) {
		if (part === '' || part === '.') continue
		if (part === '..') depth -= 1
		else depth += 1
		if (depth < 0) return true
	}
	return false
}

/**
 * The facts the request carries about what saying yes would do that a person should not miss, in
 * the order they matter. Each is read from the request itself (the call's own name, path, command
 * and the agent's marks), never from the model's description of its action. The card draws them
 * straight after the question with a warning mark; a card with none draws none.
 */
/** What the card says when the agent could not read the command it asks about. */
export const UNREAD_COMMAND_NOTE = "Namzu can't see what this script will run."

export function approvalFlags(
	model: ApprovalCardModel,
	permission: PermissionView,
	folder?: string,
): string[] {
	if (model.screenMoment || model.appAccess) return []
	const flags: string[] = []
	if (model.unread) flags.push(UNREAD_COMMAND_NOTE)
	// Not said of a site: that card offers to stop asking.
	// Nor of a connector's call that says why it is asked: its reason is its own, and not "every
	// time" (a file is asked about until the first one has gone).
	if (
		permission.calls.some(
			(call) =>
				call.alwaysAsk === true &&
				call.site === undefined &&
				!(call.askReason && call.name.startsWith('mcp__')),
		)
	)
		flags.push('Namzu asks about this every time, whatever you allowed before.')
	const paths = permission.calls.flatMap((call) => {
		const path = pathOf(call)
		return path ? [path] : []
	})
	if (paths.some((path) => outsideProject(path, folder, permission.folders)))
		flags.push('Outside the project folder.')
	if (model.kind === 'delete') flags.push(approvalWarning(model))
	else if (model.kind === 'edit' && !model.unchanged && (model.overwrites || model.write))
		flags.push(approvalWarning(model))
	else if (model.kind === 'command' && model.command !== undefined) {
		if (elevatedCommand(model.command)) flags.push('Runs as administrator.')
		if (riskyCommand(model.command)) flags.push('Looks like it deletes or overwrites files.')
		else if (model.destructive) flags.push(approvalWarning(model))
	}
	// An act on a page is said in its title; a general warning adds nothing to it.
	else if (model.kind === 'other' && model.destructive && !model.page)
		flags.push(approvalWarning(model))
	// A command in any other call of the request is judged the same way, so a harmless first call
	// does not hide the one behind it.
	for (const call of permission.calls) {
		const command = record(call.input) ? call.input.command : undefined
		if (typeof command !== 'string' || command === model.command) continue
		if (elevatedCommand(command) && !flags.includes('Runs as administrator.'))
			flags.push('Runs as administrator.')
		if (
			riskyCommand(command) &&
			!flags.includes('Looks like it deletes or overwrites files.') &&
			!flags.includes(approvalWarning(model))
		)
			flags.push('Looks like it deletes or overwrites files.')
	}
	return flags
}

/**
 * What happens to a message once the person approves it: it is delivered to the Pal's inbox, and
 * the person starts the Pal afterwards. A Pal that is already running picks it up at its next step.
 */
export function palMessageNote(name: string | undefined, running = false): string {
	const owner = name ? `${name}’s` : 'the Pal’s'
	const pal = name ?? 'the Pal'
	if (running) return `Goes to ${owner} inbox. ${pal} will read it at its next step.`
	return `Goes to ${owner} inbox. You can start ${pal} after sending, and it will read the message on its own computer.`
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ApprovalDetailGroup {
	/** Names the call when a request carries several; absent for a single call. */
	title?: string
	entries: { label: string; value: string }[]
}

function detailValue(value: unknown): string {
	if (typeof value === 'boolean') return value ? 'Yes' : 'No'
	if (typeof value === 'string') return clip(value)
	if (typeof value === 'number') return String(value)
	if (Array.isArray(value)) return `${value.length} ${value.length === 1 ? 'item' : 'items'}`
	if (record(value)) {
		const count = Object.keys(value).length
		return `${count} ${count === 1 ? 'setting' : 'settings'}`
	}
	return ''
}

/**
 * What Details shows for a request: one labelled field per argument, never the raw keys and JSON.
 * An identifier carries no meaning for a person, so it is dropped, and a Pal's id reads as its name.
 */
export function approvalDetails(
	calls: readonly Call[],
	palNames?: ReadonlyMap<string, string>,
): ApprovalDetailGroup[] {
	return calls.map((call) => {
		const entries: ApprovalDetailGroup['entries'] = []
		const input = call.input
		// A settings change is already said in full on the card; its input holds a key, not words.
		if (call.settingChange) {
			return calls.length > 1 ? { title: cardTitle(call, palNames), entries } : { entries }
		}
		// An act on a page is said on the card in words; what is left is where, and which file.
		if (call.name.toLowerCase() === BROWSER) {
			const value = record(input) ? (input.url ?? call.browser?.address ?? input.origin) : undefined
			if (typeof value === 'string') entries.push({ label: 'Address', value: clip(value) })
		} else if (call.name.toLowerCase() === BROWSER_ACT) {
			const address = call.browser?.address ?? actSite(call)
			// Where one answer covers several acts, each says what it is on and what it sends.
			if (calls.length > 1) entries.push(...actEntries(call))
			entries.push({ label: 'Address', value: address })
			const path = record(input) && input.action === 'upload' ? input.path : undefined
			if (typeof path === 'string') {
				const short = entries.findIndex((entry) => entry.label === 'File')
				if (short >= 0) entries.splice(short, 1)
				entries.push({ label: 'File', value: clip(path) })
			}
		} else if (record(input)) {
			// A command's own line, its label and its time limit are on the card already (or mean nothing to a person).
			const ofCommand = typeof input.command === 'string'
			for (const [key, value] of Object.entries(input).slice(0, 12)) {
				if (ofCommand && (key === 'command' || key === 'description' || key === 'timeout')) continue
				const label = sentenceCase(plainKey(key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()))
				if (key === 'palId' && typeof value === 'string') {
					const name = palNames?.get(value)
					if (name) entries.push({ label: 'To', value: name })
					continue
				}
				if (key === 'conversation_id' && typeof value === 'string') {
					const name = palNames?.get(value)
					if (name) entries.push({ label: 'Conversation', value: name })
					continue
				}
				if (typeof value === 'string' && UUID.test(value)) continue
				if (/^id$|\bid$/i.test(label) && typeof value === 'string') continue
				const shown = detailValue(value)
				if (shown !== '') entries.push({ label: key === 'body' ? 'Message' : label, value: shown })
			}
		} else if (input !== undefined && input !== null) {
			entries.push({ label: 'Input', value: clip(String(input)) })
		}
		return calls.length > 1 ? { title: cardTitle(call, palNames), entries } : { entries }
	})
}
