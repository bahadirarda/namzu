import { useEffect, useId, useRef, useState } from 'react'
import { plainErrorText } from '../shared/plain-error.js'
import type {
	PrActionRequest,
	PrReviewView,
	PrStandingView,
	PrVerdict,
} from '../shared/pr-review-protocol.js'
import type { PrWatchView } from '../shared/pr-watch-protocol.js'
import type { PrPanelControl } from './composer-pr-panel.js'
import { keptDrafts } from './kept-drafts.js'
import { Button } from './ui/button.js'
import { Switch } from './ui/switch.js'
import { Textarea } from './ui/textarea.js'

/** One action on the pull request at a time, and why the last one did not happen. */
export function usePrAct(
	act: ((request: PrActionRequest) => Promise<{ ok: true } | { ok: false; reason: string }>) | null,
	done: () => void,
) {
	const [pending, setPending] = useState<PrActionRequest['action']>()
	const [refused, setRefused] = useState<string>()
	// A second press before the first one is drawn does nothing.
	const busy = useRef(false)
	const run = async (request: PrActionRequest): Promise<boolean> => {
		if (!act || busy.current) return false
		busy.current = true
		setPending(request.action)
		setRefused(undefined)
		try {
			const result = await act(request)
			if (!result.ok) {
				setRefused(result.reason)
				return false
			}
			done()
			return true
		} catch (error) {
			setRefused(plainErrorText(error, 'change the pull request'))
			return false
		} finally {
			busy.current = false
			setPending(undefined)
		}
	}
	return { pending, refused, setRefused, run }
}

export type PrAct = ReturnType<typeof usePrAct>

/** What stands in the way of a merge now, in one sentence. */
export function mergeBlocker(standing: PrStandingView): string | undefined {
	if (standing.conflicting) return 'Fix the merge conflicts first.'
	if (standing.behind)
		return `The branch is behind ${standing.base}. Bring it up to date, then merge.`
	if (standing.blocked)
		return 'A rule on GitHub holds this merge back. Check what the pull request still needs.'
	return undefined
}

type MergeStep = { at: 'idle' } | { at: 'checking' } | { at: 'confirm'; head: string; base: string }

/**
 * The one step the pull request is waiting for: ready for a draft, else merge (asked twice, after
 * GitHub is read again), the queue where the repository merges through one.
 */
export function PrActions({
	number,
	standing,
	act,
	read,
	reload,
	reviewing,
	onReview,
}: {
	number: number
	standing: PrStandingView
	act: PrAct
	read: () => Promise<PrReviewView>
	reload: () => void
	reviewing: boolean
	/** Opens the review form. */
	onReview: () => void
}) {
	const [step, setStep] = useState<MergeStep>({ at: 'idle' })
	if (standing.state !== 'open') return null
	const queued = standing.queue === 'queued'
	const enqueue = standing.queue === 'available'
	const offersMerge = !standing.draft && !queued && standing.canMerge
	const busy = act.pending !== undefined
	const stop = (reason: string) => {
		setStep({ at: 'idle' })
		act.setRefused(reason)
	}
	const check = () => {
		setStep({ at: 'checking' })
		act.setRefused(undefined)
		read().then(
			(review) => {
				const now = review.ok ? review.standing : undefined
				if (!now) return stop('The pull request could not be read, so nothing was merged.')
				if (now.head !== standing.head || now.base !== standing.base || now.state !== 'open') {
					reload()
					return stop('The pull request has new changes. Look at them, then merge.')
				}
				const blocker = enqueue ? undefined : mergeBlocker(now)
				if (blocker) return stop(blocker)
				setStep({ at: 'confirm', head: now.head, base: now.base })
			},
			() => stop('The pull request could not be read, so nothing was merged.'),
		)
	}
	const merge = (head: string, base: string) => {
		setStep({ at: 'idle' })
		void act.run({ number, action: enqueue ? 'enqueue' : 'merge', head, base })
	}
	// A conflict is known before the press; the other rules are read when it is made.
	const held = standing.conflicting ? mergeBlocker(standing) : undefined
	return (
		<div className="composer-pr-actions">
			<div className="composer-pr-actions-row">
				{standing.draft ? (
					<Button
						size="sm"
						disabled={busy}
						onClick={() => void act.run({ number, action: 'ready' })}
					>
						{act.pending === 'ready' ? 'Marking ready…' : 'Mark ready'}
					</Button>
				) : queued ? (
					<Button
						variant="outline"
						size="sm"
						disabled={busy}
						onClick={() => void act.run({ number, action: 'dequeue' })}
					>
						Remove from queue
					</Button>
				) : step.at === 'confirm' ? (
					<>
						<Button variant="ghost" size="sm" onClick={() => setStep({ at: 'idle' })}>
							Cancel
						</Button>
						<Button size="sm" autoFocus onClick={() => merge(step.head, step.base)}>
							{enqueue ? 'Confirm' : 'Confirm merge'}
						</Button>
						<span className="composer-pr-into">into {step.base}</span>
					</>
				) : (
					offersMerge && (
						<Button
							size="sm"
							disabled={busy || step.at === 'checking' || Boolean(held)}
							onClick={check}
						>
							{act.pending === 'merge' || act.pending === 'enqueue'
								? 'Merging…'
								: step.at === 'checking'
									? 'Checking…'
									: enqueue
										? 'Merge when ready'
										: 'Merge'}
						</Button>
					)
				)}
				{!reviewing && (
					<Button variant="outline" size="sm" disabled={busy} onClick={onReview}>
						Review changes
					</Button>
				)}
				{!standing.draft && (
					<Button
						variant="ghost"
						size="sm"
						disabled={busy}
						onClick={() => void act.run({ number, action: 'draft' })}
					>
						Convert to draft
					</Button>
				)}
			</div>
			{offersMerge && held && <p>{held}</p>}
			{act.refused && <p role="alert">{act.refused}</p>}
		</div>
	)
}

const VERDICTS: readonly { verdict: PrVerdict; label: string }[] = [
	{ verdict: 'comment', label: 'Comment' },
	{ verdict: 'approve', label: 'Approve' },
	{ verdict: 'request_changes', label: 'Request changes' },
]

export interface ReviewDraft {
	verdict: PrVerdict
	body: string
	/** On its way to GitHub, also when the panel was closed and opened again meanwhile. */
	sending?: true
}

/** The reviews being written, by the pull request's address. */
export const reviewDrafts = keptDrafts<ReviewDraft>('A review of a pull request', (draft) =>
	Boolean(draft.body.trim()),
)

/** A review of the person's own on the pull request. It is sent when they press Submit review. */
export function PrReviewForm({
	number,
	standing,
	act,
	draft,
	onChange,
}: {
	number: number
	standing: PrStandingView
	act: PrAct
	draft: ReviewDraft
	/** `undefined` once it is sent or cancelled. */
	onChange: (draft: ReviewDraft | undefined) => void
}) {
	const { verdict, body } = draft
	const name = useId()
	const busy = act.pending !== undefined || Boolean(draft.sending)
	const ready = verdict === 'approve' || Boolean(body.trim())
	const submit = () => {
		if (!ready || busy) return
		onChange({ verdict, body, sending: true })
		void act.run({ number, action: 'review', head: standing.head, verdict, body }).then((sent) => {
			onChange(sent ? undefined : { verdict, body })
		})
	}
	return (
		<form
			className="composer-pr-review"
			aria-label="Review changes"
			onSubmit={(event) => {
				event.preventDefault()
				submit()
			}}
		>
			<fieldset disabled={busy}>
				<legend className="sr-only">Review type</legend>
				{VERDICTS.map((item) => (
					<label key={item.verdict}>
						<input
							type="radio"
							name={name}
							checked={verdict === item.verdict}
							disabled={standing.mine && item.verdict !== 'comment'}
							onChange={() => onChange({ verdict: item.verdict, body })}
						/>
						{item.label}
					</label>
				))}
			</fieldset>
			{standing.mine && <p>On your own pull request you can only comment.</p>}
			<Textarea
				aria-label="Review comment"
				placeholder={verdict === 'approve' ? 'A comment (optional)' : 'A comment'}
				rows={3}
				value={body}
				readOnly={busy}
				onChange={(event) => onChange({ verdict, body: event.target.value })}
				onKeyDown={(event) => {
					if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
						event.preventDefault()
						submit()
					}
				}}
			/>
			<div className="composer-pr-actions-row">
				<Button
					variant="ghost"
					size="sm"
					type="button"
					disabled={busy}
					onClick={() => onChange(undefined)}
				>
					Cancel
				</Button>
				<Button size="sm" type="submit" disabled={busy || !ready}>
					{draft.sending || act.pending === 'review' ? 'Submitting…' : 'Submit review'}
				</Button>
			</div>
		</form>
	)
}

/** One thing that stays on until the person turns it off. */
export function PrSwitch({
	label,
	note,
	checked,
	disabled,
	onChange,
}: {
	label: string
	/** What it does, or why it cannot be turned on. */
	note?: string
	checked: boolean
	disabled?: boolean
	onChange: (on: boolean) => void
}) {
	const id = useId()
	return (
		<div className="composer-pr-switch">
			<span>
				<span id={id}>{label}</span>
				{note && <span id={`${id}-note`}>{note}</span>}
			</span>
			<Switch
				labelledBy={id}
				describedBy={note ? `${id}-note` : undefined}
				checked={checked}
				disabled={disabled}
				onChange={onChange}
			/>
		</div>
	)
}

/** Watching, off until the person turns it on: it goes on after the panel is closed. */
export function PrWatchSwitches({
	number,
	url,
	watch,
}: { number: number; url?: string; watch: NonNullable<PrPanelControl['watch']> }) {
	const [view, setView] = useState<PrWatchView>()
	const [refused, setRefused] = useState<string>()
	const reader = useRef(watch)
	reader.current = watch
	useEffect(() => {
		let dropped = false
		reader.current.read(number).then(
			(found) => {
				if (!dropped) setView(found)
			},
			() => {},
		)
		return () => {
			dropped = true
		}
	}, [number])
	if (!view) return null
	const set = (change: { autoFix?: boolean; autoArchive?: boolean }) => {
		setRefused(undefined)
		watch
			.set({ number, ...(url ? { url } : {}), ...change })
			.then(setView, (error) => setRefused(plainErrorText(error, 'watch the pull request')))
	}
	return (
		<>
			<PrSwitch
				label="Auto-fix"
				note={
					view.paused
						? 'Paused because you pressed Stop. It goes on after your next message here.'
						: 'Sends this conversation new failed checks, conflicts and review comments, to fix and push.'
				}
				checked={view.autoFix}
				onChange={(autoFix) => set({ autoFix })}
			/>
			<PrSwitch
				label="Auto-archive on merge or close"
				checked={view.autoArchive}
				onChange={(autoArchive) => set({ autoArchive })}
			/>
			{refused && <p role="alert">{refused}</p>}
		</>
	)
}
