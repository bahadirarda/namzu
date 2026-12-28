import { useState } from 'react'
import type { ProjectBranchView, ProjectPrView } from '../shared/protocol.js'
import { type BranchControl, ComposerBranchMenu } from './composer-branch-menu.js'
import { ComposerPrPanel, type PrPanelControl, usePrReview } from './composer-pr-panel.js'
import { GitBranchIcon } from './icons.js'
import { Button } from './ui/button.js'
import { Popover, PopoverPopup, PopoverTrigger } from './ui/popover.js'
import { pullRequestState } from './use-pull-request.js'

const REVIEW_WORDS: Record<ProjectPrView['review'], string> = {
	approved: 'approved',
	changes: 'changes requested',
	pending: 'waiting for review',
	merged: 'merged',
	draft: 'draft',
}

/**
 * The project's branch under the box, which opens the branch menu, and its pull request, which opens
 * what GitHub says about it. Fix only writes a request into the box: the pull request itself changes
 * only by the actions in that panel, each on the person's own press.
 */
export function ComposerPullRequest({
	found,
	running,
	fixDisabled,
	onOpen,
	onFix,
	branches,
	review,
}: {
	found: ProjectBranchView
	running: boolean
	/** The box cannot be written in just now. */
	fixDisabled: boolean
	onOpen: () => void
	/** Adds a request to the box, with other people's words as pasted material; false when full. */
	onFix: (request: string, material?: string) => boolean
	/** Switching and creating branches; without it the branch is only named. */
	branches?: BranchControl
	/** Reading checks and comments; without it the number opens the browser. */
	review?: PrPanelControl
}) {
	const { branch, pr } = found
	const label = branch ?? (found.detached ? 'Detached HEAD' : undefined)
	const state = pullRequestState(found, running)
	const said = pr
		? [REVIEW_WORDS[pr.review], state.detail].filter((part) => part !== undefined).join(', ')
		: ''
	// The panel is open for one pull request on one branch: when either changes it closes, and the
	// next opening reads again.
	const identity = JSON.stringify([pr?.url, branch])
	const [openFor, setOpenFor] = useState<string>()
	if (openFor !== undefined && openFor !== identity) setOpenFor(undefined)
	const open = openFor === identity
	const panel = usePrReview(review, pr?.number)
	const change = (next: boolean) => {
		setOpenFor(next ? identity : undefined)
		if (next) panel.load()
	}
	const chip = (
		<Button
			variant="ghost-muted"
			size="xs"
			className="composer-footer-chip composer-pr"
			data-composer-pr={pr?.number}
			data-review={pr?.review}
			title={said}
		/>
	)
	const chipWords = pr && (
		<>
			PR #{pr.number}
			{state.word && (
				<span className="composer-pr-checks" data-tone={state.tone}>
					{state.word}
				</span>
			)}
		</>
	)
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
			{pr &&
				(review ? (
					<Popover open={open} onOpenChange={change}>
						<PopoverTrigger
							render={chip}
							aria-label={`Pull request ${pr.number}, ${said}. Show checks and comments`}
						>
							{chipWords}
						</PopoverTrigger>
						<PopoverPopup
							side="top"
							align="start"
							padding="none"
							aria-label={`Pull request ${pr.number}`}
							className="composer-pr-popup"
						>
							<ComposerPrPanel
								number={pr.number}
								said={said}
								branch={branch}
								panel={panel}
								control={review}
								fallback={state.fix}
								fixDisabled={fixDisabled}
								onOpen={onOpen}
								onFix={(own, material) => {
									const added = onFix(own, material)
									if (added) setOpenFor(undefined)
									return added
								}}
							/>
						</PopoverPopup>
					</Popover>
				) : (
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
						{chipWords}
					</Button>
				))}
			{state.fix && (
				<Button
					variant="ghost-muted"
					size="xs"
					className="composer-footer-chip composer-pr-fix"
					disabled={fixDisabled}
					aria-label={
						review ? 'Fix: show what is failing' : 'Fix: write a request in the message box'
					}
					title={
						review ? 'Shows what is failing.' : 'Writes a request in the box. Nothing is sent.'
					}
					onClick={() => (review ? change(true) : onFix(state.fix as string))}
				>
					Fix
				</Button>
			)}
		</div>
	)
}
