import type { AgentCopy } from '../shared/protocol.js'
import { CopyButton } from './copy-button.js'
import { tildePath } from './path-display.js'

const CHANGE_WORDS = { added: 'Added', changed: 'Changed', deleted: 'Deleted' } as const

const filesWord = (count: number) => (count === 1 ? 'file' : 'files')

/** A branch name as one word of a shell command. */
const shellWord = (text: string) =>
	/^[A-Za-z0-9._/-]+$/u.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`

/** What stands between the person and these changes, and what they can do about it. */
export function copyAdvice(copy: AgentCopy, running: boolean): { text: string; merge?: string } {
	if (copy.folderGone && copy.branchGone)
		return {
			text: 'This copy and its branch are gone. A copy with no changes is removed when the thread ends.',
		}
	const uncommitted = copy.files.filter((file) => file.uncommitted).length
	const commits = copy.commits ?? 0
	if (running) return { text: 'The thread is still working. Bring this in once it has finished.' }
	if (copy.merged && uncommitted === 0)
		return { text: 'These commits are already in the project folder’s branch.' }
	if (uncommitted > 0)
		return {
			text: `${uncommitted} ${filesWord(uncommitted)} not committed, so a merge would leave ${uncommitted === 1 ? 'it' : 'them'} out. Ask the project conversation to commit in that folder and merge the branch.`,
		}
	if (commits === 0 && copy.files.length === 0)
		return { text: copy.unread ? 'Nothing to show.' : 'Nothing was changed here.' }
	return {
		text: 'Nothing was merged for you. Ask the project conversation to merge the branch, or run this in the project folder:',
		merge: `git merge ${shellWord(copy.branch)}`,
	}
}

/**
 * Where a thread that worked in a Git worktree of its own left its work: the branch, the folder, the
 * files and how to bring them in. It only reads.
 */
export function ThreadCopies({
	copies,
	running,
}: {
	copies: readonly AgentCopy[]
	running: boolean
}) {
	if (copies.length === 0) return null
	const newest = copies.length - 1
	return (
		<section className="thread-copies" aria-label="The thread’s own copy of the folder">
			{copies.map((copy, index) => {
				const total = copy.files.length + (copy.more ?? 0)
				// Only the newest copy is the one a running thread writes to.
				const advice = copyAdvice(copy, running && index === newest)
				return (
					<details key={copy.path} className="thread-copy" data-thread-copy>
						<summary>
							<span className="thread-copy-title">
								{index === newest ? 'Own copy' : 'Earlier copy'}
							</span>
							<code title={copy.branch}>{copy.branch}</code>
							<span className="thread-copy-count">
								{total === 0 ? 'no changes' : `${total} changed ${filesWord(total)}`}
							</span>
						</summary>
						{!copy.folderGone && (
							<p className="thread-copy-path" title={copy.path}>
								{tildePath(copy.path)}
							</p>
						)}
						{copy.files.length > 0 && (
							<ul className="thread-copy-files">
								{copy.files.map((file) => (
									<li key={file.path}>
										<span className="thread-copy-change">{CHANGE_WORDS[file.change]}</span>
										<code>{file.path}</code>
										{file.uncommitted && <span className="thread-copy-change">not committed</span>}
									</li>
								))}
							</ul>
						)}
						{copy.more ? <p>And {copy.more} more.</p> : null}
						{copy.unread && <p>Git could not be read in full, so this list may be incomplete.</p>}
						<p>{advice.text}</p>
						{advice.merge && (
							<p className="thread-copy-command">
								<code>{advice.merge}</code>
								<CopyButton text={advice.merge} label="Copy merge command" />
							</p>
						)}
					</details>
				)
			})}
		</section>
	)
}
