import { type PullRequestMark, pullRequestMarkLabel } from '../shared/pull-request-marks.js'
import {
	CircleAlertIcon,
	CircleCheckIcon,
	CircleXIcon,
	type IconComponent,
	PullRequestClosedIcon,
	PullRequestConflictIcon,
	PullRequestDraftIcon,
	PullRequestIcon,
	PullRequestMergedIcon,
} from './icons.js'

const ICONS: Record<PullRequestMark['state'], IconComponent> = {
	open: PullRequestIcon,
	draft: PullRequestDraftIcon,
	approved: CircleCheckIcon,
	'changes-requested': CircleXIcon,
	conflicts: PullRequestConflictIcon,
	merged: PullRequestMergedIcon,
	closed: PullRequestClosedIcon,
}

/** A conversation row's glyph for its pull request; the words are on hover and for a screen reader. */
export function PullRequestRowMark({ mark }: { mark: PullRequestMark }) {
	const Icon = mark.checksFailed ? CircleAlertIcon : ICONS[mark.state]
	const label = pullRequestMarkLabel(mark)
	return (
		<span
			className="conversation-row-mark conversation-row-pull-request"
			data-pull-request={mark.checksFailed ? 'checks-failed' : mark.state}
			title={label}
		>
			<Icon className="size-3.5" role="img" aria-label={label} aria-hidden={false} />
		</span>
	)
}
