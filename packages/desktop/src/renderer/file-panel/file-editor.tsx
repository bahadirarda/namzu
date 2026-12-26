import { useCallback, useEffect, useRef, useState } from 'react'
import type { DesktopApi, ProjectFileContent } from '../../shared/protocol.js'
import { ConfirmRemovalDialog } from '../confirm-removal-dialog.js'
import { plainErrorText } from '../plain-error.js'
import { Button } from '../ui/button.js'
import { useUnsavedWork } from '../unsaved-work.js'
import { useStateKey } from '../view-state.js'
import { useEditorFind } from './file-find.js'
import { type FileDraft, fileDraftKey, updateFileDraft } from './file-tabs.js'
import { baseNameOf } from './project-refs.js'

/** Whether what is typed saves itself; kept unless the person turned it off. */
const AUTO_SAVE_KEY = 'namzu.files.auto-save'
/** How long the typing has to pause before the file is written. */
const AUTO_SAVE_MS = 1000

/** A text this window wrote, for as long as the view may still hold the text it replaced. */
export interface LandedSave {
	from: readonly string[]
	revision: string
	text: string
}

/** The write was refused because the file is no longer the one that was edited. */
class FileConflict extends Error {}

export function useFileEdits(api: DesktopApi) {
	const [drafts, setDrafts] = useState<ReadonlyMap<string, FileDraft>>(() => new Map())
	// A save reads and rebases the draft after it has been waiting, so it needs the newest one.
	const draftsNow = useRef(drafts)
	const change = useCallback(
		(next: (value: ReadonlyMap<string, FileDraft>) => ReadonlyMap<string, FileDraft>) => {
			draftsNow.current = next(draftsNow.current)
			setDrafts(draftsNow.current)
		},
		[],
	)
	/** Files whose last save failed. They wait for the person; an empty text says nothing more. */
	const [failures, setFailures] = useState<ReadonlyMap<string, string>>(() => new Map())
	const [landed, setLanded] = useState<ReadonlyMap<string, LandedSave>>(() => new Map())
	const [saving, setSaving] = useState<string>()
	const inFlight = useRef<{ key: string; done: Promise<void> }>(undefined)
	const [refresh, setRefresh] = useState(0)
	const [stored, setStored] = useStateKey(AUTO_SAVE_KEY)
	const autoSave = stored !== 'off'
	const setAutoSave = useCallback((on: boolean) => setStored(on ? null : 'off'), [setStored])
	const [leave, setLeave] = useState<{
		projectId: string
		path: string
		proceed: () => void
		trigger: HTMLElement | null
	}>()
	const hold = useCallback((key: string, message?: string) => {
		setFailures((value) => {
			if (message === undefined && !value.has(key)) return value
			const next = new Map(value)
			if (message === undefined) next.delete(key)
			else next.set(key, message)
			return next
		})
	}, [])
	const update = useCallback(
		(key: string, draft?: FileDraft) => {
			change((value) =>
				// While the file is being written, going back to the old text is still a change to write.
				draft && inFlight.current?.key === key
					? new Map(value).set(key, draft)
					: updateFileDraft(value, key, draft),
			)
			if (!draftsNow.current.has(key)) hold(key)
		},
		[change, hold],
	)
	const reload = useCallback(() => setRefresh((value) => value + 1), [])
	/** Writes the newest text of one file, against `revision` when the person chose to overwrite. */
	const save = useCallback(
		async (projectId: string, path: string, revision?: string) => {
			const write = api.writeProjectFile
			if (!write) throw new Error('Saving files is unavailable.')
			const key = fileDraftKey(projectId, path)
			while (inFlight.current) await inFlight.current.done.catch(() => undefined)
			const sent = draftsNow.current.get(key)
			if (!sent) return
			const used = revision ?? sent.revision
			const run = async () => {
				const result = await write(projectId, path, sent.text, used)
				if (result.kind === 'conflict') {
					change((value) => {
						const current = value.get(key)
						return current
							? new Map(value).set(key, { ...current, acknowledged: undefined })
							: value
					})
					throw new FileConflict('The file changed on disk. Review the conflict in the editor.')
				}
				hold(key)
				// The next save is made against what this one left, so that is read back first.
				const now = await api.readProjectFile?.(projectId, path).catch(() => undefined)
				const written = now?.kind === 'text' && now.text === sent.text ? now.revision : undefined
				if (written) {
					setLanded((value) => {
						const before = value.get(key)
						const from = [...(before?.from ?? []), before?.revision, sent.revision, used]
						return new Map(value).set(key, {
							from: from.filter((item): item is string => !!item && item !== written).slice(-8),
							revision: written,
							text: sent.text,
						})
					})
				}
				change((value) => {
					const current = value.get(key)
					if (!current) return value
					if (written)
						return updateFileDraft(value, key, {
							original: sent.text,
							revision: written,
							text: current.text,
						})
					// Unreadable after the write: what was sent is on disk. Read and different: someone
					// wrote over it since, and the draft stays for the editor to show that conflict.
					if (current.text === sent.text)
						return now ? value : updateFileDraft(value, key, undefined)
					// Changed while it was written, even back to the old text: what was sent is what the
					// draft now differs from.
					return new Map(value).set(key, { ...current, original: sent.text })
				})
			}
			const done = run()
			inFlight.current = { key, done }
			setSaving(key)
			try {
				await done
			} catch (failure) {
				hold(key, plainErrorText(failure, 'save the file'))
				throw failure
			} finally {
				inFlight.current = undefined
				setSaving(undefined)
				change((value) => {
					const current = value.get(key)
					return current ? updateFileDraft(value, key, current) : value
				})
				if (!draftsNow.current.has(key)) hold(key)
				reload()
			}
		},
		[api, change, hold, reload],
	)
	// What was typed saves itself once the typing pauses. A file whose save failed is left alone,
	// and nothing is written while the person is being asked whether to keep the edits.
	useEffect(() => {
		if (!autoSave || saving || leave) return
		const next = [...drafts.keys()].find((key) => !failures.has(key))
		if (!next) return
		const [projectId = '', path = ''] = JSON.parse(next) as string[]
		const timer = setTimeout(() => {
			void save(projectId, path).catch((failure) => {
				// Nobody pressed anything: the conflict block says it, so no second line does.
				if (failure instanceof FileConflict) hold(next, '')
			})
		}, AUTO_SAVE_MS)
		return () => clearTimeout(timer)
	}, [autoSave, saving, leave, drafts, failures, save, hold])
	const edited = [...drafts.keys()].map((key) => baseNameOf((JSON.parse(key) as string[])[1] ?? ''))
	useUnsavedWork(drafts.size > 0, `Unsaved edits to ${edited.join(', ')}`, async () => {
		for (const key of drafts.keys()) {
			const [projectId = '', path = ''] = JSON.parse(key) as string[]
			await save(projectId, path)
		}
	})
	const guard = useCallback(
		(projectId: string | undefined, path: string | undefined, proceed: () => void) => {
			const key = projectId && path ? fileDraftKey(projectId, path) : undefined
			if (!projectId || !path || !key || !draftsNow.current.has(key)) return proceed()
			const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
			const ask = () => setLeave({ projectId, path, proceed, trigger })
			if (!autoSave || failures.has(key)) return ask()
			// With auto save there is nothing to ask, unless the text could not be written.
			save(projectId, path).then(() => (draftsNow.current.has(key) ? ask() : proceed()), ask)
		},
		[autoSave, failures, save],
	)
	const dialog = leave && (
		<ConfirmRemovalDialog
			title={`Save changes to ${baseNameOf(leave.path)}?`}
			description="Save your edits before leaving this file, or discard them."
			actionLabel="Save"
			pendingLabel="Saving…"
			tone="default"
			failureAction="save the file"
			onConfirm={async () => {
				await save(leave.projectId, leave.path)
				leave.proceed()
			}}
			onClose={() => setLeave(undefined)}
			returnFocus={() => (leave.trigger?.isConnected ? leave.trigger : null)}
			sideAction={{
				label: 'Discard',
				run: async () => {
					update(fileDraftKey(leave.projectId, leave.path))
					leave.proceed()
					setLeave(undefined)
				},
			}}
		/>
	)
	return {
		drafts,
		saving,
		failures,
		landed,
		autoSave,
		setAutoSave,
		refresh,
		update,
		hold,
		reload,
		save,
		guard,
		dialog,
	}
}

export type FileEdits = ReturnType<typeof useFileEdits>

export function FileEditor({
	edits,
	projectId,
	path,
	content,
	loading,
	onExit,
}: {
	edits: FileEdits
	projectId: string
	path: string
	content?: ProjectFileContent
	loading: boolean
	onExit: () => void
}) {
	const key = fileDraftKey(projectId, path)
	const draft = edits.drafts.get(key)
	// Until the view has read the file again after a save, it still holds the text that was replaced.
	const landed = edits.landed.get(key)
	const behind = !!content?.revision && !!landed?.from.includes(content.revision)
	const revision = behind ? landed?.revision : content?.revision
	const baseline = behind ? landed?.text : content?.text
	const error = edits.failures.get(key)
	const held = edits.failures.has(key)
	const input = useRef<HTMLTextAreaElement>(null)
	useEffect(() => input.current?.focus(), [])
	const root = useRef<HTMLElement>(null)
	// The box itself holds bare newlines; any other value would move the cursor to the end.
	const shownText = (draft?.text ?? baseline ?? '').replace(/\r\n?/g, '\n')
	const locked = (!edits.autoSave && edits.saving === key) || (!draft && !revision)
	const find = useEditorFind({ root, box: input, value: shownText, writable: !locked })
	const observed = revision ?? ''
	const conflict =
		!loading &&
		edits.saving !== key &&
		draft &&
		observed !== draft.revision &&
		observed !== draft.acknowledged
	const save = async (overwrite = false) => {
		if (!draft) return
		try {
			await edits.save(projectId, path, overwrite ? revision : undefined)
			// With auto save the person is still writing; without it, saving ends the edit.
			if (!edits.autoSave) onExit()
		} catch {
			// The failure is shown from the edits' own record, and the text stays.
		}
	}
	return (
		<section
			ref={root}
			className="file-editor"
			aria-label="File editor"
			onKeyDown={(event) => {
				if (
					(event.ctrlKey || event.metaKey) &&
					!event.altKey &&
					!event.shiftKey &&
					event.key.toLowerCase() === 's'
				) {
					event.preventDefault()
					event.stopPropagation()
					if (edits.autoSave || !edits.saving) void save()
				}
			}}
		>
			{find.bar}
			<div className="file-editor-actions">
				{(!edits.autoSave || held) && (
					<Button
						type="button"
						size="xs"
						disabled={!draft || !!edits.saving}
						onClick={() => void save()}
					>
						Save
					</Button>
				)}
				<Button
					type="button"
					size="xs"
					variant="outline"
					onClick={() => edits.guard(projectId, path, onExit)}
				>
					Preview
				</Button>
			</div>
			{conflict && (
				<fieldset className="file-editor-actions" aria-label="File conflict">
					<output>This file changed on disk.</output>
					<Button
						type="button"
						size="xs"
						variant="outline"
						disabled={!!edits.saving}
						onClick={() => {
							edits.update(key)
							edits.reload()
							if (!revision) onExit()
						}}
					>
						Reload
					</Button>
					<Button
						type="button"
						size="xs"
						variant="outline"
						disabled={!revision || !!edits.saving}
						onClick={() => void save(true)}
					>
						Overwrite
					</Button>
					<Button
						type="button"
						size="xs"
						variant="outline"
						disabled={!!edits.saving}
						onClick={() => {
							edits.update(key, { ...draft, acknowledged: observed })
							// Keeping one's own text is not saving it: auto save leaves this file alone.
							edits.hold(key, '')
						}}
					>
						Keep mine
					</Button>
				</fieldset>
			)}
			{error && <p role="alert">{error}</p>}
			<div className="file-editor-box">
				{find.marks}
				<textarea
					ref={input}
					aria-label={`Edit ${baseNameOf(path)}`}
					// Code is read left to right, whatever language its comments are in.
					dir="ltr"
					spellCheck={false}
					value={shownText}
					disabled={locked}
					onChange={(event) => {
						const original = draft?.original ?? baseline
						const baseRevision = draft?.revision ?? revision
						if (original === undefined || !baseRevision) return
						const entered = event.target.value
						// Typed back to what it was: the old text exactly, newlines and all, which the edits
						// drop, or keep while a write of other text is on its way.
						const text =
							entered === original.replace(/\r\n?/g, '\n')
								? original
								: original.includes('\r\n') && !original.replaceAll('\r\n', '').includes('\n')
									? entered.replaceAll('\n', '\r\n')
									: entered
						edits.update(key, { ...draft, original, revision: baseRevision, text })
					}}
				/>
			</div>
		</section>
	)
}
