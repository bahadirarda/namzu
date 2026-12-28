import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { ProjectLinkResolution } from '../../shared/protocol.js'
import { remembered } from '../remembered.js'

/** The host accepts at most this many references per call. */
export const MAX_REFS = 200
const MAX_REF = 300

interface MarkupNode {
	type: string
	url?: string
	identifier?: string
	value?: string
	children?: MarkupNode[]
}

/**
 * The link targets and the code spans of a reply, in order. Read with the parser the reply is drawn
 * with, so a link written as an example in code or an embedded picture is not one, a link by
 * reference is, and a bracket in a name does not cut its target short. A reply is asked about more
 * than once each time it is drawn, so the last replies read are kept.
 */
const markdownRefs = remembered((markdown: string): { links: string[]; code: string[] } => {
	const targets: ({ url: string } | { identifier: string })[] = []
	const definitions = new Map<string, string>()
	const code: string[] = []
	const read = () => (tree: unknown) => {
		const remaining = [tree as MarkupNode]
		for (let node = remaining.pop(); node; node = remaining.pop()) {
			if (node.type === 'link') targets.push({ url: node.url ?? '' })
			else if (node.type === 'linkReference') targets.push({ identifier: node.identifier ?? '' })
			else if (node.type === 'inlineCode') code.push(node.value ?? '')
			else if (node.type === 'definition' && !definitions.has(node.identifier ?? ''))
				definitions.set(node.identifier ?? '', node.url ?? '')
			for (let at = (node.children?.length ?? 0) - 1; at >= 0; at--)
				remaining.push(node.children?.[at] as MarkupNode)
		}
		// Nothing is drawn from this reading.
		return { type: 'root', children: [] }
	}
	// The renderer uses no hooks, so it can be asked for its parse directly.
	Markdown({ children: markdown, remarkPlugins: [remarkGfm, read] })
	return {
		links: targets.map((target) =>
			'url' in target ? target.url : (definitions.get(target.identifier) ?? ''),
		),
		code,
	}
}, 400)

function hasControl(value: string): boolean {
	for (let index = 0; index < value.length; index++) {
		const code = value.charCodeAt(index)
		if (code < 32 || code === 127) return true
	}
	return false
}

const WEB_OR_ANCHOR = /^(?:https?:|mailto:|tel:|data:|javascript:|#|\/\/)/i
const SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d)/i

/** What a reply's link target names, or undefined when it is not something this project could hold. */
export function linkRef(href: string | undefined): string | undefined {
	if (!href) return undefined
	let value = href.trim()
	if (!value || value.length > MAX_REF * 2 || WEB_OR_ANCHOR.test(value)) return undefined
	if (/^file:\/\//i.test(value)) return hasControl(value) ? undefined : value
	try {
		value = decodeURIComponent(value)
	} catch {
		// Keep the text as written.
	}
	if (value.length > MAX_REF || hasControl(value) || value.startsWith('-')) return undefined
	// A drive letter is a path; any other scheme is not.
	if (SCHEME.test(value) && !/^[a-z]:[\\/]/i.test(value)) return undefined
	return value
}

/**
 * The Markdown renderer drops every link target whose scheme it does not know, which would
 * erase a `file://` link and a Windows drive path before the app could look at them. Those two
 * are kept; what they name is still checked by the host before anything becomes a link.
 */
export function keepsLocalLinkTarget(url: string): boolean {
	return /^file:\/\//i.test(url) || /^[a-z]:[\\/]/i.test(url)
}

/**
 * The absolute path a link names (a path as written, or a `file://` URL), or undefined when it
 * names something inside the project by a relative path. The host decides whether it may be read.
 */
export function outputLinkPath(ref: string): string | undefined {
	let value = ref.trim()
	if (/^file:\/\//i.test(value)) {
		try {
			const url = new URL(value)
			if (url.host && url.host !== 'localhost') return undefined
			value = decodeURIComponent(url.pathname)
			if (/^\/[A-Za-z]:\//.test(value)) value = value.slice(1)
		} catch {
			return undefined
		}
	}
	return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || /^\\\\[^\\]/.test(value)
		? value
		: undefined
}

/** A reference taken apart into the path it names and the line, where it gives one. */
export function citedPlace(ref: string): { path: string; line?: number } {
	const match = /(?::(\d+)(?::\d+)?|#L(\d+)(?:-L?\d+)?)$/.exec(ref)
	const path = (match ? ref.slice(0, match.index) : ref).replace(/^\.\//, '')
	const line = Number(match?.[1] ?? match?.[2] ?? 0)
	return { path, ...(line >= 1 ? { line } : {}) }
}

/**
 * A path that holds spaces: what stands before its first separator holds none (a root, a drive, a
 * folder, never a command and its argument), and it ends in a name with an extension, a line number
 * after it or not.
 */
const SPACED_PATH = /^[^ \\/]*[\\/].*\.[A-Za-z][A-Za-z0-9]{0,9}(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)?$/

/**
 * An inline code span that reads as a file: a separator, a name with an extension, or a name given
 * with a line.
 */
export function codeRef(text: string | undefined): string | undefined {
	if (!text || text.length > MAX_REF || hasControl(text) || /[^\S ]/.test(text)) return undefined
	// Words with spaces are a file only when they are written as a path that ends in a file's name.
	if (text.includes(' ') && !(text === text.trim() && SPACED_PATH.test(text))) return undefined
	if (text.startsWith('-') || /^[a-z][a-z0-9+.-]*:\/\//i.test(text) || text.startsWith('//'))
		return undefined
	const body = text.replace(/(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)$/, '')
	if (!/[A-Za-z0-9]/.test(body)) return undefined
	if (/[\\/]/.test(body)) return /[A-Za-z0-9_]\/?$|\.[A-Za-z0-9]+$/.test(body) ? text : undefined
	// A line number says a name without an extension is a file's; the host still has to find it.
	if (body !== text && /^[\w@.-]*[A-Za-z_][\w@-]*$/.test(body)) return text
	return /^[\w@.-]*[A-Za-z_][\w@-]*\.[A-Za-z][A-Za-z0-9]{0,9}$/.test(body) ? text : undefined
}

/** The local ones among link targets, once each. */
function localTargets(links: readonly string[]): string[] {
	const found = new Set<string>()
	for (const link of links) {
		const ref = linkRef(link)
		if (ref && found.size < MAX_REFS) found.add(ref)
	}
	return [...found]
}

/** What a reply's links name on this computer, in order. A path only written in the text is not one. */
export const linkedRefs = (markdown: string): string[] => localTargets(markdownRefs(markdown).links)

/** Every reference in a settled reply, in order, once each, within the host's per-call cap. */
export function pathCandidates(markdown: string): string[] {
	const { links, code } = markdownRefs(markdown)
	const found = new Set<string>(localTargets(links))
	for (const span of code) {
		const ref = codeRef(span)
		if (ref && found.size < MAX_REFS) found.add(ref)
	}
	return [...found]
}

/**
 * A path inside a Markdown file's own folder, normalised against it. Anything that leaves the
 * project root, names a scheme or is not a plain relative reference gives undefined.
 */
export function relativeProjectPath(baseFile: string, href: string): string | undefined {
	const target = href.split(/[?#]/)[0] ?? ''
	if (!target || hasControl(target) || WEB_OR_ANCHOR.test(target) || SCHEME.test(target))
		return undefined
	let decoded = target
	try {
		decoded = decodeURIComponent(target)
	} catch {
		// Keep the text as written.
	}
	if (/^[\\/]|^[a-z]:/i.test(decoded) || decoded.includes('\\')) return undefined
	const stack = baseFile.split('/').slice(0, -1)
	for (const part of decoded.split('/')) {
		if (part === '' || part === '.') continue
		if (part === '..') {
			if (stack.length === 0) return undefined
			stack.pop()
		} else stack.push(part)
	}
	return stack.length ? stack.join('/') : undefined
}

export function isMarkdownPath(path: string): boolean {
	return /\.(?:md|markdown)$/i.test(path)
}

export function baseNameOf(path: string): string {
	return path.slice(path.lastIndexOf('/') + 1)
}

export function parentOf(path: string): string {
	const index = path.lastIndexOf('/')
	return index < 0 ? '' : path.slice(0, index)
}

/** A resolved reply link: the host's answer for one reference. */
export type ResolvedRefs = ReadonlyMap<string, ProjectLinkResolution & { path: string }>

type Call = (projectId: string, refs: string[]) => Promise<ProjectLinkResolution[]>

/**
 * Remembers what the host said about each reference so a reply is asked about once, and a
 * reference already answered (either way) is not asked again until `negativeTtl` has passed,
 * since a file the reply is about to create may exist a moment later.
 */
export function createLinkCache(call: Call, now: () => number = Date.now, negativeTtl = 60_000) {
	const answers = new Map<string, { value: ProjectLinkResolution | null; at: number }>()
	const inflight = new Map<string, Promise<void>>()
	const key = (projectId: string, ref: string) => `${projectId}\0${ref}`
	const fresh = (entry: { value: unknown; at: number } | undefined) =>
		!!entry && (entry.value !== null || now() - entry.at < negativeTtl)
	// Replies settle in a burst when a long conversation opens; whatever is asked within one
	// tick travels together, so a history costs a few host calls and not one per message.
	let queued = new Map<string, Set<string>>()
	let tick: Promise<void> | undefined
	const send = (projectId: string, batch: string[]) =>
		call(projectId, batch).then(
			(results) => {
				const at = now()
				const byRef = new Map(results.map((result) => [result.ref, result]))
				for (const ref of batch) {
					const hit = byRef.get(ref)
					answers.set(key(projectId, ref), { value: hit?.path ? hit : null, at })
				}
			},
			() => {
				// A failed call is not an answer; the next settled message asks again.
			},
		)
	const flush = async () => {
		const taken = queued
		queued = new Map()
		tick = undefined
		const calls: Promise<void>[] = []
		for (const [projectId, refs] of taken) {
			const all = [...refs]
			for (let at = 0; at < all.length; at += MAX_REFS)
				calls.push(send(projectId, all.slice(at, at + MAX_REFS)))
		}
		await Promise.all(calls)
	}
	return {
		async resolve(projectId: string, refs: readonly string[]): Promise<ResolvedRefs> {
			const missing = refs.filter(
				(ref) => !fresh(answers.get(key(projectId, ref))) && !inflight.has(key(projectId, ref)),
			)
			if (missing.length > 0) {
				const set = queued.get(projectId) ?? new Set<string>()
				for (const ref of missing) set.add(ref)
				queued.set(projectId, set)
				if (!tick) tick = Promise.resolve().then(flush)
				const pending = tick
				for (const ref of missing) inflight.set(key(projectId, ref), pending)
				void pending.then(() => {
					for (const ref of missing)
						if (inflight.get(key(projectId, ref)) === pending) inflight.delete(key(projectId, ref))
				})
			}
			await Promise.all(refs.map((ref) => inflight.get(key(projectId, ref))))
			const result = new Map<string, ProjectLinkResolution & { path: string }>()
			for (const ref of refs) {
				const entry = answers.get(key(projectId, ref))
				if (entry?.value?.path) result.set(ref, { ...entry.value, path: entry.value.path })
			}
			return result
		},
	}
}
