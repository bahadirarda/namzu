import { readFile, stat } from 'node:fs/promises'
import {
	ACCEPT_EDITS_TOOLS,
	type AcpFileChangePreview,
	type AcpSedEditPreview,
	BROWSER_ACT_TOOL_NAME,
	BROWSER_TOOL_NAME,
	type BrowserActSubject,
	type MustAskCall,
	builtinCommandArguments,
	canonicalizeBrowserOrigin,
	dryRunEdit,
	mustAskPerson,
	parseSedEdit,
	previewSedEdit,
	resolveWithinAnyReal,
} from '@namzu/sdk'
import { sandboxRetryNote } from '../permissions/sandbox-retry-note.js'
import { type SessionAllow, allowsFor } from '../permissions/session-allow.js'

/** Bigger than this and the card says nothing about the change, rather than shipping a megabyte per approval. */
export const PREVIEW_MAX_BYTES = 1024 * 1024

interface CallLike extends MustAskCall {
	readonly id: string
	readonly name: string
	readonly input: unknown
	readonly isDestructive: boolean
}

/** What a card may offer to stop asking about for the rest of a conversation. */
export type CardAllow = SessionAllow | { readonly kind: 'edits'; readonly tool: string }

/**
 * What would cover later calls like this one, or nothing when it is one a person is asked about
 * every time. A file edit is covered by the mode that edits without asking (`edits`); everything
 * else by the same narrow allows the terminal remembers.
 */
function cardAllows(call: CallLike): readonly CardAllow[] | undefined {
	if (mustAskPerson(call)) return undefined
	if (ACCEPT_EDITS_TOOLS.has(call.name))
		// `write` marks every call destructive, and the mode covers it all the same.
		return call.name === 'write' || !call.isDestructive
			? [{ kind: 'edits', tool: call.name }]
			: undefined
	return allowsFor(call, builtinCommandArguments())
}

/** The sandbox failure a call is being re-offered outside the sandbox after, when it is one. */
function retryKind(call: CallLike): 'network-cut' | 'denial' | undefined {
	const kind = (call.escalation as { afterSandboxFailure?: unknown } | undefined)
		?.afterSandboxFailure
	return kind === 'network-cut' || kind === 'denial' ? kind : undefined
}

/** The paths the kernel marked as outside the turn's folders; none on a sandboxed turn. */
function outsidePathsOf(call: CallLike): string[] {
	const paths = (call.escalation as { outsidePaths?: unknown } | undefined)?.outsidePaths
	return Array.isArray(paths)
		? paths.filter((path): path is string => typeof path === 'string').slice(0, 32)
		: []
}

/**
 * What a pending `edit` or `write` would do to the file, worked out with the
 * SDK's own apply code against the file as it is now.
 *
 * A change that leaves the file as it is still has a preview, with `before` equal to
 * `after`, so the client can say "no change" rather than "no preview".
 *
 * `undefined` whenever there is nothing honest to show: another tool, a path
 * the tool would refuse, a missing file for an edit, a binary or oversized
 * file, a call the tool would reject. A preview must never be the reason an
 * approval fails, so every error ends here as "no preview".
 *
 * Reads the host disk. A conversation running inside a sandbox edits another
 * filesystem, so there the preview may describe a file the call will not touch.
 */
export async function buildFilePreview(
	call: { readonly name: string; readonly input: unknown },
	roots: readonly string[],
): Promise<AcpFileChangePreview | undefined> {
	if (call.name !== 'edit' && call.name !== 'write') return undefined
	const input = call.input
	if (typeof input !== 'object' || input === null) return undefined
	const requested = (input as { path?: unknown }).path
	if (typeof requested !== 'string' || requested.trim() === '') return undefined
	try {
		const path = await resolveWithinAnyReal(roots, requested)
		const before = await readCurrent(path)
		if (before === undefined) return undefined

		let after: string
		if (call.name === 'write') {
			const body =
				(input as { content?: unknown; newStr?: unknown }).content ??
				(input as { newStr?: unknown }).newStr
			if (typeof body !== 'string') return undefined
			after = body
		} else {
			// An edit has nothing to apply to when the file is not there.
			if (before === null) return undefined
			const result = dryRunEdit(before, input)
			if (!result.success) return undefined
			after = result.content
		}
		if (Buffer.byteLength(after) > PREVIEW_MAX_BYTES) return undefined
		return { path, before, after }
	} catch {
		return undefined
	}
}

/**
 * What a `bash` call that is exactly one `sed -i` of plain substitutions would
 * change, worked out in JavaScript from the files as they are now. Nothing is
 * run, and the call is asked and run as before: this is only what the card
 * shows under the command.
 *
 * `undefined` for every other call and whenever any part is not fully
 * understood, any file is missing, outside the roots, binary or too big. Reads
 * the host disk, like {@link buildFilePreview}.
 */
export async function buildSedPreview(
	call: { readonly name: string; readonly input: unknown },
	roots: readonly string[],
): Promise<AcpSedEditPreview | undefined> {
	if (call.name !== 'bash') return undefined
	const input = call.input
	if (typeof input !== 'object' || input === null) return undefined
	const command = (input as { command?: unknown }).command
	if (typeof command !== 'string' || !/\bsed\b/.test(command)) return undefined
	try {
		const plan = parseSedEdit(command)
		if (!plan) return undefined
		const texts = new Map<string, string>()
		for (const file of plan.files) {
			const text = await readCurrent(await resolveWithinAnyReal(roots, file))
			if (typeof text !== 'string') return undefined
			texts.set(file, text)
		}
		return previewSedEdit(plan, (file) => texts.get(file))
	} catch {
		return undefined
	}
}

/** The body, `null` when the file does not exist, `undefined` when it is too big or not text. */
async function readCurrent(path: string): Promise<string | null | undefined> {
	let size: number
	try {
		const info = await stat(path)
		if (!info.isFile()) return undefined
		size = info.size
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
		throw err
	}
	if (size > PREVIEW_MAX_BYTES) return undefined
	const buffer = await readFile(path)
	// A NUL in the first block is the usual test for "not text".
	if (buffer.subarray(0, 8000).includes(0)) return undefined
	return buffer.toString('utf-8')
}

/** The origin of a web address, or undefined for any other. */
function webOriginOf(url: string): string | undefined {
	try {
		const { protocol, origin } = new URL(url)
		return protocol === 'http:' || protocol === 'https:' ? origin : undefined
	} catch {
		return undefined
	}
}

/**
 * The origin of a call that opens, reads or acts on a page and is asked about only because nobody
 * listed its site. A client that keeps the person's yes to a site draws its own choices for it; one
 * the person wrote a rule for, or that something else also asks about, gets the plain card.
 */
function siteQuestionOf(call: CallLike): string | undefined {
	if (
		(call.name !== BROWSER_TOOL_NAME && call.name !== BROWSER_ACT_TOOL_NAME) ||
		call.authorization?.defaultAsk !== true
	) {
		return undefined
	}
	if (
		call.escalation !== undefined ||
		call.requiresApproval === true ||
		call.authorization.personOnly !== undefined
	) {
		return undefined
	}
	const input = call.input as { origin?: unknown; url?: unknown } | null
	// Opening an address names it whole; a read or an act names the site of the page.
	const origin = typeof input?.url === 'string' ? webOriginOf(input.url) : input?.origin
	if (typeof origin !== 'string') return undefined
	const named = canonicalizeBrowserOrigin(origin)
	return named.ok ? named.origin : undefined
}

/**
 * The four fields a review shows, the preview when there is one, and the
 * agent's own mark on a call it asks about every time. Only the mark is sent:
 * the reasons behind it (a rule, a hook, an escalation) stay in the kernel.
 *
 * `askEveryCall` marks every call, for a question that belongs to the request
 * rather than to a call (the first look at the screen).
 */
export async function withPreviews(
	calls: readonly CallLike[],
	roots: readonly string[],
	options: {
		/** The request is the first look at the screen in this conversation. */
		readonly askEveryCall?: boolean
		/** Why the whole request is asked when a call carries no cause of its own (auto mode's check could not run). */
		readonly reason?: string
		/** What a host can add about a call it knows more of (the application a computer action works on). */
		readonly computer?: (call: CallLike) => Promise<
			| {
					app?: string
					apps?: string[]
					consequence?: string
					browserAsk?: string[]
					named?: true
					wide?: true
			  }
			| undefined
		>
		/** What the page shows of an act in the browser: the control's name and what is written. */
		readonly browser?: (call: CallLike) => Promise<BrowserActSubject | undefined>
		/**
		 * What a call that changes one of the person's settings says, in the words Settings uses:
		 * the name and the old and new value. Sent so a card never shows a key or raw input.
		 */
		/** Site questions are about the app's Browser pane, so only then are they marked as such. */
		readonly siteQuestions?: boolean
		readonly settingChange?: (
			call: CallLike,
		) => { setting: string; from: string; to: string } | undefined
		/**
		 * What the review card of a workflow start shows (its name, phases and script), read once on
		 * the engine so the window never parses a script.
		 */
		readonly workflow?: (call: CallLike) => unknown
	} = {},
) {
	return Promise.all(
		calls.map(async (call) => {
			const preview = await buildFilePreview(call, roots)
			const sedEdit = await buildSedPreview(call, roots)
			const computer = await options.computer?.(call).catch(() => undefined)
			const browser = await options.browser?.(call).catch(() => undefined)
			const settingChange = (() => {
				try {
					return options.settingChange?.(call)
				} catch {
					return undefined
				}
			})()
			const workflow = (() => {
				try {
					return call.name === 'workflow' ? options.workflow?.(call) : undefined
				} catch {
					return undefined
				}
			})()
			return {
				...(browser ? { browser } : {}),
				...(workflow ? { workflow } : {}),
				...(settingChange ? { settingChange } : {}),
				...(computer && (computer.app || computer.consequence || computer.wide)
					? { computer }
					: {}),
				id: call.id,
				name: call.name,
				input: call.input,
				isDestructive: call.isDestructive,
				...(options.siteQuestions && siteQuestionOf(call) ? { site: siteQuestionOf(call) } : {}),
				...(preview ? { preview } : {}),
				...(sedEdit ? { sedEdit } : {}),
				...(options.askEveryCall === true || mustAskPerson(call)
					? { alwaysAsk: true as const }
					: {}),
				// The only reason this one is asked is that nothing was seen yet: a client may answer it
				// with the question about the application, which covers both.
				...(options.askEveryCall === true && !mustAskPerson(call)
					? { firstLook: true as const }
					: {}),
				...(options.askEveryCall !== true && cardAllows(call) ? { allows: cardAllows(call) } : {}),
				...(call.authorization?.personOnly !== undefined ? { personOnly: true as const } : {}),
				// The one thing of the escalation a client is told: which folders the call reaches into,
				// so it can offer the project one of them.
				...(outsidePathsOf(call).length > 0 ? { outsidePaths: outsidePathsOf(call) } : {}),
				...(retryKind(call) !== undefined
					? { askReason: sandboxRetryNote(retryKind(call) as 'network-cut' | 'denial') }
					: typeof call.authorization?.askReason === 'string' && call.authorization.askReason !== ''
						? { askReason: call.authorization.askReason }
						: options.reason
							? { askReason: options.reason }
							: {}),
			}
		}),
	)
}
