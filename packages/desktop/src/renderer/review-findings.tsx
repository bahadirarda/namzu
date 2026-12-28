/**
 * The findings of the conversation's newest review: a card where the report was made, a note at each
 * finding's line in Changes, and a bar that steps through them. Fix and Re-run send a message of the
 * person's, on their press; Dismiss is kept on this computer.
 */
import { type ReactNode, createContext, useContext, useEffect, useMemo, useState } from 'react'
import { plainErrorText } from '../shared/plain-error.js'
import type { ThreadState } from '../shared/projection.js'
import type { ChatMessage } from '../shared/protocol.js'
import type { ReviewComparisonView, ReviewTargetView } from '../shared/review-protocol.js'
import { type DiffNoteGroup, DiffNotesProvider } from './diff-notes.js'
import { XIcon } from './icons.js'
import {
	type Finding,
	type FindingStatus,
	STATUS_WORDS,
	findingKey,
	findingPlace,
	findingStatus,
	findingsOfTool,
	fixRequest,
	newestReport,
	stillOpen,
} from './review-findings-model.js'
import { type ReviewRecord, messageKey } from './review-records.js'
import { Button } from './ui/button.js'
import { useStateKey } from './view-state.js'
import './review-findings.css'

export interface ReviewFindings {
	/** The call that listed the findings now shown. */
	reportId: string | undefined
	findings: readonly Finding[]
	comparison: ReviewComparisonView
	status: (finding: Finding) => FindingStatus
	/** Sends the request to fix these, as the person's message. */
	fix?: (findings: readonly Finding[]) => void
	rerun?: () => void
	dismiss: (finding: Finding) => void
	/** Shows the finding's line in Changes. */
	open: (finding: Finding) => void
	barClosed: boolean
	closeBar: () => void
}

const ReviewFindingsContext = createContext<ReviewFindings | undefined>(undefined)

const DISMISSED_KEPT = 200
const storageKey = (sessionId: string) => `namzu.findings.dismissed.${sessionId}`

function readDismissed(saved: string | null): string[] {
	try {
		const kept: unknown = JSON.parse(saved ?? '[]')
		return Array.isArray(kept) ? kept.filter((item) => typeof item === 'string') : []
	} catch {
		return []
	}
}

/** What the window does for the findings; absent where it cannot. */
export interface FindingsAsk {
	send?: (words: string, pasted: { start: number; end: number }[]) => Promise<unknown>
	review?: (target: ReviewTargetView) => Promise<string | undefined>
	open?: (comparison: ReviewComparisonView, path: string, line?: number) => void
	failed?: (message: string) => void
}

export function useReviewFindings({
	sessionId,
	thread,
	reviews,
	ask,
}: {
	sessionId: string | undefined
	/** The conversation's calls and messages, the earlier pages with them. */
	thread: Pick<ThreadState, 'tools' | 'timeline' | 'messages' | 'running'>
	/** The reviews asked from the app, which say what each one compared. */
	reviews: readonly ReviewRecord[]
	/** Read when a button is pressed: the window writes it after this hook. */
	ask: { readonly current: FindingsAsk }
}): ReviewFindings {
	const report = useMemo(() => {
		let asked = ''
		const calls: { id: string; asked: string; findings: Finding[] }[] = []
		for (const entry of thread.timeline) {
			if (entry.kind === 'message') {
				const message: ChatMessage | undefined = thread.messages[entry.index]
				if (message?.role === 'user') asked = message.text
				continue
			}
			if (entry.kind !== 'tool') continue
			const findings = findingsOfTool(thread.tools[entry.id])
			if (findings) calls.push({ id: entry.id, asked, findings })
		}
		return newestReport(calls)
	}, [thread.tools, thread.timeline, thread.messages])
	const comparison: ReviewComparisonView = (report &&
		reviews.find((item) => item.message === messageKey(report.asked))?.comparison) || {
		kind: 'uncommitted',
	}
	const [dismissed, setDismissed] = useStateKey(storageKey(sessionId ?? ''))
	const [fixing, setFixing] = useState<ReadonlySet<string>>(new Set())
	const [closed, setClosed] = useState<string>()
	// By the call's own id: it is the same after the conversation is opened again.
	const call = report ? (thread.tools[report.id]?.toolCallId ?? report.id) : undefined
	const markOf = (finding: Finding) => `${call}\u0000${findingKey(finding)}`
	const gone = new Set(sessionId ? readDismissed(dismissed) : [])
	// What was asked to be fixed stays "Fixing…" only while a reply runs.
	useEffect(() => {
		if (!thread.running) setFixing((all) => (all.size ? new Set() : all))
	}, [thread.running])
	const status = (finding: Finding) =>
		findingStatus(finding, {
			dismissed: gone.has(markOf(finding)),
			fixing: fixing.has(markOf(finding)),
		})
	const comparisonTarget: ReviewTargetView =
		comparison.kind === 'branch'
			? { kind: 'branch', branch: comparison.ref }
			: comparison.kind === 'commit'
				? { kind: 'commit', sha: comparison.sha }
				: { kind: 'uncommitted' }
	return {
		reportId: report?.id,
		findings: report?.findings ?? [],
		comparison,
		status,
		fix: (findings: readonly Finding[]) => {
			const send = ask.current.send
			if (!send) return
			const marks = findings.map(markOf)
			setFixing((all) => new Set([...all, ...marks]))
			const { text, pasted } = fixRequest(findings)
			send(text, pasted).catch((error) => {
				setFixing((all) => new Set([...all].filter((key) => !marks.includes(key))))
				ask.current.failed?.(plainErrorText(error, 'ask for the fix'))
			})
		},
		rerun: () => {
			ask.current.review?.(comparisonTarget).then(
				(refused) => {
					if (refused) ask.current.failed?.(refused)
				},
				(error) => ask.current.failed?.(plainErrorText(error, 'review again')),
			)
		},
		dismiss: (finding) => {
			if (!sessionId) return
			setDismissed(JSON.stringify([...gone, markOf(finding)].slice(-DISMISSED_KEPT)))
		},
		open: (finding) => ask.current.open?.(comparison, finding.file, finding.line),
		barClosed: closed !== undefined && closed === report?.id,
		closeBar: () => setClosed(report?.id),
	}
}

export function ReviewFindingsProvider({
	value,
	children,
}: { value: ReviewFindings; children: ReactNode }) {
	return <ReviewFindingsContext.Provider value={value}>{children}</ReviewFindingsContext.Provider>
}

function Outcome({ status }: { status: FindingStatus }) {
	const word = STATUS_WORDS[status]
	return word ? <span className="diff-note-status">{word}</span> : null
}

function FindingNote({ finding, review }: { finding: Finding; review: ReviewFindings }) {
	const status = review.status(finding)
	return (
		<div className="diff-note" data-diff-note={findingKey(finding)}>
			<div className="diff-note-head">
				<span>Namzu</span>
				<strong>{finding.title}</strong>
				{finding.line !== undefined && <span>Line {finding.line}</span>}
				<Outcome status={status} />
			</div>
			<p className="diff-note-text">{finding.summary}</p>
			{finding.failure && <p className="diff-note-text">Fails when: {finding.failure}</p>}
			{stillOpen(status) && (
				<div className="diff-note-actions">
					<Button variant="ghost" size="xs" onClick={() => review.dismiss(finding)}>
						Dismiss
					</Button>
					{review.fix && (
						<Button variant="outline" size="xs" onClick={() => review.fix?.([finding])}>
							Fix this one
						</Button>
					)}
				</div>
			)}
		</div>
	)
}

/** What applies to all the findings still open: fix them, or review again once none is. */
function ForAll({ review }: { review: ReviewFindings }) {
	const statuses = review.findings.map(review.status)
	if (statuses.includes('fixing')) return null
	const open = review.findings.filter((finding) => stillOpen(review.status(finding)))
	if (open.length)
		return review.fix ? (
			<button type="button" className="changes-gate-button" onClick={() => review.fix?.(open)}>
				Apply fixes
			</button>
		) : null
	return review.rerun ? (
		<button type="button" className="changes-gate-button" onClick={review.rerun}>
			Re-run review
		</button>
	) : null
}

/** The findings at their lines in the diffs below, with the bar that steps through them. */
export function ReviewFindingsNotes({ children }: { children: ReactNode }) {
	const review = useContext(ReviewFindingsContext)
	const listed = review?.findings.filter(
		(finding) => finding.line !== undefined && review.status(finding) !== 'dismissed',
	)
	const group: DiffNoteGroup | undefined =
		review && listed?.length && !review.barClosed
			? {
					id: 'findings',
					notes: listed.map((finding) => ({
						key: findingKey(finding),
						path: finding.file,
						side: 'new' as const,
						line: finding.line as number,
						// A commit's findings are about that commit; the others are about the files now.
						shows: (comparison: string) =>
							review.comparison.kind === 'commit'
								? comparison === `commit ${review.comparison.sha}`
								: !comparison.startsWith('commit '),
						render: () => <FindingNote finding={finding} review={review} />,
					})),
					says: (count, at) => {
						const statuses = review.findings.map(review.status)
						if (statuses.includes('fixing')) return 'Applying fixes…'
						const fixed = statuses.filter((status) => status === 'fixed').length
						if (!statuses.some(stillOpen)) return fixed ? 'Fixes applied' : 'No change needed'
						const which = at
							? `Finding ${at} of ${count}`
							: count === 1
								? '1 finding'
								: `${count} findings`
						return fixed ? `${which} · ${fixed} fixed` : which
					},
					previous: 'Previous finding',
					next: 'Next finding',
					actions: (
						<>
							<ForAll review={review} />
							<button
								type="button"
								className="changes-gate-button"
								aria-label="Close findings bar"
								title="Close findings bar"
								onClick={review.closeBar}
							>
								<XIcon aria-hidden="true" />
							</button>
						</>
					),
				}
			: undefined
	return <DiffNotesProvider group={group}>{children}</DiffNotesProvider>
}

/** Where a review reported: its findings, file by file, each opening to what is wrong. */
export function ReviewFindingsCard({ id, findings }: { id: string; findings: Finding[] }) {
	const review = useContext(ReviewFindingsContext)
	const [open, setOpen] = useState<string>()
	// Only the newest review's findings can still be acted on; an older card says what it reported.
	const current = review?.reportId === id ? review : undefined
	const shown = current ? current.findings : findings
	const files = [...new Set(shown.map((finding) => finding.file))]
	const count = shown.length === 1 ? '1 finding' : `${shown.length} findings`
	const openFindings = current ? shown.filter((finding) => stillOpen(current.status(finding))) : []
	const first = openFindings[0] ?? shown[0]
	return (
		<section className="review-findings-card" aria-label="Review findings">
			<p className="review-findings-title">{shown.length ? count : 'No issues found'}</p>
			{files.map((file) => (
				<div key={file}>
					<p className="review-findings-file">{file}</p>
					<ul>
						{shown
							.filter((finding) => finding.file === file)
							.map((finding) => {
								const key = findingKey(finding)
								const status: FindingStatus = current
									? current.status(finding)
									: findingStatus(finding, { dismissed: false, fixing: false })
								return (
									<li key={key}>
										<button
											type="button"
											className="review-findings-row"
											aria-expanded={open === key}
											onClick={() => setOpen(open === key ? undefined : key)}
										>
											<span>{finding.title}</span>
											<Outcome status={status} />
										</button>
										{open === key && (
											<div className="review-findings-detail">
												{review ? (
													<Button variant="link" size="xs" onClick={() => review.open(finding)}>
														{findingPlace(finding)}
													</Button>
												) : (
													<code>{findingPlace(finding)}</code>
												)}
												<p>{finding.summary}</p>
												{finding.failure && <p>Fails when: {finding.failure}</p>}
												{current?.fix && stillOpen(status) && (
													<Button
														variant="outline"
														size="xs"
														onClick={() => current.fix?.([finding])}
													>
														Fix this one
													</Button>
												)}
											</div>
										)}
									</li>
								)
							})}
					</ul>
				</div>
			))}
			{current && (first || current.rerun) && (
				<div className="review-findings-actions">
					{first && (
						<Button variant="ghost" size="xs" onClick={() => current.open(first)}>
							Walk through in changes
						</Button>
					)}
					{openFindings.length > 0 && current.fix && (
						<Button size="xs" onClick={() => current.fix?.(openFindings)}>
							Apply fixes
						</Button>
					)}
					{openFindings.length === 0 &&
						current.rerun &&
						!shown.some((finding) => current.status(finding) === 'fixing') && (
							<Button variant="outline" size="xs" onClick={current.rerun}>
								Re-run review
							</Button>
						)}
				</div>
			)}
		</section>
	)
}
