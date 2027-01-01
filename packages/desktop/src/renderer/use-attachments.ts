import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AttachmentInput, AttachmentView, DesktopApi } from '../shared/protocol.js'
import { type PreparedAttachments, prepareAttachments } from './prepare-attachments.js'
import { registerUnsavedWork } from './unsaved-work.js'

/** What an add found besides the files it copied, for the draft's owner. */
export interface FoundFiles {
	/** Already in the conversation's folders: the message names them by path. */
	live: { path: string; folder: boolean }[]
	/** Folders outside them, which a message cannot carry. */
	outsideFolders: string[]
}

/** What the person is told of folders that were not attached, in a project or outside one. */
export function outsideText(folders: readonly string[], inProject: boolean): string {
	const place = inProject ? 'project' : 'conversation'
	const said =
		folders.length === 1
			? `“${folders[0]}” is a folder outside this ${place}, so it wasn’t attached.`
			: `${folders.length} folders outside this ${place} weren’t attached.`
	return inProject
		? `${said} Add it to the project to let Namzu read it.`
		: `${said} Drop the files you need instead.`
}

/**
 * Each pane keeps its own copy of a draft's files. A change made through one pane is read again by
 * the others, so the pane that shows the draft never sends an old list.
 */
const changed = new Set<(target: string, by: object) => void>()

/** Files that were not taken, each with its reason in words for the person. */
export class FilesRefused extends Error {}

const NOT_CHANGED = 'The files in your message weren’t changed. Open the conversation again.'

/** Draft ownership is captured before a chooser or file read yields. */
export function useAttachments(
	owner: string,
	connected: boolean,
	/** `owner` is the draft whose files the failure is about. */
	onError: (error: unknown, owner: string) => void,
	api: DesktopApi = window.namzu,
) {
	const report = useRef(onError)
	useLayoutEffect(() => {
		report.current = onError
	}, [onError])
	// Candidate caches are scoped to the bridge. An abandoned render must not
	// retire a committed read or expose another bridge's admitted files.
	const scope = useMemo(
		() => ({
			api,
			values: {} as Record<string, AttachmentView[]>,
			revisions: {} as Record<string, number>,
			reads: new Map<string, { revision: number; promise: Promise<void> }>(),
			// The read asked for last, also after it ended: an older one never replaces its answer.
			latest: new Map<string, object>(),
			pending: new Set<string>(),
			// Changes to one draft run one after another; a later one waits for the earlier.
			queued: new Map<string, number>(),
			tails: new Map<string, Promise<unknown>>(),
		}),
		[api],
	)
	const activeOwner = useRef<{ owner: string; scope: typeof scope } | null>(null)
	const [snapshot, setSnapshot] = useState<{
		scope: typeof scope | null
		files: Record<string, AttachmentView[]>
		busy: Record<string, boolean>
	}>({ scope: null, files: {}, busy: {} })
	useLayoutEffect(() => {
		const lifetime = { owner, scope }
		activeOwner.current = lifetime
		return () => {
			if (activeOwner.current !== lifetime) return
			activeOwner.current = null
			// Readiness can pause without ending this lifetime. Actual navigation
			// retires only the departed owner's read, not a next-owner setup read.
			scope.reads.delete(owner)
		}
	}, [owner, scope])
	const put = useCallback(
		(target: string, files: AttachmentView[]) => {
			if (activeOwner.current?.scope !== scope) return
			scope.values[target] = files
			setSnapshot((current) => ({
				scope,
				files: { ...(current.scope === scope ? current.files : scope.values), [target]: files },
				busy: current.scope === scope ? current.busy : {},
			}))
		},
		[scope],
	)
	const setBusy = (target: string, busy: boolean) => {
		if (activeOwner.current?.scope !== scope) return
		setSnapshot((current) => ({
			scope,
			files: current.scope === scope ? current.files : { ...scope.values },
			busy: { ...(current.scope === scope ? current.busy : {}), [target]: busy },
		}))
	}
	/**
	 * Settles once the list shows what main holds, and fails only when main could not be asked. A
	 * read that was overtaken, by a later read or by a change to the files, follows the newer state;
	 * one whose hook is gone ends without a word, since nothing shows its answer.
	 */
	const reload = useCallback(
		(target: string): Promise<void> => {
			if (activeOwner.current?.scope !== scope) return Promise.resolve()
			const revision = scope.revisions[target] ?? 0
			const current = scope.reads.get(target)
			if (current?.revision === revision) return current.promise
			const overtaken = () =>
				scope.latest.get(target) !== read || revision !== (scope.revisions[target] ?? 0)
			const read: { revision: number; promise: Promise<void> } = {
				revision,
				promise: Promise.resolve()
					.then(() => scope.api.attachments(target))
					.then(
						(files) => {
							if (activeOwner.current?.scope !== scope) return
							if (overtaken()) return reload(target)
							put(target, files)
						},
						(error: unknown) => {
							if (activeOwner.current?.scope !== scope) return
							if (overtaken()) return reload(target)
							throw error
						},
					)
					.finally(() => {
						if (scope.reads.get(target) === read) scope.reads.delete(target)
					}),
			}
			scope.reads.set(target, read)
			scope.latest.set(target, read)
			return read.promise
		},
		[put, scope],
	)
	useEffect(() => {
		const heard = (target: string, by: object) => {
			// A read still on its way may have been asked before the change, so it counts too.
			if (by === scope || (scope.values[target] === undefined && !scope.reads.has(target))) return
			scope.revisions[target] = (scope.revisions[target] ?? 0) + 1
			// A pane that cannot read now reads when it next shows the draft.
			void reload(target).catch(() => undefined)
		}
		changed.add(heard)
		return () => {
			changed.delete(heard)
		}
	}, [reload, scope])
	useEffect(() => {
		if (!connected || !owner) return
		const lifetime = activeOwner.current
		let active = true
		// Progressive conversation opening starts its explicit reload before this
		// owner's effect. Share that read so awaiting it confirms admitted files.
		if (scope.values[owner] === undefined || scope.reads.has(owner))
			void reload(owner).catch((error: unknown) => {
				if (
					active &&
					activeOwner.current === lifetime &&
					lifetime?.owner === owner &&
					lifetime.scope === scope &&
					// With a list on screen, a failed second look takes nothing from it.
					scope.values[owner] === undefined
				)
					report.current(error, owner)
			})
		return () => {
			active = false
		}
	}, [owner, connected, reload, scope])
	// What can be attached is added; what cannot is named in one plain note, and never holds back the rest.
	const admit = async (
		prepared: PreparedAttachments,
		target = owner,
	): Promise<AttachmentView[]> => {
		const { uploads, notes } = prepared
		const before = scope.values[target] ?? []
		if (!uploads.length) {
			if (notes.length) report.current(new FilesRefused(notes.join(' ')), target)
			return api.attachments(target)
		}
		let files: AttachmentView[]
		try {
			files = await api.addAttachments(target, uploads)
		} catch (error) {
			if (notes.length && error instanceof Error)
				throw new Error([...notes, error.message].join(' '))
			throw error
		}
		const known = new Set(before.map((file) => file.id))
		if (files.filter((file) => !known.has(file.id)).length < uploads.length)
			notes.push('Some files weren’t added because this message is full.')
		if (notes.length) report.current(new FilesRefused(notes.join(' ')), target)
		return files
	}
	const change = async (target: string, operation: () => Promise<AttachmentView[]>) => {
		if (activeOwner.current?.scope !== scope) throw new Error(NOT_CHANGED)
		// A drop that arrives while an earlier one is still being prepared waits its turn
		// instead of being ignored, so every file the person gave is considered.
		const earlier = scope.tails.get(target)
		scope.queued.set(target, (scope.queued.get(target) ?? 0) + 1)
		scope.pending.add(target)
		setBusy(target, true)
		const run = async () => {
			if (earlier) await earlier.catch(() => undefined)
			if (activeOwner.current?.scope !== scope) throw new Error(NOT_CHANGED)
			scope.revisions[target] = (scope.revisions[target] ?? 0) + 1
			const files = await operation()
			// A read can begin while the native chooser is open. Its older result must
			// not replace the mutation's admitted files when that chooser completes.
			scope.revisions[target] = (scope.revisions[target] ?? 0) + 1
			put(target, files)
			for (const tell of changed) tell(target, scope)
		}
		// Until it is handed over, the change is only this window's: a restart waits for it, also while
		// the system's file chooser is open.
		const release = registerUnsavedWork()
		const mine = run()
		scope.tails.set(target, mine)
		try {
			await mine
		} finally {
			release()
			const left = (scope.queued.get(target) ?? 1) - 1
			if (left > 0) scope.queued.set(target, left)
			else {
				scope.queued.delete(target)
				scope.tails.delete(target)
				scope.pending.delete(target)
				setBusy(target, false)
			}
		}
	}
	return {
		files: snapshot.scope === scope ? (snapshot.files[owner] ?? []) : [],
		loaded: snapshot.scope === scope && snapshot.files[owner] !== undefined,
		busy: snapshot.scope === scope && (snapshot.busy[owner] ?? false),
		isBusy: (target: string) => scope.pending.has(target),
		get: (target: string) => scope.values[target] ?? [],
		/** Resolves once the changes now running on these drafts have ended, however they end. */
		settled: (...targets: string[]) =>
			Promise.allSettled(targets.map((target) => scope.tails.get(target))),
		reload,
		/** The app's main process changed this draft's files itself, and these are what it holds. */
		given: (target: string, files: AttachmentView[]) => {
			if (activeOwner.current?.scope !== scope) return
			scope.revisions[target] = (scope.revisions[target] ?? 0) + 1
			put(target, files)
			for (const tell of changed) tell(target, scope)
		},
		pick: async (): Promise<FoundFiles> => {
			const found: FoundFiles = { live: [], outsideFolders: [] }
			await change(owner, async () => {
				const files = await api.pickAttachments(owner)
				if (!files.length) return api.attachments(owner)
				const prepared = await prepareAttachments(files)
				found.live = prepared.live ?? []
				return admit(prepared)
			})
			return found
		},
		add: async (files: File[]): Promise<FoundFiles> => {
			const found: FoundFiles = { live: [], outsideFolders: [] }
			await change(owner, async () => {
				const located = (await api.locateFiles?.(owner, files)) ?? []
				const copies = files.filter((_, index) => {
					const at = located[index]
					if (at?.kind === 'inside') found.live.push({ path: at.path, folder: at.folder })
					else if (at?.kind === 'outsideFolder') found.outsideFolders.push(at.name)
					else return true
					return false
				})
				return admit(await prepareAttachments(copies))
			})
			return found
		},
		/** A copy of a file the draft names by path; it throws when nothing was added. */
		copy: (path: string) =>
			change(owner, async () => {
				const known = new Set((scope.values[owner] ?? []).map((file) => file.id))
				const files = (await api.attachFileCopy?.(owner, path)) ?? []
				if (!files.some((file) => !known.has(file.id)))
					throw new Error('The copy wasn’t added because this message is full.')
				return files
			}),
		/** For files brought from outside the window, into the conversation made for them. */
		addTo: (target: string, files: AttachmentInput[]) =>
			change(target, async () => admit(await prepareAttachments(files), target)),
		remove: (id: string) =>
			change(owner, async () => {
				await api.removeAttachment(owner, id)
				return api.attachments(owner)
			}),
		/** A marked copy takes a draft picture's place; on a refusal the picture stays as it was. */
		replace: async (id: string, file: File, notes: string) => {
			const write = api.replaceAttachment
			if (!write) throw new Error('This picture can’t be marked here.')
			const target = owner
			await change(target, async () => {
				const prepared = await prepareAttachments([file])
				const upload = prepared.uploads[0]
				if (!upload) throw new Error(prepared.notes.join(' ') || NOT_CHANGED)
				return write(target, id, upload, notes)
			})
		},
		/**
		 * The files of one box go to another; given `words`, its text goes with them or nothing does.
		 * `only` names the files that go, where some stay behind.
		 */
		promote: async (from: string, to: string, words?: string, only?: string[]) => {
			scope.revisions[from] = (scope.revisions[from] ?? 0) + 1
			scope.revisions[to] = (scope.revisions[to] ?? 0) + 1
			const files = await api.moveAttachments(from, to, words, only)
			scope.revisions[from] = (scope.revisions[from] ?? 0) + 1
			scope.revisions[to] = (scope.revisions[to] ?? 0) + 1
			put(from, only ? (scope.values[from] ?? []).filter((file) => !only.includes(file.id)) : [])
			put(to, files)
		},
		/** Files a message took leave the box at once; what main then holds has the last word. */
		consume: (target: string, ids: string[]) => {
			scope.revisions[target] = (scope.revisions[target] ?? 0) + 1
			// A list not read yet stays unread: an empty one here would hide files main still holds.
			const files = scope.values[target]
			if (files)
				put(
					target,
					files.filter((file) => !ids.includes(file.id)),
				)
			// A send that failed at once has its files back already, and may be consumed again here.
			if (ids.length) void reload(target).catch(() => undefined)
		},
	}
}
