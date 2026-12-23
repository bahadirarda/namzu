import type { ProjectBranchView, ProjectPrView } from '../shared/protocol.js'
import { type BranchControl, ComposerBranchMenu } from './composer-branch-menu.js'
import { GitBranchIcon } from './icons.js'
import { Button } from './ui/button.js'
import { pullRequestState } from './use-pull-request.js'

const REVIEW_WORDS: Record<ProjectPrView['review'], string> = {
	approved: 'approved',
	changes: 'changes requested',
	pending: 'waiting for review',
	merged: 'merged',
	draft: 'draft',
}

/**
 * The project's branch under the box, which opens the branch menu, with its pull request and what
 * GitHub says about it. Fix only writes a request into the box: nothing is sent, changed or merged
 * from here.
 */
export function ComposerPullRequest({
	found,
	running,
	fixDisabled,
	onOpen,
	onFix,
	branches,
}: {
	found: ProjectBranchView
	/** Switching and creating branches; without it the branch is only named. */
	branches?: BranchControl
	running: boolean
	/** The box cannot be written in just now. */
	fixDisabled: boolean
	onOpen: () => void
	onFix: (request: string) => void
}) {
	const { branch, pr } = found
	const label = branch ?? (found.detached ? 'Detached HEAD' : undefined)
	const state = pullRequestState(found, running)
	const said = pr
		? [REVIEW_WORDS[pr.review], state.detail].filter((part) => part !== undefined).join(', ')
		: ''
	return (
		<div className="composer-branch">
			{label &&
				(branches ? (
					<ComposerBranchMenu label={label} control={branches} running={running} />
				) : (
					<span className="composer-footer-chip composer-branch-name" title={label}>
						<GitBranchIcon aria-hidden="true" />
						<span className="sr-only">Branch </span>
						<span className="composer-branch-text">{label}</span>
					</span>
				))}
			{pr && (
				<Button
					variant="ghost-muted"
					size="xs"
					className="composer-footer-chip composer-pr"
					data-composer-pr={pr.number}
					data-review={pr.review}
					aria-label={`Pull request ${pr.number}, ${said}. Open in browser`}
					title={said}
					onClick={onOpen}
				>
					PR #{pr.number}
					{state.word && (
						<span className="composer-pr-checks" data-tone={state.tone}>
							{state.word}
						</span>
					)}
				</Button>
			)}
			{state.fix && (
				<Button
					variant="ghost-muted"
					size="xs"
					className="composer-footer-chip composer-pr-fix"
					disabled={fixDisabled}
					aria-label="Fix: write a request in the message box"
					title="Writes a request in the box. Nothing is sent."
					onClick={() => onFix(state.fix as string)}
				>
					Fix
				</Button>
			)}
		</div>
	)
}
