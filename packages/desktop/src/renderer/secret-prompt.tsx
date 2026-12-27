/**
 * The hidden box for the password a running command asks for.
 *
 * It stands above the message box of the conversation whose command asks, and takes no focus by
 * itself: words meant for the message box must never land in a password. What is typed lives only
 * in this box until it is sent: it is not a draft, not saved and not copied.
 */

import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useState } from 'react'
import type { DesktopEvent, SecretPromptView } from '../shared/protocol.js'
import { Button } from './ui/button.js'
import './composer-approval.css'
import './composer-question.css'

type SecretEvent = Extract<DesktopEvent, { kind: 'secret-prompt' | 'secret-closed' }>

type Waiting = Readonly<Record<string, readonly SecretPromptView[]>>

export function useSecretPrompts(
	answer:
		| ((sessionId: string, requestId: string, answer: string | null) => Promise<void>)
		| undefined,
	sessionId: string | undefined,
	read?: (sessionId: string) => Promise<readonly SecretPromptView[]>,
): { hear: (event: SecretEvent) => void; card: ReactNode } {
	const [waiting, setWaiting] = useState<Waiting>({})
	const drop = useCallback((session: string, requestId: string) => {
		setWaiting((all) => ({
			...all,
			[session]: (all[session] ?? []).filter((item) => item.requestId !== requestId),
		}))
	}, [])
	const hear = useCallback(
		(event: SecretEvent) => {
			if (event.kind === 'secret-closed') return drop(event.sessionId, event.requestId)
			setWaiting((all) => ({
				...all,
				[event.sessionId]: [
					...(all[event.sessionId] ?? []).filter(
						(item) => item.requestId !== event.prompt.requestId,
					),
					event.prompt,
				],
			}))
		},
		[drop],
	)
	// A window that loaded while a command waited was never told; it asks.
	// biome-ignore lint/correctness/useExhaustiveDependencies: read once for each conversation shown.
	useEffect(() => {
		if (!sessionId || !read) return
		void read(sessionId).then(
			(pending) => {
				for (const prompt of pending) hear({ kind: 'secret-prompt', sessionId, prompt })
			},
			() => undefined,
		)
	}, [sessionId])
	const prompt = sessionId ? waiting[sessionId]?.[0] : undefined
	const card =
		sessionId && prompt && answer ? (
			<SecretPromptCard
				key={prompt.requestId}
				prompt={prompt}
				onAnswer={(value) => {
					drop(sessionId, prompt.requestId)
					// The program may have stopped waiting; there is nothing to say then.
					void answer(sessionId, prompt.requestId, value).catch(() => undefined)
				}}
			/>
		) : undefined
	return { hear, card }
}

export function SecretPromptCard({
	prompt,
	onAnswer,
}: {
	prompt: SecretPromptView
	onAnswer: (answer: string | null) => void
}) {
	const [value, setValue] = useState('')
	const labelId = useId()
	const send = (event: FormEvent) => {
		event.preventDefault()
		onAnswer(value)
	}
	return (
		<section
			className="approval-surface question-surface"
			aria-label={`${prompt.program} asks for a password`}
			data-secret-prompt
			// On the card itself, where Escape pressed outside it is handed over too.
			onKeyDown={(event) => {
				if (event.key !== 'Escape') return
				// Closes this box; the reply and its command go on to their own end.
				event.preventDefault()
				event.stopPropagation()
				onAnswer(null)
			}}
		>
			<form className="approval-card question-card" autoComplete="off" onSubmit={send}>
				<p className="question-header" title={prompt.command}>
					{prompt.command || prompt.program}
				</p>
				<p className="question-text" id={labelId}>
					{prompt.prompt || `${prompt.program} asks for a password`}
				</p>
				<div className="question-typed" data-kind="text">
					<input
						type="password"
						className="question-box"
						value={value}
						autoComplete="off"
						spellCheck={false}
						aria-labelledby={labelId}
						onChange={(event) => setValue(event.target.value)}
					/>
				</div>
				<footer className="approval-footer">
					<div className="approval-actions question-actions">
						<button type="button" className="question-skip" onClick={() => onAnswer(null)}>
							Cancel
						</button>
						<Button type="submit" size="sm">
							OK
						</Button>
					</div>
				</footer>
			</form>
		</section>
	)
}
