import { randomBytes } from 'node:crypto'
import { realpath, realpathSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import { basename } from 'node:path'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import type { BroadFolderKind, FolderCheckView, ProjectView } from '../shared/protocol.js'
import type { FolderFingerprint } from './folder-fingerprint.js'
import type { FolderFindings, ShownEntry } from './folder-hooks.js'
import { type AutoRunFinding, inspectAutoRunSettings } from './folder-settings.js'

/**
 * Who consents to a folder, and when.
 *
 * - A folder chosen in the app's own native folder picker is trusted by the main
 *   process right after the pick. The pick is the consent and main captured it,
 *   never the renderer.
 * - A broad folder (a drive root, the home folder itself, a system folder) is
 *   never trusted by the pick. Main answers with a one-time token bound to that
 *   exact canonical path and window; only a redeemed token trusts it.
 * - When the app can tell whether a folder is already trusted (`alreadyTrusted`), a picked folder
 *   that is not is never opened by the pick: main answers at once with a pending folder and a
 *   one-time token, the trust dialog opens, and `check` reads what the folder would start by itself
 *   while the dialog is on screen. Only a redeemed token (`admit`) adds the folder, and cancelling
 *   (`cancel`) stops the check and leaves nothing behind. The check reads files as text; it runs
 *   nothing in the folder.
 * - A picked folder that carries settings able to run code on their own (hooks, servers,
 *   plugins…) is not added by the pick. Main answers with a pending folder and a one-time
 *   token; the folder joins the app, trusted, only when that token is redeemed. Cancelling
 *   adds nothing.
 * - A folder main created itself (a new project) is trusted at once: creating it is the consent.
 * - A folder that is already known but untrusted (restored, opened by path,
 *   created by the CLI) is trusted when the person confirms the in-app dialog.
 *   That consent is captured by the renderer: the person already added the
 *   folder, and the dialog states what access means.
 * - A yes holds for the folder as it was when the question was asked. Its automatic settings are
 *   looked at then (`lookAtSettings`) and handed on with the answer, so that what is written into
 *   the folder afterwards is a change to a trusted folder and not part of what was trusted.
 */

export const FOLDER_ACCESS_TOKEN_TTL_MS = 5 * 60_000

export interface BroadFolderEnv {
	platform: NodeJS.Platform
	home: string
	/** Variable lookups such as WINDIR; absent values are skipped. */
	env: Record<string, string | undefined>
}

interface BroadRule {
	kind: BroadFolderKind
	/** Paths this rule names, resolved from the environment. */
	paths: (input: BroadFolderEnv) => Array<string | undefined>
	/** True when everything beneath a path is covered too, not only the path itself. */
	within: boolean
	platforms?: NodeJS.Platform[]
}

/** The list is data: add a row, not a branch. */
export const BROAD_FOLDER_RULES: readonly BroadRule[] = [
	{ kind: 'home', paths: (input) => [input.home], within: false },
	{
		kind: 'system',
		platforms: ['win32'],
		within: true,
		paths: ({ env }) => [
			env.WINDIR ?? env.SystemRoot,
			env.ProgramFiles,
			env['ProgramFiles(x86)'],
			env.ProgramW6432,
			env.ProgramData,
		],
	},
	{
		kind: 'system',
		platforms: ['win32'],
		within: false,
		paths: ({ env }) => [
			env.APPDATA,
			env.LOCALAPPDATA,
			env.SystemDrive ? `${env.SystemDrive}\\Users` : undefined,
		],
	},
	{
		kind: 'system',
		platforms: ['linux', 'darwin'],
		within: true,
		paths: () => [
			'/etc',
			'/usr',
			'/bin',
			'/sbin',
			'/lib',
			'/lib64',
			'/boot',
			'/dev',
			'/proc',
			'/sys',
		],
	},
	{
		kind: 'system',
		platforms: ['linux', 'darwin'],
		within: false,
		paths: () => ['/var', '/opt', '/root', '/home', '/mnt', '/Users', '/Volumes'],
	},
	{
		kind: 'system',
		platforms: ['darwin'],
		within: true,
		paths: () => ['/System', '/Library', '/Applications'],
	},
]

function same(left: string, right: string, windows: boolean): boolean {
	return windows ? left.toLowerCase() === right.toLowerCase() : left === right
}

/** Classifies an already canonical absolute path; undefined means an ordinary folder. */
export function classifyBroadFolder(
	path: string,
	input: BroadFolderEnv,
	/** Resolves links and short names in the listed folders, so they compare like the picked path. */
	canonical: (path: string) => string = (value) => value,
): BroadFolderKind | undefined {
	const windows = input.platform === 'win32'
	const lib = windows ? win32 : posix
	const normal = lib.normalize(path)
	if (normal === lib.parse(normal).root) return 'drive'
	// A Windows drive as WSL mounts it (/mnt/c) is a drive root, not a folder.
	if (!windows && /^\/mnt\/[a-zA-Z]\/*$/.test(normal)) return 'drive'
	const target = normal.replace(/[\\/]+$/, '')
	for (const rule of BROAD_FOLDER_RULES) {
		if (rule.platforms && !rule.platforms.includes(input.platform)) continue
		for (const candidate of rule.paths(input)) {
			if (!candidate) continue
			const base = lib.normalize(canonical(candidate)).replace(/[\\/]+$/, '')
			if (!base) continue
			if (same(target, base, windows)) return rule.kind
			if (rule.within) {
				const relative = lib.relative(base, target)
				const inside = relative !== '' && !relative.startsWith('..') && !lib.isAbsolute(relative)
				const sameDrive =
					!windows || target.slice(0, 2).toLowerCase() === base.slice(0, 2).toLowerCase()
				if (inside && sameDrive) return rule.kind
			}
		}
	}
	return undefined
}

interface Grant {
	windowId: string
	path: string
	expires: number
}

/** One-time grants for broad folders. A token is spent by the first attempt to use it. */
export class FolderAccessTokens {
	private readonly grants = new Map<string, Grant>()
	constructor(
		private readonly now: () => number = Date.now,
		private readonly random: () => string = () => randomBytes(24).toString('hex'),
		private readonly ttlMs = FOLDER_ACCESS_TOKEN_TTL_MS,
		private readonly sameFolder: (a: string, b: string) => boolean = (a, b) => a === b,
	) {}

	issue(windowId: string, path: string): string {
		for (const [token, grant] of this.grants)
			if (grant.expires <= this.now()) this.grants.delete(token)
		// One live token per window and folder: asking again replaces the earlier one.
		for (const [token, grant] of this.grants)
			if (grant.windowId === windowId && this.sameFolder(grant.path, path))
				this.grants.delete(token)
		const token = this.random()
		this.grants.set(token, { windowId, path, expires: this.now() + this.ttlMs })
		return token
	}

	/** The path a live token of this window names, without spending it; undefined otherwise. */
	peek(token: unknown, windowId: string): string | undefined {
		if (typeof token !== 'string') return undefined
		const grant = this.grants.get(token)
		if (!grant || grant.expires <= this.now() || grant.windowId !== windowId) return undefined
		return grant.path
	}

	/** Spends a token issued to this window and returns the path it named, or undefined. */
	take(token: unknown, windowId: string): string | undefined {
		if (typeof token !== 'string') return undefined
		const grant = this.grants.get(token)
		if (!grant) return undefined
		this.grants.delete(token)
		return grant.expires > this.now() && grant.windowId === windowId ? grant.path : undefined
	}

	/** True only for an unspent, unexpired token issued to this window for this exact path. */
	redeem(token: unknown, windowId: string, path: string): boolean {
		if (typeof token !== 'string') return false
		const grant = this.grants.get(token)
		if (!grant) return false
		this.grants.delete(token)
		return (
			grant.expires > this.now() && grant.windowId === windowId && this.sameFolder(grant.path, path)
		)
	}
}

/** A folder's automatic settings as they were when the person was asked; read beside the question. */
export type AskedSettings = Promise<FolderFingerprint>

/** What one question put in front of the person, kept until it is answered. */
interface AskedFolder {
	/** The folder's own hooks and tool servers it showed. */
	approve?: ShownEntry[]
	settings?: AskedSettings
}

export interface FolderAccessDeps {
	openProject(path: string): Promise<ProjectView>
	findProject(id: string): ProjectView | undefined
	/** Every project the app holds, so a picked folder that is one of them is recognised. */
	listProjects?(): readonly ProjectView[]
	/**
	 * `approve` are the folder's hooks and tool servers the person was shown with the question,
	 * `asked` its automatic settings at that moment.
	 */
	trust(id: string, approve?: ShownEntry[], asked?: AskedSettings): Promise<ProjectView>
	canonical?: (path: string) => string
	/** Takes the place of `canonical` when given; the real one never blocks the main thread. */
	canonicalAsync?: (path: string) => Promise<string>
	env?: BroadFolderEnv
	tokens?: FolderAccessTokens
	/** What a folder carries that runs code on its own; empty for an ordinary one. */
	findSettings?: (path: string) => Promise<AutoRunFinding[]>
	/**
	 * The same question answered from the engine's own reading of the folder's hooks, which also says
	 * when it could not. Takes the place of `findSettings` when given.
	 */
	inspectFolder?: (path: string, signal?: AbortSignal) => Promise<FolderFindings>
	/**
	 * Whether the app already trusts this canonical folder. Given, a picked folder that is not
	 * trusted waits for the trust dialog before anything opens it; absent, every pick opens as before.
	 */
	alreadyTrusted?: (canonical: string) => boolean
	/**
	 * Opens a folder the person just trusted: the project row comes back as soon as it is registered
	 * and the engine starts behind it. Takes the place of `openProject` for `admit` when given.
	 */
	openTrusted?: (
		path: string,
		approve?: ShownEntry[],
		asked?: AskedSettings,
	) => Promise<ProjectView>
	/** The folder's automatic settings as they are now. Reads files only; never waited for here. */
	lookAtSettings?: (path: string) => Promise<FolderFingerprint>
}

/** The id a folder that is not in the app yet carries; no project ever has it. */
export const PENDING_FOLDER_ID = 'pending-folder'

export function canonicalFolder(path: string): string {
	try {
		return realpathSync.native(path)
	} catch {
		return path
	}
}

/** The same answer without holding the main thread: a slow, offline or network path waits here, not for every IPC call. */
export async function canonicalFolderAsync(path: string): Promise<string> {
	// The native form (the one that expands short 8.3 names on Windows) runs on the thread pool.
	return new Promise((done) => {
		realpath.native(path, (failure, resolved) => done(failure ? path : resolved))
	})
}

/** How long a known project's folder may take to answer before a pick stops waiting for it. */
const KNOWN_PROJECT_RESOLVE_MS = 1500

/**
 * Whether two canonical paths are one folder. Spellings that differ only in letter case are one only
 * if the file system says so: on a volume that tells case apart they are two folders. A disk that
 * does not answer in time is not taken for the same folder.
 */
export async function sameExistingFolder(left: string, right: string): Promise<boolean> {
	if (left === right) return true
	if (left.toLowerCase() !== right.toLowerCase()) return false
	let timer: ReturnType<typeof setTimeout> | undefined
	const late = new Promise<false>((done) => {
		timer = setTimeout(() => done(false), KNOWN_PROJECT_RESOLVE_MS)
	})
	const looked = Promise.all([stat(left, { bigint: true }), stat(right, { bigint: true })]).then(
		([a, b]) => a.ino !== 0n && a.ino === b.ino && a.dev === b.dev,
		() => false,
	)
	try {
		return await Promise.race([looked, late])
	} finally {
		clearTimeout(timer)
	}
}

/** Every folder the broad-folder rules name for this machine, so they can be resolved side by side. */
export function broadFolderCandidates(input: BroadFolderEnv): string[] {
	const found = new Set<string>()
	for (const rule of BROAD_FOLDER_RULES) {
		if (rule.platforms && !rule.platforms.includes(input.platform)) continue
		for (const candidate of rule.paths(input)) if (candidate) found.add(candidate)
	}
	return [...found]
}

function risky(
	found: readonly AutoRunFinding[],
	token: string,
	changed: readonly string[] = [],
	incomplete = false,
): NonNullable<ProjectView['riskySettings']> {
	const labels = found.map((item) => item.label)
	const details = found
		.filter((item) => item.lines.length > 0)
		.map((item) => ({ label: item.title ?? item.label, lines: item.lines }))
	return {
		found: [...changed, ...labels.filter((label) => !changed.includes(label))],
		...(details.length > 0 ? { details } : {}),
		...(incomplete ? { incomplete: true as const } : {}),
		token,
	}
}

export class FolderAccess {
	private readonly resolve: (path: string) => Promise<string>
	private readonly env: BroadFolderEnv
	private readonly tokens: FolderAccessTokens
	private readonly findSettings: (path: string, signal?: AbortSignal) => Promise<FolderFindings>
	/** The checks running for a dialog that is open, by token. */
	private readonly checks = new Map<string, AbortController>()
	/** What each open question was about, by token. */
	private readonly asked = new Map<string, AskedFolder>()
	constructor(private readonly deps: FolderAccessDeps) {
		const sync = deps.canonical
		this.resolve = deps.canonicalAsync ?? (sync ? async (path) => sync(path) : canonicalFolderAsync)
		const own = deps.findSettings ?? inspectAutoRunSettings
		this.findSettings = deps.inspectFolder ?? (async (path) => ({ found: await own(path) }))
		this.env = deps.env ?? { platform: process.platform, home: homedir(), env: process.env }
		const windows = this.env.platform === 'win32'
		this.tokens =
			deps.tokens ??
			new FolderAccessTokens(undefined, undefined, undefined, (a, b) => same(a, b, windows))
	}

	/** The resolved path, or undefined when the disk did not answer in time. */
	private resolveWithin(path: string, limitMs: number): Promise<string | undefined> {
		return new Promise((done) => {
			const timer = setTimeout(() => done(undefined), limitMs)
			this.resolve(path).then(
				(value) => {
					clearTimeout(timer)
					done(value)
				},
				() => {
					clearTimeout(timer)
					done(path)
				},
			)
		})
	}

	/** classifyBroadFolder with the listed folders resolved in parallel instead of one blocking call each. */
	private async broadKind(path: string): Promise<BroadFolderKind | undefined> {
		const candidates = broadFolderCandidates(this.env)
		const resolved = new Map(
			await Promise.all(
				candidates.map(async (candidate) => [candidate, await this.resolve(candidate)] as const),
			),
		)
		return classifyBroadFolder(path, this.env, (value) => resolved.get(value) ?? value)
	}

	/** The person chose this folder in the native picker. */
	async picked(windowId: string, path: string): Promise<ProjectView> {
		// The folder and every trusted project are resolved side by side, off the main thread.
		const trusted = (this.deps.listProjects?.() ?? []).filter(
			(item) => item.trusted && item.status === 'ready' && !item.palId && !item.isChat,
		)
		const [canonical, ...others] = await Promise.all([
			this.resolve(path),
			// An offline project folder must not hold the pick: past the limit only its own path counts.
			...trusted.map((item) => this.resolveWithin(item.path, KNOWN_PROJECT_RESOLVE_MS)),
		])
		// A folder that is already a trusted project opens as it is: nothing new to consent to.
		const same = await Promise.all(
			others.map((other, index) =>
				// A folder that did not answer is not asked again.
				other === undefined
					? trusted[index]?.path === canonical
					: sameExistingFolder(other, canonical as string),
			),
		)
		const known = trusted[same.indexOf(true)]
		if (known) return { ...known, alreadyAdded: true }
		const pending = {
			id: PENDING_FOLDER_ID,
			path,
			name: basename(path) || path,
			trusted: false,
			status: 'ready' as const,
			pending: true as const,
		}
		// A folder nobody trusted yet waits for the dialog, which opens now: what it holds is read
		// (`check`) while the person looks at it, never before they see anything.
		if (this.deps.alreadyTrusted && !this.deps.alreadyTrusted(canonical as string))
			return { ...pending, trustCheck: { token: this.tokens.issue(windowId, canonical as string) } }
		// A folder that needs an answer is not added by the pick: nothing joins the app (no sidebar
		// row, no saved project) until the token is redeemed, and cancelling leaves no trace.
		const settings = this.look(canonical as string)
		const kind = await this.broadKind(canonical as string)
		if (kind)
			return {
				...pending,
				broadFolder: { kind, token: this.ask(windowId, canonical as string, { settings }) },
			}
		const { found, incomplete, approve } = await this.findSettings(canonical as string)
		if (found.length > 0) {
			const token = this.ask(windowId, canonical as string, { approve, settings })
			return {
				...pending,
				riskySettings: risky(found, token, [], incomplete === true),
			}
		}
		const project = await this.deps.openProject(path)
		if (project.trusted || project.status !== 'ready') return project
		return this.decide(windowId, project)
	}

	/**
	 * What the trust dialog shows about a pending folder: whether it is a broad one, and what would
	 * start by itself in it. Reads files only. The token stays valid for `admit`; a failed read is
	 * answered as `failed`, never as "nothing found".
	 */
	async check(windowId: string, token: unknown): Promise<FolderCheckView> {
		const path = this.tokens.peek(token, windowId)
		if (!path || typeof token !== 'string')
			throw new ExpectedHostAnswer('This folder confirmation expired. Choose the folder again.')
		const stop = new AbortController()
		this.checks.get(token)?.abort()
		this.checks.set(token, stop)
		// Looked at before it is read for the list: what is written meanwhile may not be on the list.
		const asked: AskedFolder = { settings: this.look(path) }
		this.asked.set(token, asked)
		try {
			// A drive or system folder is not read for hooks: the dialog says what it is instead.
			const kind = await this.broadKind(path)
			if (kind) return { broadFolder: kind, found: [] }
			const { found, incomplete, approve } = await this.findSettings(path, stop.signal)
			asked.approve = approve
			const shown = risky(found, '', [], incomplete === true)
			return {
				found: shown.found,
				...(shown.details ? { details: shown.details } : {}),
				...(incomplete === true ? { incomplete: true as const } : {}),
			}
		} catch {
			return { found: [], failed: true }
		} finally {
			if (this.checks.get(token) === stop) this.checks.delete(token)
		}
	}

	/** The person closed the trust dialog: the check stops and the folder is forgotten. */
	cancel(windowId: string, token: unknown): void {
		if (typeof token === 'string') this.checks.get(token)?.abort()
		this.recall(token)
		this.tokens.take(token, windowId)
	}

	/** The person confirmed the trust dialog for a pending folder: add it, trusted. */
	async admit(windowId: string, token: unknown): Promise<ProjectView> {
		const path = this.tokens.take(token, windowId)
		if (!path)
			throw new ExpectedHostAnswer('This folder confirmation expired. Choose the folder again.')
		if (typeof token === 'string') this.checks.get(token)?.abort()
		// A question whose check never ran holds for the folder as it is at the answer.
		const { approve, settings = this.look(path) } = this.recall(token)
		const project = await (this.deps.openTrusted
			? this.deps.openTrusted(path, approve, settings)
			: this.deps.openProject(path))
		if (project.trusted) return project
		return this.deps.trust(project.id, approve, settings)
	}

	/** Main made this folder itself, so creating it is the consent. */
	async created(path: string): Promise<ProjectView> {
		const project = await this.deps.openProject(path)
		if (project.trusted) return project
		return this.deps.trust(project.id)
	}

	/**
	 * The person confirmed the in-app dialog for a known folder. Without a token this is
	 * renderer-captured consent, accepted for ordinary folders only.
	 */
	async confirm(windowId: string, id: string, token?: unknown): Promise<ProjectView> {
		const project = this.deps.findProject(id)
		if (!project) throw new Error('Unknown project.')
		if (project.trusted || project.status !== 'ready') return project
		if (token === undefined) return this.decide(windowId, project)
		const { approve, settings } = this.recall(token)
		if (!this.tokens.redeem(token, windowId, await this.resolve(project.path)))
			throw new ExpectedHostAnswer('This folder confirmation expired. Choose the folder again.')
		return this.deps.trust(id, approve, settings)
	}

	/** The folder's automatic settings from this moment on; a failed read is told to who awaits it. */
	private look(path: string): AskedSettings | undefined {
		const settings = this.deps.lookAtSettings?.(path)
		// A question that is cancelled leaves nobody to hear of it.
		settings?.catch(() => undefined)
		return settings
	}

	/** A one-time token for a question about `path`, which carries what the question is about. */
	private ask(windowId: string, path: string, asked: AskedFolder): string {
		const token = this.tokens.issue(windowId, path)
		this.asked.set(token, asked)
		return token
	}

	/** What the question behind `token` was about, once. */
	private recall(token: unknown): AskedFolder {
		if (typeof token !== 'string') return {}
		const asked = this.asked.get(token)
		this.asked.delete(token)
		return asked ?? {}
	}

	private async decide(windowId: string, project: ProjectView): Promise<ProjectView> {
		const path = await this.resolve(project.path)
		const settings = this.look(path)
		const kind = await this.broadKind(path)
		if (kind)
			return { ...project, broadFolder: { kind, token: this.ask(windowId, path, { settings }) } }
		const { found, incomplete, approve } = await this.findSettings(path)
		/** A one-time token that carries what this question shows. */
		const ask = () => this.ask(windowId, path, { approve, settings })
		// A folder whose settings changed is never trusted on the renderer's word: it gets the
		// detailed dialog, with what changed first, and trust takes main's token.
		if (project.settingsChanged?.length)
			return {
				...project,
				riskySettings: risky(found, ask(), project.settingsChanged, incomplete === true),
			}
		if (found.length > 0)
			return {
				...project,
				riskySettings: risky(found, ask(), [], incomplete === true),
			}
		// A picked folder is trusted by the pick itself. A known folder reaches here only
		// after the in-app dialog, whose confirmation the renderer reported.
		return this.deps.trust(project.id, undefined, settings)
	}
}
