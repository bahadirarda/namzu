import { useId, useRef, useState } from 'react'
import { plainErrorText } from '../shared/plain-error.js'
import type { PrReviewView } from '../shared/pr-review-protocol.js'
import {
	CONFLICTS_ID,
	type PrReview,
	checkId,
	chosenAtFirst,
	prFixRequest,
	threadId,
	threadPlace,
} from './pr-review-request.js'
import { Button } from './ui/button.js'

export interface PrPanelControl {
	read: () => Promise<PrReviewView>
	openLink: (url: string) => void
	/** The pull request read is not the one the chip names: the chip is looked up again. */
	stale?: () => void
}

export type PrRead =
	| { state: 'loading' }
	| { state: 'ready'; review: PrReview; chosen: Set<string> }
	/** `moved`: the chip's pull request is no longer the branch's, so nothing of it is offered. */
	| { state: 'failed'; reason: string; moved?: true }

/** The panel's reading of the pull request, asked again each time it is opened. */
export function usePrReview(control: PrPanelControl | undefined, number: number | undefined) {
	const [read, setRead] = useState<PrRead>({ state: 'loading' })
	// An answer for a panel that was closed and opened again is dropped.
	const asked = useRef(0)
	const load = () => {
		if (!control) return
		const id = ++asked.current
		setRead({ state: 'loading' })
		control.read().then(
			(review) => {
				if (id !== asked.current) return
				// The branch moved since the chip was drawn: another pull request's words are not this one's.
				if (review.ok && review.number !== number) {
					control.stale?.()
					setRead({
						state: 'failed',
						moved: true,
						reason: `The branch changed and its pull request is now #${review.number}. Close this and open it again.`,
					})
					return
				}
				setRead(
					review.ok
						? { state: 'ready', review, chosen: chosenAtFirst(review) }
						: { state: 'failed', reason: review.reason },
				)
			},
			(error) => {
				if (id === asked.current)
					setRead({ state: 'failed', reason: plainErrorText(error, 'read the pull request') })
			},
		)
	}
	const choose = (item: string, on: boolean) =>
		setRead((current) => {
			if (current.state !== 'ready') return current
			const chosen = new Set(current.chosen)
			if (on) chosen.add(item)
			else chosen.delete(item)
			return { ...current, chosen }
		})
	return { read, load, choose }
}

function Item({
	on,
	onChange,
	label,
	detail,
	body,
	link,
	linkLabel,
	onLink,
}: {
	on: boolean
	onChange: (on: boolean) => void
	label: string
	detail?: string
	body?: string
	link?: string
	linkLabel: string
	onLink: (url: string) => void
}) {
	const id = useId()
	return (
		<li className="composer-pr-item">
			<input
				id={id}
				type="checkbox"
				checked={on}
				onChange={(event) => onChange(event.target.checked)}
			/>
			<label htmlFor={id}>
				<span className="composer-pr-item-label">{label}</span>
				{detail && <span className="composer-pr-item-detail">{detail}</span>}
				{body && <span className="composer-pr-item-body">{body}</span>}
			</label>
			{link && (
				<Button variant="link" size="xs" aria-label={linkLabel} onClick={() => onLink(link)}>
					View
				</Button>
			)}
		</li>
	)
}

/**
 * What the pull request still needs: its failing checks by name and the review comments not yet
 * resolved. Fix writes the chosen ones into the message box; nothing is sent from here.
 */
export function ComposerPrPanel({
	number,
	said,
	branch,
	panel,
	control,
	fallback,
	fixDisabled,
	onOpen,
	onFix,
}: {
	number: number
	/** The review and check state the chip says. */
	said: string
	branch?: string
	panel: ReturnType<typeof usePrReview>
	control: PrPanelControl
	/** A plain request for when the details cannot be read; absent when nothing is known wrong. */
	fallback?: string
	fixDisabled: boolean
	onOpen: () => void
	/** False when the message box could not take it. */
	onFix: (own: string, material?: string) => boolean
}) {
	const { read, load, choose } = panel
	const [full, setFull] = useState(false)
	const fix = (own: string, material?: string) => setFull(!onFix(own, material))
	const review = read.state === 'ready' ? read.review : undefined
	const chosen = read.state === 'ready' ? read.chosen : undefined
	const request = review && chosen ? prFixRequest(review, chosen, branch) : null
	const nothing = review && !review.failing.length && !review.threads.length && !review.conflicting
	return (
		<>
			<div className="composer-pr-head">
				<div>
					<p className="composer-branch-title">Pull request #{number}</p>
					{said && <p className="composer-pr-said">{said}</p>}
				</div>
				<Button variant="outline" size="xs" onClick={onOpen}>
					Open in browser
				</Button>
			</div>
			<div className="composer-pr-body">
				{read.state === 'loading' && <output>Reading the pull request…</output>}
				{read.state === 'failed' && (
					<div className="composer-branch-refusal" role="alert">
						<p>{read.reason}</p>
						<div>
							<Button variant="outline" size="xs" onClick={load}>
								Try again
							</Button>
						</div>
					</div>
				)}
				{review?.outdated && (
					<p>These checks ran on another commit than the one checked out here.</p>
				)}
				{review && review.running > 0 && (
					<p>
						{review.running} {review.running === 1 ? 'check is' : 'checks are'} still running.
					</p>
				)}
				{review?.commentsUnread && (
					<p>
						{review.threads.some((thread) => thread.path)
							? 'Not all comments on lines could be read.'
							: 'The comments on lines could not be read.'}{' '}
						{review.commentsUnread}
					</p>
				)}
				{nothing && !review.commentsUnread && !review.truncated && (
					<p>No failing checks and no unresolved review comments.</p>
				)}
				{review?.conflicting && chosen && (
					<ul aria-label="Conflicts" className="composer-pr-list">
						<Item
							on={chosen.has(CONFLICTS_ID)}
							onChange={(on) => choose(CONFLICTS_ID, on)}
							label="Merge conflicts with the base branch"
							linkLabel="View the pull request"
							onLink={control.openLink}
						/>
					</ul>
				)}
				{review && chosen && review.failing.length > 0 && (
					<>
						<h3>Failing checks</h3>
						<ul aria-label="Failing checks" className="composer-pr-list">
							{review.failing.map((check, index) => (
								<Item
									// biome-ignore lint/suspicious/noArrayIndexKey: two workflows may name a check alike.
									key={index}
									on={chosen.has(checkId(index))}
									onChange={(on) => choose(checkId(index), on)}
									label={check.name}
									detail={check.workflow}
									link={check.url}
									linkLabel={`View the check ${check.name}`}
									onLink={control.openLink}
								/>
							))}
						</ul>
					</>
				)}
				{review && chosen && review.threads.length > 0 && (
					<>
						<h3>Review comments</h3>
						<ul aria-label="Review comments" className="composer-pr-list">
							{review.threads.map((thread, index) => (
								<Item
									// biome-ignore lint/suspicious/noArrayIndexKey: the list is read whole each time.
									key={index}
									on={chosen.has(threadId(index))}
									onChange={(on) => choose(threadId(index), on)}
									label={threadPlace(thread)}
									detail={[
										[...new Set(thread.comments.map((comment) => comment.author))].join(', '),
										thread.outdated ? 'outdated' : '',
									]
										.filter(Boolean)
										.join(' · ')}
									body={thread.comments.map((comment) => comment.body.trim()).join('\n')}
									link={thread.url}
									linkLabel={`View the comment at ${threadPlace(thread)}`}
									onLink={control.openLink}
								/>
							))}
						</ul>
					</>
				)}
				{review?.truncated && <p>There is more on the pull request than is listed here.</p>}
				{full && <p role="alert">The message box is too full to add this.</p>}
			</div>
			<div className="composer-pr-foot">
				<span>Fix writes in the message box. Nothing is sent.</span>
				{read.state === 'failed' && !read.moved && fallback ? (
					<Button size="sm" disabled={fixDisabled} onClick={() => fix(fallback)}>
						Fix
					</Button>
				) : (
					<Button
						size="sm"
						disabled={fixDisabled || !request}
						onClick={() => request && fix(request.own, request.material)}
					>
						Fix
					</Button>
				)}
			</div>
		</>
	)
}
