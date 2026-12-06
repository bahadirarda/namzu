import { dirname } from 'node:path'
import type { DesktopDiagnosticContext, DesktopDiagnosticEvent } from './diagnostics.js'

/**
 * The native folder chooser (the Windows shell's own folder dialog, parented to the window).
 *
 * Nothing slow runs before it opens: the start folder is a plain string (the folder the person
 * chose last time, or Documents), never checked on disk first, and a chooser never starts in a
 * network or WSL location unless the person used one last. What follows the choice (access
 * checks, the engine) runs after, and `ready` times it.
 */

export type FolderReadyStage = 'dialog' | 'row'
export type FolderPickerKind = 'project' | 'new-project' | 'locate' | 'other'

interface DialogResult {
	canceled: boolean
	filePaths: string[]
}

export interface FolderPickerDeps<Window> {
	showOpenDialog(
		window: Window,
		options: { title: string; defaultPath?: string; properties: 'openDirectory'[] },
	): Promise<DialogResult>
	record(event: DesktopDiagnosticEvent, context?: DesktopDiagnosticContext): void
	/** A local folder to start in when nothing was chosen yet. */
	documents(): string
	now?: () => number
}

export interface FolderPicker<Window> {
	/** The folder the person chose, or undefined when they cancelled. */
	choose(
		window: Window,
		input: { title: string; kind: FolderPickerKind; requestedAt?: number },
	): Promise<string | undefined>
	/**
	 * Starts the clock for what follows a choice; call the result when the folder is ready. A
	 * `stage` names which moment is timed: the trust dialog shown (`dialog`) or the project row
	 * shown after trust (`row`); without one it is the whole answer.
	 */
	ready(kind: FolderPickerKind, stage?: FolderReadyStage): () => void
	/** A folder chosen some other way (a drop) also becomes the next start folder. */
	remember(path: string): void
}

export function createFolderPicker<Window>(deps: FolderPickerDeps<Window>): FolderPicker<Window> {
	const now = deps.now ?? (() => performance.now())
	let last: string | undefined
	const start = (): string | undefined => {
		if (last) return last
		try {
			return deps.documents() || undefined
		} catch {
			return undefined
		}
	}
	return {
		async choose(window, { title, kind, requestedAt }) {
			const began = requestedAt ?? now()
			const defaultPath = start()
			const calling = now()
			const picked = await deps.showOpenDialog(window, {
				title,
				...(defaultPath ? { defaultPath } : {}),
				properties: ['openDirectory'],
			})
			const answered = now()
			deps.record('folder_picker_opened', {
				operation: `folder.${kind}`,
				beforeDialogMs: Math.max(0, Math.round(calling - began)),
				dialogMs: Math.max(0, Math.round(answered - calling)),
				count: picked.canceled || !picked.filePaths[0] ? 0 : 1,
			})
			const chosen = picked.canceled ? undefined : picked.filePaths[0]
			if (!chosen) return undefined
			last = dirname(chosen) || chosen
			return chosen
		},
		ready(kind, stage) {
			const began = now()
			return () =>
				deps.record('folder_picked_ready', {
					operation: `folder.${kind}${stage ? `.${stage}` : ''}`,
					readyMs: Math.max(0, Math.round(now() - began)),
				})
		},
		remember(path) {
			last = dirname(path) || path
		},
	}
}
