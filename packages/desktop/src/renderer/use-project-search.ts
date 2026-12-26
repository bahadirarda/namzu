import { useEffect, useMemo, useRef, useState } from 'react'
import type { DesktopApi, ProjectTextMatch, ProjectTextSearch } from '../shared/protocol.js'
import { type FileHit, prepareIndex, searchFiles } from './file-panel/file-search.js'

type Bridge = Pick<DesktopApi, 'projectFileIndex' | 'searchProjectText'>

/** How long typing must pause before the files' text is read. */
export const PROJECT_SEARCH_DELAY_MS = 220
export const PROJECT_FILE_HITS = 50

export type ProjectTextState =
	| { status: 'idle' }
	| { status: 'searching' }
	| { status: 'done'; result: ProjectTextSearch }
	| { status: 'failed' }

/** What the search window finds in the project's own files. */
export interface ProjectSearch {
	/** The text in the box; the answers below are for it. */
	onQueryChange: (query: string) => void
	/** Files whose name or folder matches; undefined while the names are still being read. */
	files: readonly FileHit[] | undefined
	filesFailed: boolean
	/** Only part of a very large project's names were read. */
	filesPartial: boolean
	text: ProjectTextState
	retry: () => void
	openFile: (path: string) => void
	openLine: (match: ProjectTextMatch) => void
}

/**
 * The names are read once each time the window opens; the text is searched again as the box
 * changes, and only the newest search may answer. Undefined where there are no files to search.
 */
export function useProjectSearch(
	api: Bridge | undefined,
	projectId: string | undefined,
	open: boolean,
	openFile: (path: string) => void,
	openLine: (match: ProjectTextMatch) => void,
): ProjectSearch | undefined {
	const [query, setQuery] = useState('')
	const [index, setIndex] = useState<{
		projectId: string
		paths?: string[]
		truncated?: boolean
		failed?: boolean
	}>()
	const [text, setText] = useState<{ query: string; projectId: string; state: ProjectTextState }>()
	const [attempt, setAttempt] = useState(0)
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
	const latest = useRef(0)
	const list = api?.projectFileIndex
	const search = api?.searchProjectText
	const available = Boolean(projectId && list && search)

	useEffect(() => {
		if (!open) setQuery('')
	}, [open])

	// biome-ignore lint/correctness/useExhaustiveDependencies: a retry reads the names again.
	useEffect(() => {
		if (!open || !projectId || !list) return
		let current = true
		setIndex({ projectId })
		list(projectId).then(
			(found) => current && setIndex({ projectId, paths: found.paths, truncated: found.truncated }),
			() => current && setIndex({ projectId, failed: true }),
		)
		return () => {
			current = false
		}
	}, [open, projectId, list, attempt])

	const typed = query.trim() ? query : ''
	// biome-ignore lint/correctness/useExhaustiveDependencies: a retry searches again.
	useEffect(() => {
		if (!open || !projectId || !search || !typed) return
		const mine = ++latest.current
		const answer = (state: ProjectTextState) => {
			if (latest.current === mine) setText({ query: typed, projectId, state })
		}
		timer.current = setTimeout(() => {
			search(projectId, typed).then(
				(result) => answer({ status: 'done', result }),
				() => answer({ status: 'failed' }),
			)
		}, PROJECT_SEARCH_DELAY_MS)
		return () => {
			clearTimeout(timer.current)
			latest.current++
			setText(undefined)
			// Nothing waits for the search still running.
			search(projectId, '').catch(() => {})
		}
	}, [open, projectId, search, typed, attempt])

	const prepared = useMemo(
		() => (index?.projectId === projectId && index?.paths ? prepareIndex(index.paths) : undefined),
		[index, projectId],
	)
	const files = useMemo(
		() => (!prepared ? undefined : typed ? searchFiles(prepared, typed, PROJECT_FILE_HITS) : []),
		[prepared, typed],
	)

	if (!available) return undefined
	return {
		onQueryChange: setQuery,
		files,
		filesFailed: index?.projectId === projectId && index?.failed === true,
		filesPartial: index?.projectId === projectId && index?.truncated === true,
		text: !typed
			? { status: 'idle' }
			: text?.query === typed && text.projectId === projectId
				? text.state
				: { status: 'searching' },
		retry: () => {
			setText(undefined)
			setAttempt((value) => value + 1)
		},
		openFile,
		openLine,
	}
}
