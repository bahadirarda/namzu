import { useEffect, useState } from 'react'
import { type ProjectBlameView, blameOfLine, isUncommitted } from '../../shared/blame-protocol.js'
import type { DesktopApi } from '../../shared/protocol.js'
import { Button } from '../ui/button.js'
import { useStateKey, viewState } from '../view-state.js'
import './blame.css'

const BLAME_KEY = 'namzu.git-blame'

/** Whether files are shown with who changed each line; off until the person turns it on. */
export function useGitBlame(): boolean {
	return useStateKey(BLAME_KEY)[0] === 'true'
}

export function toggleGitBlame(): void {
	if (viewState.getItem(BLAME_KEY) === 'true') viewState.removeItem(BLAME_KEY)
	else viewState.setItem(BLAME_KEY, 'true')
}

export type BlameLoad =
	| { status: 'loading' }
	| { status: 'failed' }
	| { status: 'done'; blame: ProjectBlameView }

/** The history of one file's lines, read again when the file's text changes. */
export function useProjectBlame(
	api: DesktopApi | undefined,
	projectId: string,
	path: string,
	enabled: boolean,
	revision: string | undefined,
	/** Moves when the file is read again, as after a commit, which leaves its text as it was. */
	again = 0,
): { load: BlameLoad; retry: () => void } | undefined {
	const [state, setState] = useState<{ key: string; load: BlameLoad }>()
	const [attempt, setAttempt] = useState(0)
	const read = api?.projectBlame
	const key = `${projectId}\0${path}\0${revision ?? ''}\0${attempt}`
	// biome-ignore lint/correctness/useExhaustiveDependencies: `again` asks once more for the same text.
	useEffect(() => {
		if (!enabled || !read) return
		let current = true
		const answer = (load: BlameLoad) => current && setState({ key, load })
		read(projectId, path).then(
			(blame) => answer(blame ? { status: 'done', blame } : { status: 'failed' }),
			() => answer({ status: 'failed' }),
		)
		return () => {
			current = false
		}
	}, [enabled, read, projectId, path, key, again])
	if (!enabled || !read) return undefined
	return {
		load: state?.key === key ? state.load : { status: 'loading' },
		retry: () => setAttempt((value) => value + 1),
	}
}

/** Writes each line's author beside its number, a commit's later lines fainter. */
export function markBlame(node: HTMLElement, load: BlameLoad | undefined): void {
	const file = (node.shadowRoot ?? node).querySelector('[data-file]')
	if (!file) return
	const blame = load?.status === 'done' && load.blame.type === 'success' ? load.blame : undefined
	file.toggleAttribute('data-blame', Boolean(blame))
	let previous: string | undefined
	for (const cell of file.querySelectorAll<HTMLElement>('[data-column-number]')) {
		const commit = blame ? blameOfLine(blame, Number(cell.dataset.columnNumber)) : undefined
		const author = commit?.author ?? ''
		if (cell.dataset.blameAuthor !== author) cell.dataset.blameAuthor = author
		cell.toggleAttribute('data-blame-continued', Boolean(commit) && commit?.commitSha === previous)
		previous = commit?.commitSha
	}
}

/** Inside the code view's own styles: a fixed column for the author before the line number. */
export const BLAME_GUTTER_CSS = `
[data-file][data-blame] [data-column-number]::before {
	content: attr(data-blame-author);
	display: inline-block;
	width: 14ch;
	margin-inline-end: 1ch;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	vertical-align: bottom;
	text-align: start;
	opacity: 0.85;
	user-select: none;
}
[data-file][data-blame] [data-blame-continued]:not(:hover)::before {
	opacity: 0.4;
}
`

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

function Link({ href, children }: { href: string; children: string }) {
	return (
		<button
			type="button"
			className="file-blame-link"
			title={href}
			onClick={() => {
				void window.namzu?.openExternal?.(href).catch(() => {})
			}}
		>
			{children}
		</button>
	)
}

/** What the commit of one line says, or why there is nothing to say. */
export function BlameBar({
	load,
	line,
	dirty,
	onRetry,
}: {
	load?: BlameLoad
	line: number
	/** The text on screen is not the saved text, so its lines cannot be matched. */
	dirty?: boolean
	onRetry?: () => void
}) {
	const retry = onRetry && (
		<Button type="button" size="xs" variant="ghost" onClick={onRetry}>
			Retry
		</Button>
	)
	let body: React.ReactNode
	if (dirty) body = 'Save your changes to refresh Git blame.'
	else if (!load || load.status === 'loading') body = 'Loading Git blame…'
	else if (load.status === 'failed')
		body = (
			<>
				Couldn’t load Git blame.
				{retry}
			</>
		)
	else if (load.blame.type === 'error')
		body =
			load.blame.error === 'not-found' ? (
				'This file has no Git history.'
			) : load.blame.error === 'too-large' ? (
				'This file is too large for Git blame.'
			) : (
				<>
					Git blame timed out.
					{retry}
				</>
			)
	else {
		const commit = blameOfLine(load.blame, line)
		const web = load.blame.repositoryWebUrl
		const short = commit?.commitSha.slice(0, 8) ?? ''
		const summary = commit?.summary ?? ''
		const pull =
			/\(#(\d+)\)\s*$/.exec(summary)?.[1] ?? /^Merge pull request #(\d+)\b/.exec(summary)?.[1]
		body = (
			<>
				<span className="file-blame-line">Line {line}</span>
				{isUncommitted(commit) || !commit ? (
					'Uncommitted line'
				) : (
					<span className="file-blame-commit">
						<span className="file-blame-summary" title={summary || undefined}>
							{summary || short}
						</span>
						<span className="file-blame-facts">
							<span>{commit.author}</span>
							{commit.authorTime > 0 && <span>{day.format(commit.authorTime * 1000)}</span>}
							{web ? (
								<>
									<Link href={`${web}/commit/${commit.commitSha}`}>{short}</Link>
									{pull && <Link href={`${web}/pull/${pull}`}>{`#${pull}`}</Link>}
								</>
							) : (
								<code>{short}</code>
							)}
						</span>
					</span>
				)}
			</>
		)
	}
	return (
		<output className="file-blame-bar" data-file-blame>
			{body}
		</output>
	)
}
