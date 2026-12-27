/**
 * A conversation's goal in the window: the command that sets one, the line above the message box
 * while one is unfinished, and the few questions asked about it. The goal itself, its turns and
 * its rules are the engine's.
 */

import { Dialog } from '@base-ui/react/dialog'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { GoalAction, GoalState, GoalView } from '../shared/goal-protocol.js'
import type { DesktopApi, WorktreeRequest } from '../shared/protocol.js'
import { formatTokens } from './context-ring.js'
import './goal.css'
import { PauseIcon, PencilIcon, PlayIcon, TargetIcon, TrashIcon, XIcon } from './icons.js'
import { notify } from './notify.js'
import { Button } from './ui/button.js'
import { Textarea } from './ui/textarea.js'

/** What the message box needs to take a goal. */
export interface ComposerGoal {
	/** What is written now is the objective. */
	readonly writing: boolean
	/** Leaves goal writing. */
	onLeave(): void
	/** `accept` empties the box, once the engine has taken the words. */
	onSubmit(words: string, accept: () => void): void
}

type Question =
	| { kind: 'replace'; sessionId: string; words: string; objective: string; accept: () => void }
	| { kind: 'edit'; sessionId: string; objective: string }

/** One line written in goal mode is an objective even when it starts with a command's word. */
const objectiveWords = (text: string): string =>
	/[\r\n]/u.test(text.trim()) ? text.trim() : `set ${text.trim()}`

export function goalLabel(goal: GoalView): string {
	if (goal.continuing) return 'Pursuing goal'
	if (goal.phase === 'blocked') return 'Goal stalled'
	return 'Paused goal'
}

export function useConversationGoal(
	api: DesktopApi,
	sessionId: string,
	ready: boolean,
	/** The worktree a first message would be given now, where the switch for one is on. */
	worktree: { readonly current: WorktreeRequest | undefined },
) {
	const [states, setStates] = useState<Readonly<Record<string, GoalState>>>({})
	const [writingIn, setWritingIn] = useState<string>()
	const [question, setQuestion] = useState<Question>()
	const [busy, setBusy] = useState(false)
	const keep = useCallback((id: string, state: GoalState) => {
		setStates((all) => ({ ...all, [id]: state }))
	}, [])
	useEffect(
		() =>
			api.onEvent((event) => {
				if (event.kind === 'goal') keep(event.sessionId, event.state)
			}),
		[api, keep],
	)
	useEffect(() => {
		if (!sessionId || !ready || !api.readGoal) return
		let current = true
		void api.readGoal(sessionId).then(
			(state) => {
				if (current) keep(sessionId, state)
			},
			// A conversation that cannot be read now has no goal line; the next open reads it again.
			() => undefined,
		)
		return () => {
			current = false
		}
	}, [api, sessionId, ready, keep])

	const change = useCallback(
		async (id: string, action: GoalAction, text?: string) => {
			try {
				const answer = await api.changeGoal?.(id, action, text, worktree.current)
				if (answer?.refused) notify(answer.refused, { tone: 'warning' })
				if (answer?.notice) notify(answer.notice)
				return answer
			} catch {
				notify(action === 'clear' ? 'Could not clear the goal.' : 'Could not update the goal.', {
					tone: 'warning',
				})
				return undefined
			}
		},
		[api, worktree],
	)
	const state = states[sessionId]
	// Not while the conversation cannot take one: the engine may just have been switched.
	const supported = Boolean(ready && state?.supported && api.changeGoal)
	/** Goals on their way to the engine: a worktree can take a while to be made. */
	const setting = useRef(new Set<string>())
	const set = async (id: string, words: string, accept: () => void) => {
		// The same Enter again meanwhile is not a second goal.
		const asked = JSON.stringify([id, words])
		if (setting.current.has(asked)) return
		setting.current.add(asked)
		const answer = await change(id, 'line', words).finally(() => setting.current.delete(asked))
		if (!answer || answer.refused) return
		if (answer.confirmReplace) {
			const objective = words.replace(/^set\s+/u, '')
			setQuestion({ kind: 'replace', sessionId: id, words, objective, accept })
			return
		}
		accept()
	}
	const composer: ComposerGoal | undefined = supported
		? {
				writing: writingIn === sessionId,
				onLeave: () => setWritingIn(undefined),
				onSubmit: (words, accept) =>
					void set(sessionId, writingIn === sessionId ? objectiveWords(words) : words, () => {
						setWritingIn(undefined)
						accept()
					}),
			}
		: undefined
	/** "/goal" with nothing after it: the box takes the objective. Again, it stops doing so. */
	const command = supported
		? (argument: string) => {
				if (argument.trim()) void set(sessionId, argument.trim(), () => undefined)
				else setWritingIn((current) => (current === sessionId ? undefined : sessionId))
			}
		: undefined

	const goal = state?.goal && state.goal.phase !== 'complete' ? state.goal : undefined
	const banner = supported && goal && (
		<div className="goal-banner" data-goal-banner={goal.continuing ? 'going' : goal.phase}>
			<button
				type="button"
				className="goal-banner-text"
				title={goal.reason ?? goal.objective}
				onClick={() => setQuestion({ kind: 'edit', sessionId, objective: goal.objective })}
			>
				<TargetIcon className="size-3.5 shrink-0" />
				<span className="goal-banner-label">{goalLabel(goal)}</span>
				<span className="goal-banner-objective">{goal.objective}</span>
				{goal.tokenBudget !== undefined && (
					<span className="goal-banner-budget">
						{formatTokens(goal.tokensUsed)} / {formatTokens(goal.tokenBudget)}
					</span>
				)}
			</button>
			<Button
				type="button"
				variant="ghost-muted"
				size="icon-xs"
				aria-label="Clear goal"
				title="Clear goal"
				onClick={() => void change(sessionId, 'clear')}
			>
				<TrashIcon />
			</Button>
			<Button
				type="button"
				variant="ghost-muted"
				size="icon-xs"
				aria-label={goal.continuing ? 'Pause goal' : 'Resume goal'}
				title={goal.continuing ? 'Pause goal' : 'Resume goal'}
				onClick={() => void change(sessionId, goal.continuing ? 'pause' : 'resume')}
			>
				{goal.continuing ? <PauseIcon /> : <PlayIcon />}
			</Button>
			<Button
				type="button"
				variant="ghost-muted"
				size="icon-xs"
				aria-label="Edit goal"
				title="Edit goal"
				onClick={() => setQuestion({ kind: 'edit', sessionId, objective: goal.objective })}
			>
				<PencilIcon />
			</Button>
		</div>
	)

	const asked = question?.sessionId === sessionId ? question : undefined
	const resume = !asked && supported && state?.offerResume ? goal : undefined
	const answer = async (run: () => Promise<unknown>) => {
		setBusy(true)
		try {
			await run()
		} finally {
			setBusy(false)
		}
	}
	const notNow = () => {
		keep(sessionId, { supported: true, goal: state?.goal ?? null })
		void api.dismissGoalResume?.(sessionId)
	}
	const dialogs = (
		<>
			{resume && (
				<GoalQuestion
					title={resume.phase === 'blocked' ? 'Resume goal?' : 'Resume paused goal?'}
					body="Namzu will keep working toward this goal when the conversation is idle."
					objective={resume.objective}
					cancel={resume.phase === 'blocked' ? 'Not now' : 'Keep paused'}
					confirm="Resume goal"
					busy={busy}
					onCancel={notNow}
					onConfirm={() => void answer(() => change(sessionId, 'resume'))}
				/>
			)}
			{asked?.kind === 'replace' && (
				<GoalQuestion
					title="Replace current goal?"
					body="This keeps the conversation and replaces the saved goal with what you wrote."
					objective={asked.objective}
					cancel="Cancel"
					confirm="Replace goal"
					busy={busy}
					onCancel={() => setQuestion(undefined)}
					onConfirm={() =>
						void answer(async () => {
							const done = await change(asked.sessionId, 'replace', asked.words)
							if (done && !done.refused) asked.accept()
							setQuestion(undefined)
						})
					}
				/>
			)}
			{asked?.kind === 'edit' && (
				<EditGoal
					objective={asked.objective}
					busy={busy}
					onCancel={() => setQuestion(undefined)}
					onSave={(text) =>
						void answer(async () => {
							const done = await change(asked.sessionId, 'edit', text)
							if (done && !done.refused) setQuestion(undefined)
						})
					}
				/>
			)}
		</>
	)
	return { composer, command, banner: banner || undefined, dialogs }
}

function GoalQuestion(props: {
	title: string
	body: string
	objective: string
	cancel: string
	confirm: string
	busy: boolean
	onCancel(): void
	onConfirm(): void
}) {
	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open && !props.busy) props.onCancel()
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup className="dialog-popup" data-dialog-size="confirm">
						<Dialog.Title className="dialog-title">{props.title}</Dialog.Title>
						<Dialog.Description className="dialog-body">{props.body}</Dialog.Description>
						<div className="goal-dialog-objective">{props.objective}</div>
						<div className="dialog-actions">
							<Button variant="outline" disabled={props.busy} onClick={props.onCancel}>
								{props.cancel}
							</Button>
							<Button disabled={props.busy} onClick={props.onConfirm}>
								{props.confirm}
							</Button>
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

function EditGoal(props: {
	objective: string
	busy: boolean
	onCancel(): void
	onSave(text: string): void
}) {
	const [text, setText] = useState(props.objective)
	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open && !props.busy) props.onCancel()
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup className="dialog-popup goal-edit-dialog">
						<Dialog.Title className="dialog-title">Edit goal</Dialog.Title>
						<form
							onSubmit={(event) => {
								event.preventDefault()
								if (text.trim()) props.onSave(text.trim())
							}}
						>
							<Textarea
								aria-label="Goal"
								rows={12}
								maxLength={4000}
								value={text}
								onChange={(event) => setText(event.currentTarget.value)}
							/>
							<div className="dialog-actions">
								<Button
									type="button"
									variant="outline"
									disabled={props.busy}
									onClick={props.onCancel}
								>
									Cancel
								</Button>
								<Button type="submit" disabled={props.busy || !text.trim()}>
									Save
								</Button>
							</div>
						</form>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

/** The mark under the box while it takes a goal; pressing it leaves goal writing. */
export function GoalChip({ onLeave }: { onLeave(): void }) {
	return (
		<button
			type="button"
			className="composer-footer-chip goal-chip"
			aria-label="Clear goal"
			title="Clear goal"
			onClick={onLeave}
		>
			<TargetIcon className="size-3.5" />
			Goal
			<XIcon className="size-3" />
		</button>
	)
}
