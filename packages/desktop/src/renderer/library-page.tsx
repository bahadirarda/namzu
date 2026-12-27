import { useCallback, useEffect, useState } from 'react'
import { formatSize } from '../shared/format-size.js'
import type { LibraryFileView, LibraryView } from '../shared/library-protocol.js'
import { outputCardKind, outputKindWord } from '../shared/output-files.js'
import type { DesktopApi, ProjectView } from '../shared/protocol.js'
import { SearchIcon } from './icons.js'
import { filesNamed, libraryDate, newestFirst } from './library-model.js'
import { plainErrorText } from './plain-error.js'
import './customize-page.css'
import './library-page.css'

type Bridge = Pick<DesktopApi, 'libraryFiles' | 'openLibraryFile'>

/**
 * The files conversations produced, across every project, newest first. A name opens the file; the
 * conversation under it opens the conversation that wrote it.
 */
export function LibraryPage({
	api,
	folders,
	onOpenConversation,
}: {
	api: Bridge
	/** The listed projects: the list is read again as their folders open. */
	folders: readonly ProjectView[]
	onOpenConversation: (sessionId: string) => void
}) {
	const [view, setView] = useState<LibraryView>()
	const [error, setError] = useState<string>()
	const [query, setQuery] = useState('')
	const opening = folders.some((item) => item.status === 'connecting')
	const readable = folders
		.filter((item) => item.status === 'ready' && item.trusted && !item.palId)
		.map((item) => item.id)
		.join()
	const read = useCallback(() => {
		// Named so that a folder that has just opened, or just been trusted, is read too.
		void readable
		api.libraryFiles?.().then(
			(next) => {
				setView(next)
				setError(undefined)
			},
			(failure: unknown) => setError(plainErrorText(failure)),
		)
	}, [api, readable])
	// Read when the page opens, and again when the window is come back to: files move meanwhile.
	useEffect(() => {
		read()
		window.addEventListener('focus', read)
		return () => window.removeEventListener('focus', read)
	}, [read])
	const open = (file: LibraryFileView) => {
		api.openLibraryFile?.(file.path).then(
			({ missing }) => {
				if (missing) read()
			},
			(failure: unknown) => setError(plainErrorText(failure)),
		)
	}
	const shown = view ? newestFirst(filesNamed(view.files, query)) : []
	return (
		<section className="made-files-page" aria-labelledby="library-page-heading">
			<div className="made-files-content">
				<h1 id="library-page-heading" className="made-files-title">
					Library
				</h1>
				<div className="customize-search made-files-search">
					<SearchIcon aria-hidden="true" />
					<input
						type="search"
						aria-label="Search files"
						placeholder="Search"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
					/>
				</div>
				{error && (
					<p className="made-files-note" role="alert">
						{error}
					</p>
				)}
				{view && view.failed.length > 0 && (
					<p className="made-files-note">{`Couldn’t read ${view.failed.join(', ')}.`}</p>
				)}
				{(!view || (opening && view.files.length === 0)) && !error && (
					<output className="made-files-note">Loading files</output>
				)}
				{view && !opening && view.files.length === 0 && <p className="made-files-note">No files</p>}
				{view && view.files.length > 0 && shown.length === 0 && (
					<p className="made-files-note">Nothing matches.</p>
				)}
				{shown.length > 0 && (
					<table className="made-files-table" data-testid="library-files">
						<thead>
							<tr>
								<th scope="col">Name</th>
								<th scope="col">Date modified</th>
								<th scope="col" className="made-files-size">
									Size
								</th>
								<th scope="col" className="made-files-kind">
									Kind
								</th>
							</tr>
						</thead>
						<tbody>
							{shown.map((file) => (
								<tr key={file.path} data-missing={file.missing || undefined}>
									<td className="made-files-name">
										<button
											type="button"
											className="made-files-open"
											title={file.path}
											disabled={file.missing}
											onClick={() => open(file)}
										>
											{file.name}
										</button>
										<span className="made-files-from">
											<button
												type="button"
												className="made-files-conversation"
												aria-label={`Open conversation “${file.title}”`}
												onClick={() => onOpenConversation(file.sessionId)}
											>
												{file.title}
											</button>
											{file.projectName && <span>{file.projectName}</span>}
										</span>
										{file.missing && <span className="made-files-missing">File not found</span>}
									</td>
									<td>{libraryDate(file)}</td>
									<td className="made-files-size">
										{file.size === undefined ? '' : formatSize(file.size)}
									</td>
									<td className="made-files-kind">{outputKindWord(outputCardKind(file.path))}</td>
								</tr>
							))}
						</tbody>
					</table>
				)}
			</div>
		</section>
	)
}
