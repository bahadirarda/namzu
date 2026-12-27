import { useEffect, useId, useRef, useState } from 'react'
import type { DesktopApi } from '../shared/protocol.js'
import type {
	SignInCodeReason,
	SignInStart,
	SignInStatus,
	SignInWay,
} from '../shared/sign-in-protocol.js'
import { CopyButton } from './copy-button.js'
import { Button } from './ui/button.js'

export function providerSignInRow(
	status: SignInStatus | undefined,
	expiresAt: number,
	now: number,
) {
	switch (status?.state) {
		case 'pending':
			return {
				action: 'cancel',
				seconds: Math.max(0, Math.ceil((expiresAt - now) / 1000)),
			} as const
		case 'connected':
			return { action: 'done' } as const
		case 'failed':
		case 'expired':
		case 'cancelled':
			return { action: 'retry', reason: status.reason } as const
		default:
			return { action: 'start' } as const
	}
}

/** Why a code is shown where the browser would have come back by itself. */
export const SIGN_IN_CODE_SENTENCES: Record<SignInCodeReason, string> = {
	'not-listening': 'Namzu could not listen for the browser on this computer, so this uses a code.',
	'no-return': 'The browser cannot come back to Namzu from here, so this uses a code.',
	'no-browser': 'Namzu could not open your browser. Open the address yourself and use the code.',
}

/** Said beside the one-time code: many accounts have code sign-in switched off. */
const DEVICE_CODE_HINT =
	'If ChatGPT refuses the code, switch on device code sign-in in your ChatGPT security settings.'

type Bridge = Required<
	Pick<
		DesktopApi,
		| 'startProviderSignIn'
		| 'providerSignInStatus'
		| 'cancelProviderSignIn'
		| 'completeProviderSignIn'
	>
>

export function ProviderSignIn({
	api,
	provider,
	label,
	reload,
	disabled,
	connected,
	autoStart = false,
	signInLabel,
	again = false,
	windowed = false,
	onStart,
	onConnected,
	onEnded,
	onState,
}: {
	/**
	 * Called once with the reason when an attempt ends without signing in. Not after a browser attempt
	 * that failed or expired: these controls stay then, to offer the code instead.
	 */
	onEnded?: (reason: string) => void
	/** What the button says when it is not plain "Sign in" (the Microsoft row). */
	signInLabel?: string
	/** A sign-in is already in use: the button offers to replace it. */
	again?: boolean
	/** Namzu's own window finishes the sign-in: no address to copy and no code to paste. */
	windowed?: boolean
	/** Start the sign-in as soon as this shows, instead of waiting for the button. */
	autoStart?: boolean
	/** Called when the person or `autoStart` begins an attempt. */
	onStart?: () => void
	/** Called once when a sign-in finishes. */
	onConnected?: () => void
	/** Called as an attempt moves from one state to the next. */
	onState?: (state: SignInStatus['state']) => void
	api: Bridge
	provider: string
	label: string
	reload: () => void
	disabled: boolean
	connected: boolean
}) {
	const inputId = useId()
	const [attempt, setAttempt] = useState<SignInStart>()
	const [status, setStatus] = useState<SignInStatus>()
	const [now, setNow] = useState(Date.now)
	const [busy, setBusy] = useState(false)
	const [submitted, setSubmitted] = useState(false)
	const [error, setError] = useState<string>()
	const readStatus = api.providerSignInStatus
	const row = providerSignInRow(status, attempt?.expiresAt ?? 0, now)

	useEffect(() => {
		if (!attempt || status?.state !== 'pending') return
		let live = true
		let timer: ReturnType<typeof setTimeout>
		const poll = async () => {
			setNow(Date.now())
			try {
				const next = await readStatus(attempt.attemptId)
				if (!live) return
				if (next.state === 'pending') {
					if (next.finishing) setStatus(next)
					timer = setTimeout(poll, 1_000)
				} else {
					setStatus(next)
					if (next.state === 'connected') reload()
				}
			} catch {
				if (live)
					setStatus({
						state: 'failed',
						reason: 'Could not read sign-in progress. Try again.',
					})
			}
		}
		timer = setTimeout(poll, 1_000)
		return () => {
			live = false
			clearTimeout(timer)
		}
	}, [readStatus, attempt, reload, status?.state])

	const start = async (way?: SignInWay) => {
		setBusy(true)
		setError(undefined)
		setSubmitted(false)
		reported.current = false
		onStart?.()
		if (status?.state === 'connected') setStatus(undefined)
		// The attempt being left is no longer watched: its end is not this sign-in's end.
		if (way) {
			setAttempt(undefined)
			setStatus({ state: 'pending' })
		}
		try {
			// Namzu opens the browser itself; this only shows what to do meanwhile.
			const started = way
				? await api.startProviderSignIn(provider, way)
				: await api.startProviderSignIn(provider)
			setAttempt(started)
			setNow(Date.now())
			setStatus({ state: 'pending' })
		} catch {
			setStatus({
				state: 'failed',
				reason: 'Could not start sign-in. Try again.',
			})
		} finally {
			setBusy(false)
		}
	}
	const cancel = async (id: string) => {
		setBusy(true)
		try {
			const next = await api.cancelProviderSignIn(id)
			setError(undefined)
			setStatus(next)
			if (next.state === 'connected') reload()
		} catch {
			setError('Could not cancel sign-in. Try again.')
		} finally {
			setBusy(false)
		}
	}
	const complete = async (id: string, code: string) => {
		setBusy(true)
		setError(undefined)
		try {
			await api.completeProviderSignIn(id, code)
			setSubmitted(true)
		} catch {
			setError(
				attempt?.returns
					? 'That address does not belong to this sign-in. Paste the whole address from the browser.'
					: 'Could not send the sign-in code. Check the code or try again.',
			)
		} finally {
			setBusy(false)
		}
	}

	const reported = useRef(false)
	const began = useRef(false)
	// biome-ignore lint/correctness/useExhaustiveDependencies: only the first show starts an attempt.
	useEffect(() => {
		if (!autoStart || began.current) return
		began.current = true
		void start()
	}, [autoStart])
	useEffect(() => {
		if (status?.state !== 'connected' || reported.current) return
		reported.current = true
		onConnected?.()
	}, [status?.state, onConnected])

	const told = useRef(onState)
	told.current = onState
	const attemptState = status?.state
	useEffect(() => {
		if (attemptState) told.current?.(attemptState)
	}, [attemptState])

	const ended = useRef(false)
	useEffect(() => {
		if (ended.current || !onEnded) return
		if (
			status?.state === 'cancelled' ||
			((status?.state === 'failed' || status?.state === 'expired') && !attempt?.returns)
		) {
			ended.current = true
			onEnded(status.reason)
		}
	}, [status, attempt, onEnded])

	// A replaceable sign-in keeps its button once it is done: the wrong account can be corrected.
	if ((row.action === 'done' && !again) || (row.action === 'start' && connected)) return null
	const finishing = submitted || (status?.state === 'pending' && status.finishing === true)
	const cancelButton = (id: string) => (
		<Button size="sm" variant="outline" disabled={busy} onClick={() => void cancel(id)}>
			Cancel sign-in
		</Button>
	)
	const pasteForm = (id: string, label: string, disabled: boolean) => (
		<form
			className="models-key-form"
			onSubmit={(event) => {
				event.preventDefault()
				const form = event.currentTarget
				const code = new FormData(form).get('code')
				form.reset()
				form.querySelector('[data-unsaved]')?.removeAttribute('data-unsaved')
				if (typeof code === 'string') void complete(id, code)
			}}
		>
			<label htmlFor={inputId} className="models-key-label">
				{label}
			</label>
			<div className="models-key-controls">
				<input
					id={inputId}
					className="models-key-input"
					name="code"
					type="password"
					// A pasted answer not yet sent: closing Settings asks before it is dropped.
					onInput={(event) =>
						event.currentTarget.toggleAttribute('data-unsaved', event.currentTarget.value !== '')
					}
					required
					autoComplete="off"
					maxLength={8192}
					spellCheck={false}
				/>
				<Button size="sm" type="submit" disabled={disabled}>
					Finish sign-in
				</Button>
			</div>
		</form>
	)
	return (
		<div
			className="models-key-form models-sign-in"
			data-active={row.action === 'cancel' || row.action === 'retry' || undefined}
		>
			{row.action === 'retry' && <output className="models-key-problem">{row.reason}</output>}
			{row.action === 'cancel' && !attempt ? (
				<output className="models-row-help">Getting a code…</output>
			) : row.action === 'cancel' && attempt && windowed ? (
				<>
					<output className="models-row-help">
						{finishing
							? 'Finishing sign-in…'
							: 'Finish signing in in the window that opened. Close it to cancel.'}
					</output>
					<div className="models-key-controls">{cancelButton(attempt.attemptId)}</div>
				</>
			) : row.action === 'cancel' && attempt?.returns ? (
				<>
					<output className="models-row-help">
						{finishing
							? 'Finishing sign-in…'
							: 'Approve the sign-in in your browser. Namzu continues by itself when the browser comes back.'}
					</output>
					{!finishing && (
						<>
							<div className="models-key-controls models-sign-in-link">
								<span className="models-key-hint">Browser didn’t open? Copy the sign-in link.</span>
								<CopyButton text={attempt.url} label="Copy sign-in link" />
							</div>
							<details className="models-sign-in-paste">
								<summary>The page the browser ends on does not load?</summary>
								{pasteForm(attempt.attemptId, 'Address of that page', busy)}
							</details>
						</>
					)}
					<div className="models-key-controls">
						{!finishing && (
							<Button
								size="sm"
								variant="outline"
								disabled={busy}
								onClick={() => void start('code')}
							>
								Use a code instead
							</Button>
						)}
						{cancelButton(attempt.attemptId)}
					</div>
				</>
			) : row.action === 'cancel' && attempt ? (
				<>
					{attempt.instead && (
						<p className="models-row-help">{SIGN_IN_CODE_SENTENCES[attempt.instead]}</p>
					)}
					<output className="models-row-help">
						{finishing
							? 'Finishing sign-in…'
							: attempt.kind === 'device-code'
								? 'Enter this code in your browser.'
								: 'Sign in in your browser, then paste the code or finished address here.'}
					</output>
					<div
						className={
							attempt.code ? 'models-key-controls' : 'models-key-controls models-sign-in-link'
						}
					>
						{attempt.code ? (
							<>
								<code className="models-sign-in-value">{attempt.code}</code>
								<CopyButton text={attempt.code} label="Copy sign-in code" />
							</>
						) : attempt.instead !== 'no-browser' ? (
							<span className="models-key-hint">Browser didn’t open? Copy the sign-in link.</span>
						) : null}
						{attempt.instead !== 'no-browser' && (
							<CopyButton text={attempt.url} label="Copy sign-in address" />
						)}
					</div>
					{attempt.instead === 'no-browser' && (
						// No browser opened, so the address has to be readable to be opened by hand.
						<div className="models-key-controls">
							<code className="models-sign-in-value">{attempt.url}</code>
							<CopyButton text={attempt.url} label="Copy sign-in address" />
						</div>
					)}
					{attempt.kind === 'device-code' && provider === 'codex' && (
						<p className="models-row-help">{DEVICE_CODE_HINT}</p>
					)}
					{attempt.kind === 'url' &&
						!finishing &&
						pasteForm(
							attempt.attemptId,
							'Code or address from the browser',
							busy || row.seconds === 0,
						)}
					<div className="models-key-controls">{cancelButton(attempt.attemptId)}</div>
				</>
			) : (
				<div className="models-row-actions">
					{row.action === 'retry' && attempt?.returns && (
						<Button
							size="sm"
							variant="outline"
							disabled={disabled || busy}
							onClick={() => void start('code')}
						>
							Use a code instead
						</Button>
					)}
					<Button
						size="sm"
						variant="outline"
						disabled={disabled || busy}
						aria-label={
							row.action === 'retry'
								? `Retry sign-in for ${label}`
								: `Sign in ${again ? 'again ' : ''}to ${label}`
						}
						onClick={() => void start()}
					>
						{busy
							? 'Starting sign-in…'
							: row.action === 'retry'
								? 'Retry'
								: (signInLabel ?? (again ? 'Sign in again' : 'Sign in'))}
					</Button>
				</div>
			)}
			{error && (
				<p className="models-key-problem" role="alert">
					{error}
				</p>
			)}
		</div>
	)
}
