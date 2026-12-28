import { copyTextPayload } from '../../shared/clipboard-text.js'
import type { DesktopApi, ProjectFileContent } from '../../shared/protocol.js'
import { plainErrorText } from '../plain-error.js'
import { type Editor, type OpenTarget, openInEntries } from './open-in.js'

/** One entry of the right-click menu of a file link or of a row in the Files tree. */
export interface FileLinkAction {
	id: OpenTarget | 'add-to-message' | 'copy-path' | 'copy-relative-path' | 'copy-contents'
	label: string
	run(): void
}

export interface FileLinkTarget {
	/** As the host resolved it: relative to the folder, or absolute for a file made outside it. */
	path: string
	line?: number
	absolute: boolean
	/** The folder a relative path stands in, when it is known. */
	root?: string
	/** Asks for that folder when the path is copied, where the menu cannot know it beforehand. */
	rootLater?: () => Promise<string | undefined>
	/** The path names a folder: nothing is offered that only a file can do. */
	folder?: boolean
	/** Names the path in the message box. Absent where the box cannot take it. */
	addToMessage?: () => void
	projectId: string
	sessionId?: string
	editors: readonly Editor[]
}

/** The path below `root` written the way that computer writes it. */
export function pathOnComputer(root: string, path: string): string {
	const separator = root.includes('\\') ? '\\' : '/'
	return `${root.replace(/[\\/]+$/, '')}${separator}${path.split('/').join(separator)}`
}

/** A whole path, as a file of an added folder or one made outside the folder is named. */
const WHOLE = /^(?:\/|[A-Za-z]:[\\/])/

/** What a right-click on a file link offers; only what this file and this computer can do. */
export function fileLinkActions(
	target: FileLinkTarget,
	api: DesktopApi,
	notify: (text: string, options?: { tone: 'success' | 'warning' }) => void,
): FileLinkAction[] {
	const { path, line, absolute, root, rootLater, folder, projectId, sessionId, editors } = target
	const attempt = (doing: string, action: () => Promise<unknown> | undefined) => () => {
		void Promise.resolve()
			.then(action)
			.catch((failure: unknown) => notify(plainErrorText(failure, doing), { tone: 'warning' }))
	}
	const copy = async (text: string) => {
		await api.copyText?.(copyTextPayload(text))
		notify('Copied to clipboard.', { tone: 'success' })
	}
	const actions: FileLinkAction[] = []
	if (target.addToMessage)
		actions.push({ id: 'add-to-message', label: 'Add to message', run: target.addToMessage })
	for (const entry of openInEntries(path, editors)) {
		if (folder && entry.target === 'system') continue
		let open: (() => Promise<void> | undefined) | undefined
		if (!absolute) {
			if (api.openProjectPath)
				open = () =>
					api.openProjectPath?.(
						projectId,
						path,
						entry.target,
						entry.target === 'editor' ? line : undefined,
					)
		} else if (
			// A file made outside the folder can be shown or handed to its own program, nothing else.
			api.openSessionOutput &&
			sessionId &&
			(entry.target === 'file-manager' || entry.target === 'system')
		) {
			const where = entry.target
			open = () => api.openSessionOutput?.(sessionId, path, where)
		}
		if (open)
			actions.push({ id: entry.target, label: entry.label, run: attempt('open the file', open) })
	}
	if (!api.copyText) return actions
	// A file of an added folder is the project's own, named the whole way: it has no shorter name.
	const whole = !absolute && WHOLE.test(path)
	const full = absolute
		? path
		: whole
			? /^[A-Za-z]:/.test(path)
				? path.replaceAll('/', '\\')
				: path
			: root
				? pathOnComputer(root, path)
				: undefined
	if (full || (!absolute && rootLater))
		actions.push({
			id: 'copy-path',
			label: 'Copy path',
			run: attempt('copy the path', async () => {
				if (full) return copy(full)
				const found = await rootLater?.()
				if (!found) throw new Error('The folder of this file is not known.')
				return copy(pathOnComputer(found, path))
			}),
		})
	if (!absolute && !whole)
		actions.push({
			id: 'copy-relative-path',
			label: 'Copy relative path',
			run: attempt('copy the path', () =>
				copy(root?.includes('\\') ? path.split('/').join('\\') : path),
			),
		})
	const read: (() => Promise<ProjectFileContent>) | undefined = absolute
		? api.readSessionOutput && sessionId
			? () => api.readSessionOutput?.(sessionId, path) as Promise<ProjectFileContent>
			: undefined
		: api.readProjectFile
			? () => api.readProjectFile?.(projectId, path) as Promise<ProjectFileContent>
			: undefined
	if (read && !folder)
		actions.push({
			id: 'copy-contents',
			label: 'Copy contents',
			run: attempt('copy the file', async () => {
				const file = await read()
				if (file.kind === 'text' && file.text !== undefined) return copy(file.text)
				notify(
					file.kind === 'too-large'
						? 'That file is too large to copy.'
						: 'That file is not text, so there is nothing to copy.',
					{ tone: 'warning' },
				)
			}),
		})
	return actions
}
