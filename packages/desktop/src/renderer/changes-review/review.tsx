import type { AcpSessionUpdate } from '@namzu/sdk'
import {
	type ContextType,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react'
import type {
	ChangeOutcomeView,
	ChangeRequestView,
	ChangeScope,
	ChangeUndoView,
	IndexChangesView,
	IndexDiffView,
} from '../../shared/change-protocol.js'
import type { ThreadState } from '../../shared/projection.js'
import type {
	ProjectChangesView,
	ProjectCompareReply,
	ProjectCompareRequest,
	ProjectDiffView,
	RepositoryInitOutcome,
} from '../../shared/protocol.js'
import { primaryShortcutModifier } from '../../shared/shortcuts.js'
import type { RepositoryChoice } from '../added-folders.js'
import { receiptOf } from '../changes-totals.js'
import { ConfirmRemovalDialog } from '../confirm-removal-dialog.js'
import { DiffNotesBars, DiffNotesShown, NotesDefaultBranch } from '../diff-notes.js'
import { ListTreeIcon } from '../icons.js'
import { LineFeedback, comparisonOf, comparisonTarget } from '../line-feedback.js'
import { plainErrorText } from '../plain-error.js'
import { BaseMenu, type BranchesReply, type CommitsReply } from './base-menu.js'
import {
	type BaseContext,
	type BaseSource,
	type ChangesBase,
	DEFAULT_BASE,
	describeCompare,
	effectiveBase,
} from './base.js'
import { useChangesFind } from './changes-find.js'
import { richDiffVerdict } from './diff-gate.js'
import { type DiffBody, ShownInFull } from './diff-pane.js'
import { groupByKind } from './file-kind.js'
import { FileSection } from './file-section.js'
import { FlatFileList } from './flat-list.js'
import { GoToFile } from './go-to-file-popover.js'
import { ChangesHeaderSlot, publishChangesHeader } from './header-store.js'
import { createLimiter } from './limiter.js'
import {
	type ReviewFile,
	buildTree,
	conversationFiles,
	keyStep,
	lastReplyStart,
	stepFile,
} from './model.js'
import { useFolderFeedback } from './repository-feedback.js'
import {
	type ChangesDisplay,
	LIST_FIT_WIDTH,
	SPLIT_FIT_WIDTH,
	clampListWidth,
	listSide,
	loadDisplay,
	saveDisplay,
} from './settings.js'
import { ToolButton } from './tool-button.js'
import { ReviewTreeView } from './tree.js'
import { ViewMenu } from './view-menu.js'
import { type ViewedState, fingerprintOf, hashText, viewedState } from './viewed.js'
import './review.css'
import { useStateKey, viewState } from '../view-state.js'
import {
	type ReviewPosition,
	baseAfterResolve,
	capOpenOverrides,
	positionForFiles,
	readReviewPosition,
} from './position.js'
import { type RevertChoice, readUndos, revertWords, withoutUndo, writeUndos } from './writes.js'

const CONVERSATION_BASE = { kind: 'conversation' } as const
type FileFocus = { path?: string; turn?: number }

type Tool = Extract<AcpSessionUpdate, { kind: 'tool_call' }>

/** What the Changes pane reads; supplied only for a trusted, ready project. */
export interface WorkingTreeSource {
	projectId: string
	/** The working tree against HEAD, through the host. */
	changes(): Promise<ProjectChangesView | null>
	diff(path: string): Promise<ProjectDiffView>
	/** Branches, commits, and changes against a branch's fork point or a commit. */
	compare?(request: ProjectCompareRequest): Promise<ProjectCompareReply | null>
	/** The staged and unstaged halves, and the writes on them. */
	index?: {
		changes(scope: ChangeScope): Promise<IndexChangesView | null>
		diff(scope: ChangeScope, path: string): Promise<IndexDiffView>
		change(request: ChangeRequestView): Promise<ChangeOutcomeView>
	}
	/** Runs `git init` where the folder has no repository. */
	createRepository?(): Promise<RepositoryInitOutcome>
}

type Load<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; value: T }
type Remote =
	| { key: string; state: 'error'; message: string }
	| { key: string; state: 'ready'; view: ProjectChangesView | null }

const OPEN_ALL_UP_TO = 12
const OPEN_FIRST_OTHERWISE = 3
const LARGE_FILE_COUNT = 200
const READ_AT_ONCE = 3

const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)
const SHORTCUT_GO = isMac ? '⌘P' : 'Ctrl+P'
const SHORTCUT_LIST = isMac ? '⌘⇧Y' : 'Ctrl+Shift+Y'

const keyOfBody = (viaKey: string, path: string) => `${viaKey}:${path}`
const failure = (error: unknown, context: string) => plainErrorText(error, context)
const storageKey = (scopeKey: string, base: string) => `namzu.changes.viewed.${scopeKey}.${base}`

function readMarks(key: string): Record<string, string> {
	try {
		const raw = viewState.getItem(key)
		const value = raw ? JSON.parse(raw) : {}
		if (!value || typeof value !== 'object') return {}
		return Object.fromEntries(
			Object.entries(value as Record<string, unknown>).filter(
				(entry): entry is [string, string] => typeof entry[1] === 'string',
			),
		)
	} catch {
		return {}
	}
}
function writeMarks(key: string, marks: Record<string, string>) {
	try {
		viewState.setItem(key, JSON.stringify(marks))
	} catch {
		// A mark is a convenience; without storage it lasts for this window.
	}
}

/** What the sections below read: the line feedback, which files are shown in full, and the notes. */
function ReviewContexts({
	feedback,
	inFull,
	defaultBranch,
	notes,
	children,
}: {
	feedback: ContextType<typeof LineFeedback>
	inFull: ContextType<typeof ShownInFull>
	defaultBranch: ContextType<typeof NotesDefaultBranch>
	/** Review threads and findings are of the project's own repository. */
	notes: boolean
	children: ReactNode
}) {
	return (
		<LineFeedback.Provider value={feedback}>
			<NotesDefaultBranch.Provider value={defaultBranch}>
				<DiffNotesShown shown={notes}>
					<ShownInFull.Provider value={inFull}>{children}</ShownInFull.Provider>
				</DiffNotesShown>
			</NotesDefaultBranch.Provider>
		</LineFeedback.Provider>
	)
}

export function ChangesReview({
	tools,
	timeline,
	turns,
	messages,
	dark,
	focus,
	onFocusHandled,
	undone,
	source,
	refreshToken,
	scopeKey,
	projectRoot,
	onOpenFile,
	onOpenInEditor,
	onOpenWorkingFile,
	onOpenWorkingInEditor,
	onShowInFolder,
	onCopy,
	onCommit,
	onReview,
	top,
	repository,
}: {
	/** The repository shown, where the project has more than its own folder. */
	repository?: RepositoryChoice
	tools: Record<string, Tool>
	timeline?: ThreadState['timeline']
	/** With `messages`, what tells where the most recent reply starts. */
	turns?: ThreadState['turns']
	messages?: ThreadState['messages']
	dark: boolean
	/** The file to scroll to first; a new object scrolls to it again. */
	focus?: FileFocus
	onFocusHandled?: () => void
	source?: WorkingTreeSource
	/** Changes when a turn settles, so the working tree is read again. */
	refreshToken?: number
	/** What marks as viewed are kept under: the conversation. */
	scopeKey?: string
	projectRoot?: string
	onOpenFile?: (path: string) => void
	onOpenInEditor?: (path: string) => void
	/** Open a working-tree path directly: the host already vouched for it. */
	onOpenWorkingFile?: (path: string) => void
	onOpenWorkingInEditor?: (path: string) => void
	onShowInFolder?: (path: string) => void
	onCopy?: (text: string, done: string) => void
	/** Opens the commit dialog, offered beside what is staged. */
	onCommit?: () => void
	/** Asks for a review, starting from the comparison on screen. */
	onReview?: (base: ChangesBase) => void
	/** Drawn above the files: the replies' Undo and Redo. */
	top?: ReactNode
	/** Edits Undo took back; the conversation's own list leaves them out. */
	undone?: ReadonlySet<string>
}) {
	const [display, setDisplayState] = useState<ChangesDisplay>(loadDisplay)
	const setDisplay = useCallback((patch: Partial<ChangesDisplay>) => {
		setDisplayState((value) => {
			const next = { ...value, ...patch }
			saveDisplay(next)
			return next
		})
	}, [])
	const [storedPosition, writePosition] = useStateKey(`namzu.changes.position.${scopeKey ?? ''}`)
	const [localPosition, setLocalPosition] = useState<string | null>(null)
	const rawPosition = scopeKey ? storedPosition : localPosition
	const position = useMemo(() => readReviewPosition(rawPosition), [rawPosition])
	const savePosition = useCallback(
		(next: ReviewPosition) => {
			const write = scopeKey ? writePosition : setLocalPosition
			write(
				JSON.stringify({
					...next,
					openOverrides: capOpenOverrides(next.openOverrides),
				}),
			)
		},
		[scopeKey, writePosition],
	)
	const [historicalFocus, setHistoricalFocus] = useState<FileFocus>()
	const base = focus ? CONVERSATION_BASE : position.base
	const ref = base.kind === 'branch' ? base.ref : undefined
	const sha = base.kind === 'commit' ? base.sha : undefined
	const compareBase = useMemo(
		() =>
			ref ? { kind: 'branch' as const, ref } : sha ? { kind: 'commit' as const, sha } : undefined,
		[ref, sha],
	)
	const [resolved, setResolved] = useState<{
		base: ChangesBase
		source: WorkingTreeSource
		exists: boolean
		parent?: string | null
	}>()
	const [version, setVersion] = useState(0)
	const [goOpen, setGoOpen] = useState(false)
	const root = useRef<HTMLDivElement>(null)
	const stack = useRef<HTMLDivElement>(null)

	// How much room the pane has decides what it can offer.
	const [width, setWidth] = useState(0)
	useEffect(() => {
		const el = root.current
		if (!el || typeof ResizeObserver === 'undefined') return
		const observer = new ResizeObserver((entries) => {
			const box = entries[0]?.contentRect
			if (box) setWidth(Math.round(box.width))
		})
		observer.observe(el)
		return () => observer.disconnect()
	}, [])
	const listFits = width >= LIST_FIT_WIDTH
	const listShown = display.showFiles && listFits
	const stackWidth = width - (listShown ? display.listWidth : 0)
	const splitFits = stackWidth >= SPLIT_FIT_WIDTH

	// What the folder is: a repository, and which branch counts as the usual one.
	const [probe, setProbe] = useState<
		{ state: 'loading' } | { state: 'ready'; repository: boolean; branches: BranchesReply | null }
	>(source ? { state: 'loading' } : { state: 'ready', repository: false, branches: null })
	const [branches, setBranches] = useState<Load<BranchesReply>>({ state: 'loading' })
	const [commits, setCommits] = useState<Load<CommitsReply>>({ state: 'loading' })
	const loadBranches = useCallback(() => {
		if (!source?.compare) return Promise.resolve(null)
		return source.compare({ op: 'branches' }).then((reply) => {
			if (reply?.op === 'branches') {
				setBranches({ state: 'ready', value: reply })
				return reply
			}
			return null
		})
	}, [source])
	// biome-ignore lint/correctness/useExhaustiveDependencies: asked again when the folder may have moved, to another branch among them.
	useEffect(() => {
		if (!source) {
			setProbe({ state: 'ready', repository: false, branches: null })
			return
		}
		let live = true
		const done = (repository: boolean, found: BranchesReply | null) =>
			live && setProbe({ state: 'ready', repository, branches: found })
		if (source.compare) {
			loadBranches().then(
				(reply) => done(reply !== null, reply),
				() => {
					setBranches({ state: 'error' })
					done(true, null)
				},
			)
		} else {
			source.changes().then(
				(view) => done(view !== null, null),
				() => done(true, null),
			)
		}
		return () => {
			live = false
		}
	}, [source, refreshToken, version])
	const context: BaseContext = {
		repository: probe.state === 'ready' ? probe.repository : true,
		defaultBranch: probe.state === 'ready' ? (probe.branches?.defaultBranch ?? null) : null,
		index: Boolean(source?.index),
	}
	const used = effectiveBase(base, context)
	// "All changes" is this branch against the usual one; on that branch itself, what is uncommitted.
	const reviewBase: ChangesBase =
		used.kind !== 'all'
			? used
			: context.defaultBranch &&
					probe.state === 'ready' &&
					probe.branches?.current !== context.defaultBranch
				? { kind: 'branch', ref: context.defaultBranch }
				: { kind: 'uncommitted' }
	const resolveNow =
		resolved?.base === compareBase && resolved?.source === source ? resolved : undefined
	const resolving = Boolean(compareBase && source?.compare && !resolveNow)
	// biome-ignore lint/correctness/useExhaustiveDependencies: refresh revalidates the saved comparison.
	useEffect(() => {
		if (!compareBase || !source?.compare) return
		let live = true
		source.compare({ op: 'resolve', base: compareBase }).then(
			(reply) => {
				if (live)
					setResolved({
						base: compareBase,
						source,
						exists: baseAfterResolve(compareBase, reply) === compareBase,
						parent: reply?.op === 'resolve' ? reply.parent : undefined,
					})
			},
			() => {
				if (live) setResolved({ base: compareBase, source, exists: true })
			},
		)
		return () => {
			live = false
		}
	}, [compareBase, source, refreshToken, version])
	useEffect(() => {
		if (resolveNow?.exists === false) savePosition({ base: DEFAULT_BASE, openOverrides: {} })
	}, [resolveNow, savePosition])
	const baseSource = describeCompare(base, context, resolveNow?.parent).source
	// Hiding whitespace needs git's own comparison, so the host's read gives way to it.
	// The staged and unstaged halves are read as git applies them, whitespace and all.
	const canHideWhitespace =
		baseSource.via !== 'receipts' && baseSource.via !== 'index' && Boolean(source?.compare)
	const via: BaseSource =
		baseSource.via === 'host' && display.hideWhitespace && source?.compare
			? { via: 'compare', base: { kind: 'head' } }
			: baseSource
	const hideWhitespace = display.hideWhitespace && canHideWhitespace
	const scope = via.via === 'index' ? via.scope : undefined
	const viaKey = `${JSON.stringify(via)}|${hideWhitespace}`

	// The changed files from git, for the base in effect.
	const [remote, setRemote] = useState<Remote>()
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new token or version asks again.
	useEffect(() => {
		if (
			!source ||
			via.via === 'receipts' ||
			probe.state !== 'ready' ||
			resolving ||
			resolveNow?.exists === false
		)
			return
		let live = true
		const request =
			via.via === 'host'
				? source.changes()
				: via.via === 'index'
					? (source.index?.changes(via.scope) ?? Promise.resolve(null))
					: (
							source.compare?.({ op: 'changes', base: via.base, hideWhitespace }) ??
							Promise.resolve(null)
						).then((reply) => (reply?.op === 'changes' ? reply : null))
		request.then(
			(view) => live && setRemote({ key: viaKey, state: 'ready', view }),
			(error) =>
				live &&
				setRemote({ key: viaKey, state: 'error', message: failure(error, 'read the changes') }),
		)
		return () => {
			live = false
		}
	}, [source, viaKey, probe.state, version, refreshToken, resolving, resolveNow?.exists])
	const remoteNow = remote?.key === viaKey ? remote : undefined

	// A reply link keeps that turn's patch for the linked file while the review is open.
	const target = focus ?? historicalFocus
	const lastOnly = via.via === 'receipts' && via.reply === 'last'
	const lastReply = lastOnly ? lastReplyStart({ timeline, turns, messages }) : undefined
	// Read when a comment is jumped to: one made on the reply on screen is already here.
	const replyShown = useRef<number | undefined>(undefined)
	replyShown.current = lastReply
	const receiptFiles = useMemo(() => {
		if (via.via !== 'receipts') return []
		if (lastOnly)
			return lastReply === undefined
				? []
				: conversationFiles({
						tools,
						timeline,
						since: lastReply,
						...(undone ? { undone } : {}),
					})
		const all = conversationFiles({ tools, timeline, ...(undone ? { undone } : {}) })
		if (target?.turn === undefined || target.path === undefined) return all
		const historical = conversationFiles({
			tools,
			timeline,
			turn: target.turn,
			...(undone ? { undone } : {}),
		}).find((file) => file.path === target.path)
		if (!historical) return all
		return all.some((file) => file.path === historical.path)
			? all.map((file) => (file.path === historical.path ? historical : file))
			: [...all, historical]
	}, [via.via, lastOnly, lastReply, tools, timeline, target, undone])
	// What the reply edited again after background work ended is in a later turn than the one a
	// comment names, so a comment on such a file is the conversation's.
	const editedLater = useMemo(
		() =>
			new Set(
				lastReply === undefined
					? []
					: conversationFiles({
							tools,
							timeline,
							since: lastReply + 1,
							...(undone ? { undone } : {}),
						}).map((file) => file.path),
			),
		[lastReply, tools, timeline, undone],
	)
	const shellNote =
		via.via === 'receipts' &&
		// The note speaks of the list on screen, so for one reply only that reply's commands count.
		(lastOnly
			? (timeline ?? []).flatMap((entry) => {
					const tool =
						entry.kind === 'tool' && entry.turn >= (lastReply as number)
							? tools[entry.id]
							: undefined
					return tool ? [tool] : []
				})
			: Object.values(tools)
		).some(
			(tool) =>
				(tool.status === 'completed' || tool.status === 'failed') &&
				(tool.title === 'bash' || tool.facts?.kind === 'command') &&
				!receiptOf(tool),
		)

	const files: ReviewFile[] = useMemo(() => {
		if (via.via === 'receipts') return receiptFiles
		return remoteNow?.state === 'ready' && remoteNow.view
			? remoteNow.view.files.map((file) => ({ ...file }))
			: []
	}, [via.via, receiptFiles, remoteNow])
	const loading = via.via !== 'receipts' && (probe.state === 'loading' || resolving || !remoteNow)
	const failed = remoteNow?.state === 'error' ? remoteNow.message : undefined

	// Display order: grouped by kind when asked; the stack and the list read the same order.
	const groups = useMemo(
		() => groupByKind(files, display.separateKinds),
		[files, display.separateKinds],
	)
	const ordered = useMemo(() => groups.flatMap((group) => group.files), [groups])
	const tree = useMemo(() => buildTree(ordered), [ordered])
	const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(new Set())
	const expandedFolders = useMemo(
		() => tree.folders.filter((id) => !collapsedFolders.has(id)),
		[tree, collapsedFolders],
	)
	const currentPosition = useMemo(
		() =>
			positionForFiles(
				position,
				files.map((file) => file.path),
			),
		[position, files],
	)
	const selected = focus ? undefined : currentPosition.anchor
	const openMap = focus ? {} : currentPosition.openOverrides
	const defaultOpen = (index: number) =>
		ordered.length <= OPEN_ALL_UP_TO || index < OPEN_FIRST_OTHERWISE
	const isOpen = (file: ReviewFile, index: number) =>
		(Object.hasOwn(openMap, file.path) ? openMap[file.path] : undefined) ?? defaultOpen(index)
	const setOpen = (path: string, open: boolean) =>
		savePosition({ ...currentPosition, anchor: path, openOverrides: { ...openMap, [path]: open } })

	// The text of each file, read when its section comes near and is open.
	const [bodies, setBodies] = useState<Record<string, DiffBody>>({})
	const limit = useMemo(() => createLimiter(READ_AT_ONCE), [])
	// What a mark remembers of each picture read, kept after the picture itself is let go.
	const stamps = useRef(new Map<string, string>())
	const seq = `${viaKey}:${version}:${refreshToken ?? 0}`
	// Keep the previous diff mounted while its update is read so scroll and selection stay in place.
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new sequence gets a clean read scope.
	const reads = useMemo(() => ({ live: true, paths: new Set<string>() }), [seq, source])
	useLayoutEffect(() => {
		reads.live = true
		return () => {
			reads.live = false
			reads.paths.clear()
		}
	}, [reads])
	const bodyKey = (path: string) => keyOfBody(viaKey, path)
	const request = useCallback(
		(file: ReviewFile) => {
			if (!source || via.via === 'receipts') return
			if (file.status === 'binary' && via.via !== 'index') return
			const key = keyOfBody(viaKey, file.path)
			if (reads.paths.has(key)) return
			reads.paths.add(key)
			limit(() => {
				if (!reads.live) return Promise.resolve(undefined)
				if (via.via === 'index')
					return source.index?.diff(via.scope, file.path) ?? Promise.resolve(undefined)
				return via.via === 'host'
					? source.diff(file.path)
					: (
							source.compare?.({ op: 'diff', base: via.base, path: file.path }) ??
							Promise.reject(new Error('Unavailable.'))
						).then((reply) => {
							if (reply?.op !== 'diff') throw new Error('Unavailable.')
							return reply
						})
			}).then(
				(view) => {
					if (!reads.live || !view) return
					// A picture has no text to mark as viewed, so its new side is what a mark remembers.
					const stamp = view.picture ? hashText(view.picture.after?.src ?? '') : undefined
					if (stamp) stamps.current.set(key, stamp)
					else stamps.current.delete(key)
					setBodies((all) => ({ ...all, [key]: { state: 'ready', ...view, stamp } }))
				},
				(error) =>
					reads.live &&
					setBodies((all) => ({
						...all,
						[key]: { state: 'error', message: failure(error, 'read this file') },
					})),
			)
		},
		[source, via, viaKey, reads, limit],
	)
	const bodyOf = (file: ReviewFile): DiffBody => {
		if (via.via === 'receipts')
			return {
				state: 'ready',
				before: file.content?.before ?? '',
				after: file.content?.after ?? '',
				binary: false,
				truncated: false,
			}
		// A staged or unstaged binary file is still read: its fingerprint comes with it.
		if (file.status === 'binary' && via.via !== 'index')
			return { state: 'ready', before: null, after: null, binary: true, truncated: false }
		return bodies[bodyKey(file.path)] ?? { state: 'loading' }
	}
	// Pictures are large: only those of the sections that are open stay held, and a section opened
	// again reads its own.
	useEffect(() => {
		if (!ordered.length) return
		const shown = new Set(ordered.filter(isOpen).map((file) => bodyKey(file.path)))
		const gone = Object.keys(bodies).filter((key) => {
			const body = bodies[key]
			return body?.state === 'ready' && body.picture && !shown.has(key)
		})
		if (!gone.length) return
		for (const key of gone) reads.paths.delete(key)
		setBodies((all) =>
			Object.fromEntries(Object.entries(all).filter(([key]) => !gone.includes(key))),
		)
	})
	// A diff is too large to open all at once when any loaded file trips the rich-diff gate.
	const tooLargeToExpand =
		ordered.length > LARGE_FILE_COUNT ||
		ordered.some((file) => {
			const body = bodies[bodyKey(file.path)]
			return (
				body?.state === 'ready' &&
				!body.binary &&
				!richDiffVerdict({
					before: body.before,
					after: body.after,
					added: file.added,
					removed: file.removed,
				}).rich
			)
		})

	// Marks as viewed, kept on this machine by conversation and base.
	const marksKey = storageKey(scopeKey ?? 'default', viaKey)
	const [marksState, setMarksState] = useState<{ key: string; marks: Record<string, string> }>(
		() => ({
			key: marksKey,
			marks: readMarks(marksKey),
		}),
	)
	if (marksState.key !== marksKey) setMarksState({ key: marksKey, marks: readMarks(marksKey) })
	const marks = marksState.key === marksKey ? marksState.marks : {}
	const fingerprint = (file: ReviewFile) => {
		const body = bodyOf(file)
		return fingerprintOf(
			file,
			body.state === 'ready' ? (body.stamp ?? body.after) : stamps.current.get(bodyKey(file.path)),
		)
	}
	const viewedOf = (file: ReviewFile): ViewedState =>
		viewedState(marks[file.path], fingerprint(file))
	const toggleViewed = (file: ReviewFile) => {
		const next = { ...marks }
		if (viewedOf(file) === 'viewed') delete next[file.path]
		else next[file.path] = fingerprint(file)
		setMarksState({ key: marksKey, marks: next })
		writeMarks(marksKey, next)
	}

	// Restore the anchor once its file list is available, leaving its open state intact.
	const [jump, setJump] = useState<string>()
	const jumpTo = (path: string) => {
		setOpen(path, true)
		setJump(path)
	}
	// A comment made on an added folder's file names the whole path; the list names it inside.
	const addedRoot = via.via === 'receipts' ? undefined : repository?.selected.folder
	const lineFeedback = useFolderFeedback(addedRoot)
	const referenceJump = lineFeedback?.jump
	const comments = lineFeedback?.comments
	useEffect(() => {
		const reference = referenceJump?.reference
		if (!reference?.side) return
		const target = comparisonTarget(reference.comparison)
		const shown = target.turn !== undefined && target.turn === replyShown.current
		const turn = shown ? undefined : target.turn
		const base: ChangesBase = shown ? { kind: 'last-reply' } : target.base
		setHistoricalFocus(turn === undefined ? undefined : { path: reference.path, turn })
		savePosition({ base, openOverrides: { [reference.path]: true }, anchor: reference.path })
		setJump(reference.path)
	}, [referenceJump, savePosition])
	const restoredAnchor = useRef<string | undefined>(undefined)
	useLayoutEffect(() => {
		const path = jump ?? selected
		if (!path || loading || (!jump && restoredAnchor.current === path)) return
		const el = Array.from(
			stack.current?.querySelectorAll<HTMLElement>('[data-file-section]') ?? [],
		).find((node) => node.dataset.path === path)
		if (!el || !stack.current) return
		stack.current.scrollTo({ top: el.offsetTop })
		restoredAnchor.current = path
		if (jump) setJump(undefined)
	}, [jump, selected, loading])

	useEffect(() => {
		if (!focus) return
		const path =
			focus.path && files.some((file) => file.path === focus.path) ? focus.path : undefined
		setHistoricalFocus(focus)
		savePosition({
			base: CONVERSATION_BASE,
			openOverrides: path ? { [path]: true } : {},
			anchor: path,
		})
		setJump(path)
		onFocusHandled?.()
	}, [focus, files, savePosition, onFocusHandled])

	// The writes on the staged and unstaged halves. The host refuses one for a file that changed
	// since it was shown; its reason stays above the list until the next write.
	const [writing, setWriting] = useState(false)
	const [notice, setNotice] = useState<{ text: string; error?: true }>()
	const [reverting, setReverting] = useState<RevertChoice>()
	const undoKey = `namzu.changes.undo.${source?.projectId ?? ''}`
	const [storedUndos, storeUndos] = useStateKey(undoKey)
	const undos = useMemo(() => readUndos(storedUndos), [storedUndos])
	const revertFocus = useRef<HTMLElement | null>(null)
	const change = async (request: ChangeRequestView, path: string) => {
		if (!source?.index || writing) return
		setWriting(true)
		setNotice(undefined)
		try {
			const outcome = await source.index.change(request)
			if (!outcome.ok) setNotice({ text: outcome.reason, error: true })
			else {
				// Read as it is now: another window may have reverted something while this write ran.
				const latest = readUndos(viewState.getItem(undoKey))
				if (request.action === 'undo') {
					if (request.undo) storeUndos(writeUndos(withoutUndo(latest, request.undo)))
					setNotice({ text: `Brought back the reverted change to ${path}.` })
				} else if (outcome.undo) storeUndos(writeUndos([...latest, outcome.undo]))
				else if (outcome.trash) setNotice({ text: `Moved ${path} to the trash.` })
				// The diff on screen no longer matches the file: its buttons go until it is read again.
				setBodies((all) => {
					const key = bodyKey(path)
					const body = all[key]
					if (body?.state !== 'ready') return all
					const { hunks: _hunks, fingerprint: _fingerprint, ...stale } = body
					return { ...all, [key]: stale }
				})
			}
		} catch (error) {
			setNotice({ text: failure(error, 'change this file'), error: true })
		} finally {
			setWriting(false)
			setVersion((value) => value + 1)
		}
	}
	const writesFor = (file: ReviewFile, open: boolean) => {
		if (!scope) return undefined
		const body = open ? bodyOf(file) : undefined
		// What is on screen is what is written; a closed file goes by the list's own reading.
		const fingerprint = (body?.state === 'ready' ? body.fingerprint : undefined) ?? file.fingerprint
		if (!fingerprint) return undefined
		const act = (action: 'stage' | 'unstage' | 'revert', hunk?: number) => {
			const request: ChangeRequestView = {
				action,
				path: file.path,
				fingerprint,
				...(hunk === undefined ? {} : { hunk }),
			}
			if (action !== 'revert') return void change(request, file.path)
			revertFocus.current = document.activeElement as HTMLElement | null
			setReverting({ request, path: file.path, status: file.status, block: hunk !== undefined })
		}
		return {
			scope,
			busy: writing,
			onBlock: (action: 'stage' | 'unstage' | 'revert', index: number) => act(action, index),
			onFile: (action: 'stage' | 'unstage' | 'revert') => act(action),
		}
	}
	const lastUndo: ChangeUndoView | undefined = source?.index ? undos.at(-1) : undefined

	const [creating, setCreating] = useState(false)
	const [createError, setCreateError] = useState<string>()
	const createRepository = async () => {
		if (!source?.createRepository || creating) return
		setCreating(true)
		setCreateError(undefined)
		setNotice(undefined)
		try {
			const outcome = await source.createRepository()
			if (!outcome.ok) setCreateError(`Couldn’t create the repository: ${outcome.reason}`)
			else {
				setNotice({ text: 'Created a Git repository.' })
				setVersion((value) => value + 1)
			}
		} catch (error) {
			setCreateError(failure(error, 'create the repository'))
		} finally {
			setCreating(false)
		}
	}

	const [inFull, setInFull] = useState<ReadonlySet<string>>(() => new Set())
	const shownInFull = useCallback((path: string, full: boolean) => {
		setInFull((all) => {
			if (all.has(path) === full) return all
			const next = new Set(all)
			if (full) next.add(path)
			else next.delete(path)
			return next
		})
	}, [])
	const find = useChangesFind({
		inFull,
		root,
		files: ordered,
		bodyOf,
		request,
		whole: via.via !== 'receipts',
		open: (path) => {
			const index = ordered.findIndex((file) => file.path === path)
			const file = ordered[index]
			if (!file || isOpen(file, index)) return
			// The match is scrolled to, not the top of its file.
			restoredAnchor.current = path
			setOpen(path, true)
		},
	})

	const copy = (text: string, done: string) => onCopy?.(text, done)
	const fromWorking = via.via !== 'receipts'
	const actions = {
		onOpenFile: fromWorking && onOpenWorkingFile ? onOpenWorkingFile : onOpenFile,
		onOpenInEditor: fromWorking && onOpenWorkingInEditor ? onOpenWorkingInEditor : onOpenInEditor,
		onShowInFolder: fromWorking ? onShowInFolder : undefined,
		// The working tree of an added folder names its files from that folder.
		projectRoot: addedRoot ?? projectRoot,
		onCopy: copy,
		// From the whole working tree, to the half where its files can be staged or reverted.
		onStageView:
			source?.index && !scope && (used.kind === 'uncommitted' || used.kind === 'all')
				? (path: string) => {
						savePosition({
							base: { kind: 'unstaged' },
							openOverrides: { [path]: true },
							anchor: path,
						})
						setJump(path)
					}
				: undefined,
	}

	const order = display.groupByFolder ? tree.order : ordered.map((file) => file.path)
	const onKeyDown = (event: React.KeyboardEvent) => {
		const target = event.target as HTMLElement
		const key = event.key.toLowerCase()
		if (primaryShortcutModifier(event, isMac) && !event.shiftKey && key === 'p') {
			event.preventDefault()
			setGoOpen(true)
			return
		}
		if (primaryShortcutModifier(event, isMac) && event.shiftKey && key === 'y' && listFits) {
			event.preventDefault()
			setDisplay({ showFiles: !display.showFiles })
			return
		}
		// Menus render in a portal but their key events still bubble here through React.
		if (!event.currentTarget.contains(target) || target.closest('input, textarea, [role="menu"]'))
			return
		const step = keyStep(event)
		if (!step) return
		event.preventDefault()
		const next = stepFile(order, selected, step)
		if (next) jumpTo(next)
	}

	// Go to file opens from anywhere in this pane (a click on the diff's text leaves focus on the page
	// itself, so the pane's own handler never hears the chord) and from the conversation beside it.
	// The message box is the one field there that gives the chord up, and only with nothing selected:
	// an answer being typed keeps it. A terminal keeps its own Ctrl+P.
	useEffect(() => {
		const onChord = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.shiftKey || event.altKey) return
			if (!primaryShortcutModifier(event, isMac) || event.key.toLowerCase() !== 'p') return
			const target = event.target as HTMLElement | null
			if (!target || target.closest('.changes-review')) return // the pane's handler has it
			if (target.closest('.xterm, [role="menu"], [role="dialog"]')) return
			const inPage = target === document.body || target === document.documentElement
			if (!inPage && !target.closest('.chat-stage')) return
			if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
				if (!target.closest('.composer-input')) return
				if (target.selectionStart !== target.selectionEnd) return
			}
			event.preventDefault()
			setGoOpen(true)
		}
		document.addEventListener('keydown', onChord)
		return () => document.removeEventListener('keydown', onChord)
	}, [])

	// The header the pane draws: the base chip, then search, the file list and the "..." menu.
	const hasFiles = ordered.length > 0
	useLayoutEffect(() => {
		publishChangesHeader({
			title: (
				<BaseMenu
					base={base}
					parent={resolveNow?.parent}
					context={context}
					branches={branches}
					commits={commits}
					repository={
						repository && repository.rows.length > 1
							? {
									value: repository.selected.folder ?? '',
									items: repository.rows.map((row) => ({
										value: row.folder ?? '',
										label: row.name,
										hint: row.branch ?? undefined,
									})),
									onChoose: (value) => repository.choose(value || undefined),
								}
							: undefined
					}
					onChoose={(next) => {
						setHistoricalFocus(undefined)
						restoredAnchor.current = undefined
						savePosition({ base: next, openOverrides: {} })
					}}
					onOpenCompare={() => {
						void loadBranches()?.catch(() => setBranches({ state: 'error' }))
						if (source?.compare)
							source.compare({ op: 'commits' }).then(
								(reply) =>
									setCommits(
										reply?.op === 'commits' ? { state: 'ready', value: reply } : { state: 'error' },
									),
								() => setCommits({ state: 'error' }),
							)
					}}
				/>
			),
			actions: (
				<>
					{onReview && context.repository && (
						<button
							type="button"
							className="changes-gate-button"
							onClick={() => onReview(reviewBase)}
						>
							Review…
						</button>
					)}
					{hasFiles && (
						<GoToFile
							files={ordered}
							open={goOpen}
							onOpenChange={setGoOpen}
							onPick={jumpTo}
							shortcut={SHORTCUT_GO}
						/>
					)}
					{hasFiles && listFits && (
						<ToolButton
							label={display.showFiles ? 'Hide files' : 'Show files'}
							tooltip={`${display.showFiles ? 'Hide files' : 'Show files'} (${SHORTCUT_LIST})`}
							pressed={display.showFiles}
							className="pane-control"
							onClick={() => setDisplay({ showFiles: !display.showFiles })}
						>
							<ListTreeIcon />
						</ToolButton>
					)}
					<ViewMenu
						display={display}
						onDisplay={setDisplay}
						listFits={listFits}
						splitFits={splitFits}
						onFind={find.open}
						canHideWhitespace={canHideWhitespace}
						hasFiles={hasFiles}
						tooLargeToExpand={tooLargeToExpand}
						shortcut={SHORTCUT_LIST}
						onCollapseAll={() =>
							savePosition({
								...currentPosition,
								openOverrides: Object.fromEntries(ordered.map((file) => [file.path, false])),
							})
						}
						onExpandAll={() =>
							savePosition({
								...currentPosition,
								openOverrides: Object.fromEntries(ordered.map((file) => [file.path, true])),
							})
						}
						onRefresh={() => setVersion((value) => value + 1)}
					/>
				</>
			),
		})
	})
	useEffect(() => () => publishChangesHeader({ title: null, actions: null }), [])

	const dragList = (event: React.PointerEvent<HTMLDivElement>) => {
		event.preventDefault()
		const el = event.currentTarget
		el.setPointerCapture(event.pointerId)
		const side = listSide(display.listPosition)
		const bounds = root.current?.getBoundingClientRect()
		if (!bounds) return
		const move = (e: PointerEvent) =>
			setDisplay({
				listWidth: clampListWidth(
					side === 'right' ? bounds.right - e.clientX : e.clientX - bounds.left,
				),
			})
		const stop = () => {
			el.removeEventListener('pointermove', move)
			el.removeEventListener('pointerup', stop)
			el.removeEventListener('pointercancel', stop)
		}
		el.addEventListener('pointermove', move)
		el.addEventListener('pointerup', stop)
		el.addEventListener('pointercancel', stop)
	}

	const empty = ordered.length === 0
	const emptyText = loading
		? 'Loading changes'
		: failed
			? 'Couldn’t load the changes'
			: used.kind === 'uncommitted'
				? 'No uncommitted changes'
				: used.kind === 'staged'
					? 'Nothing is staged'
					: used.kind === 'unstaged'
						? 'No unstaged changes'
						: 'No changes to show'
	const side = listSide(display.listPosition)
	// A folder without Git, with nothing to list, offers the repository that would give it something.
	const offerRepository =
		!loading && probe.state === 'ready' && !probe.repository && Boolean(source?.createRepository)
	return (
		<ReviewContexts
			feedback={lineFeedback}
			inFull={shownInFull}
			defaultBranch={context.defaultBranch}
			notes={addedRoot === undefined}
		>
			<div
				ref={root}
				className="changes-review"
				data-list={listShown ? side : undefined}
				style={
					{
						'--changes-list-width': `min(${display.listWidth}px, 38%)`,
					} as React.CSSProperties
				}
				onKeyDown={onKeyDown}
			>
				{find.bar}
				{top}
				<DiffNotesBars
					paths={ordered.map((file) => file.path)}
					comparisonFor={() => (lastOnly ? 'conversation' : comparisonOf(used))}
					open={jumpTo}
					root={() => stack.current}
				/>
				{notice && (
					<p className="changes-write-bar" role={notice.error ? 'alert' : 'status'}>
						<span>{notice.text}</span>
						<button
							type="button"
							className="changes-gate-button"
							onClick={() => setNotice(undefined)}
						>
							Dismiss
						</button>
					</p>
				)}
				{lastUndo && (
					<output className="changes-write-bar">
						<span>Reverted a change to {lastUndo.path}.</span>
						<button
							type="button"
							className="changes-gate-button"
							disabled={writing}
							onClick={() => void change({ action: 'undo', undo: lastUndo }, lastUndo.path)}
						>
							Undo
						</button>
						<button
							type="button"
							className="changes-gate-button"
							aria-label={`Keep ${lastUndo.path} reverted`}
							onClick={() => storeUndos(writeUndos(undos.slice(0, -1)))}
						>
							Keep
						</button>
					</output>
				)}
				{/* Each repository is committed by itself. A bar of its own: a narrow header has no
				    room for one more button. */}
				{repository?.commit && fromWorking && scope !== 'staged' && !empty && (
					<p className="changes-write-bar">
						<span />
						<button type="button" className="changes-gate-button" onClick={repository.commit}>
							Commit…
						</button>
					</p>
				)}
				{scope === 'staged' && onCommit && !empty && (
					<p className="changes-write-bar">
						<span>
							{ordered.length === 1 ? '1 file is staged.' : `${ordered.length} files are staged.`}
						</span>
						<button type="button" className="changes-gate-button" onClick={onCommit}>
							Commit staged…
						</button>
					</p>
				)}
				{reverting && (
					<ConfirmRemovalDialog
						{...revertWords(reverting)}
						failureAction="revert it"
						onConfirm={() => change(reverting.request, reverting.path)}
						onClose={() => setReverting(undefined)}
						returnFocus={() => revertFocus.current}
					/>
				)}
				{empty && offerRepository ? (
					<div className="changes-state">
						<p className="changes-state-title">Create a Git repository</p>
						<p className="changes-state-body">
							With Git, this folder’s changes can be tracked, reviewed and undone.
						</p>
						{createError && (
							<p className="changes-state-body changes-state-error" role="alert">
								{createError}
							</p>
						)}
						<button
							type="button"
							className="changes-gate-button"
							disabled={creating}
							onClick={() => void createRepository()}
						>
							{creating ? 'Creating…' : 'Create git repository'}
						</button>
					</div>
				) : empty ? (
					<div className="changes-state" role={failed ? 'alert' : 'status'}>
						<p className="changes-state-title">{emptyText}</p>
						{failed && (
							<>
								<p className="changes-state-body">{failed}</p>
								<button
									type="button"
									className="changes-gate-button"
									onClick={() => setVersion((value) => value + 1)}
								>
									Try again
								</button>
							</>
						)}
					</div>
				) : (
					<>
						{remoteNow?.state === 'ready' && remoteNow.view?.truncated && (
							<p className="changes-note changes-cut-note">
								Only the first changed files are shown.
							</p>
						)}
						<div className="changes-body">
							<div className="changes-stack" ref={stack}>
								{groups.map((group) => (
									<div key={group.kind} className="changes-group">
										{group.heading && <h3 className="changes-group-heading">{group.heading}</h3>}
										{group.files.map((file) => {
											const index = ordered.indexOf(file)
											const open = isOpen(file, index)
											// Comments made in the file view are of this file too.
											const commented = comments?.list.filter((item) => item.path === file.path)
											// A comment on the last reply is kept as that reply's, so it stays with it when
											// another follows.
											const comparison = lastOnly
												? comparisonOf(
														CONVERSATION_BASE,
														editedLater.has(file.path) ? undefined : lastReply,
													)
												: comparisonOf(used, target?.path === file.path ? target.turn : undefined)
											// A comment made on another comparison is not on screen: go to it first.
											const elsewhere = commented?.find(
												(item) => item.comparison !== (lastOnly ? comparison : comparisonOf(used)),
											)
											return (
												<FileSection
													key={file.path}
													file={file}
													body={open ? bodyOf(file) : undefined}
													writes={writesFor(file, open)}
													comments={commented?.length}
													onShowComments={() => {
														const first = elsewhere ?? commented?.[0]
														if (first) comments?.open(first)
													}}
													open={open}
													viewed={viewedOf(file)}
													display={{
														split: display.sideBySide && splitFits,
														wrap: display.wordWrap,
														highlight: display.highlightWords,
													}}
													dark={dark}
													fullContext={via.via !== 'receipts'}
													unfolded={find.expanded.has(file.path)}
													comparison={comparison}
													actions={actions}
													onToggle={() => setOpen(file.path, !open)}
													onToggleViewed={
														via.via === 'receipts' ? undefined : () => toggleViewed(file)
													}
													readVersion={seq}
													onRead={() => request(file)}
												/>
											)
										})}
									</div>
								))}
							</div>
							{listShown && (
								<>
									<div
										className="changes-list-handle"
										role="separator"
										aria-orientation="vertical"
										aria-label="Resize file list"
										tabIndex={0}
										onPointerDown={dragList}
										onKeyDown={(event) => {
											const step =
												event.key === 'ArrowLeft' ? -16 : event.key === 'ArrowRight' ? 16 : 0
											if (!step) return
											event.preventDefault()
											setDisplay({
												listWidth: clampListWidth(
													display.listWidth + (side === 'right' ? -step : step),
												),
											})
										}}
									/>
									<aside className="changes-files" aria-label="Changed files">
										{display.groupByFolder ? (
											<ReviewTreeView
												tree={tree}
												expanded={expandedFolders}
												onExpandedChange={(next) =>
													setCollapsedFolders(
														new Set(tree.folders.filter((id) => !next.includes(id))),
													)
												}
												selected={selected}
												onSelect={jumpTo}
											/>
										) : (
											<FlatFileList files={ordered} selected={selected} onSelect={jumpTo} />
										)}
									</aside>
								</>
							)}
						</div>
					</>
				)}
				{shellNote && (
					<p className="changes-note">
						File changes made by shell commands may be missing from this list.
					</p>
				)}
			</div>
		</ReviewContexts>
	)
}

export { ChangesHeaderSlot }
