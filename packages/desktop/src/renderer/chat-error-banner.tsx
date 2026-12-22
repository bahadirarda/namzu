import { useCallback, useEffect, useRef, useState } from 'react'
import type { FailedAccount } from '../shared/named-failures.js'
import type { DesktopApi } from '../shared/protocol.js'
import type { SignInHelp } from './engine-setup.js'
import { InfoIcon, XIcon } from './icons.js'
import { ensurePlain } from './plain-error.js'
import { ProviderSignIn } from './provider-sign-in.js'
import { Button } from './ui/button.js'

export type SignInBridge = Required<
	Pick<
		DesktopApi,
		| 'startProviderSignIn'
		| 'providerSignInStatus'
		| 'cancelProviderSignIn'
		| 'completeProviderSignIn'
	>
>

const DEFAULT_ACCOUNT: FailedAccount = { provider: 'anthropic', label: 'Claude' }

/** How long "Signed in" stays on the card before the failed reply is tried again. */
export const SIGNED_IN_SHOWN_MS = 1_200

/**
 * The words under the title of the provider sign-in card. What Retry found wins over the generic
 * advice: a re-read that changed nothing says so.
 */
export function signInCardNote(state: {
	phase: 'idle' | 'signing' | 'signed'
	stillSignedOut: boolean
	wslHint?: string
	/** Why the last attempt ended without signing in. */
	problem?: string
}): string | undefined {
	if (state.phase === 'signed') return 'Signed in'
	if (state.phase === 'signing') return undefined
	if (state.problem) return state.problem
	if (state.stillSignedOut) return 'Still signed out — nothing changed.'
	return state.wslHint
}

export function ChatErrorBanner({
	message,
	details,
	onDismiss,
	onRetry,
	retryLabel = 'Reconnect',
	signIn,
	onSignIn,
	accountSignIn,
}: {
	/**
	 * The provider sign-in Namzu keeps is expired or missing: the card signs in right here, then tries the
	 * failed reply again. Never shown for an external engine.
	 */
	accountSignIn?: {
		api: SignInBridge
		/** The account that failed, signed in to here; the default account when none is named. */
		account?: FailedAccount
		openUrl?: (url: string) => void
		/** Runs after the sign-in finished and "Signed in" was shown; re-reads and retries. */
		onSignedIn: () => void | Promise<void>
		onUseAnotherModel: () => void
		/** Set by the parent when the last Retry re-read the providers and found nothing changed. */
		stillSignedOut?: boolean
		/** Windows only: a stopped WSL distribution that may hold a terminal-tool sign-in. */
		wslHint?: string
	}
	message: string
	/** The cleaned original of `message`; read only behind a Details toggle. */
	details?: string
	onDismiss?: () => void
	onRetry?: () => void
	retryLabel?: string
	/** The engine is installed but signed out. */
	signIn?: SignInHelp
	/** Opens the engine's own sign-in in a terminal tab, already running; absent where no terminal can open. */
	onSignIn?: (engine: SignInHelp['engine']) => void
}) {
	// Whatever reaches the banner is a sentence for a person: a raw error passed by mistake is
	// cleaned here, and its original moves behind Details.
	const account = accountSignIn?.account ?? DEFAULT_ACCOUNT
	const plain = ensurePlain(message)
	const shown = plain.text
	const more = details ?? plain.details
	const [open, setOpen] = useState(false)
	const [phase, setPhase] = useState<'idle' | 'signing' | 'signed'>('idle')
	// The newest callback, so a re-render while "Signed in" shows does not restart the wait.
	const signedInDone = useRef(accountSignIn?.onSignedIn)
	signedInDone.current = accountSignIn?.onSignedIn
	const finished = useCallback(() => setPhase('signed'), [])
	const [problem, setProblem] = useState<string>()
	const ended = useCallback((reason: string) => {
		setProblem(reason)
		setPhase('idle')
	}, [])
	useEffect(() => {
		if (phase !== 'signed') return
		// Once only; if the reply fails again the card offers its actions again.
		const timer = setTimeout(
			() => void Promise.resolve(signedInDone.current?.()).finally(() => setPhase('idle')),
			SIGNED_IN_SHOWN_MS,
		)
		return () => clearTimeout(timer)
	}, [phase])
	const note = accountSignIn
		? signInCardNote({
				phase,
				stillSignedOut: Boolean(accountSignIn.stillSignedOut),
				wslHint: accountSignIn.wslHint,
				problem,
			})
		: undefined
	const hasActions = Boolean(accountSignIn || (signIn && onSignIn) || onRetry || onDismiss)
	return (
		<div className="flex w-full justify-center" role="alert">
			<div className="notice-card error-banner">
				<div className="notice-card-head">
					<InfoIcon aria-hidden="true" className="notice-card-icon text-error-foreground" />
					<div className="notice-card-title">{shown}</div>
					{hasActions && (
						<div className="notice-card-actions">
							{accountSignIn && phase === 'idle' && (
								<Button
									size="sm"
									onClick={() => {
										setProblem(undefined)
										setPhase('signing')
									}}
								>
									{`Sign in to ${account.label}`}
								</Button>
							)}
							{accountSignIn && phase !== 'signed' && (
								<Button variant="outline" size="sm" onClick={accountSignIn.onUseAnotherModel}>
									Use another model
								</Button>
							)}
							{signIn && onSignIn && (
								<Button variant="outline" size="sm" onClick={() => onSignIn(signIn.engine)}>
									Sign in
								</Button>
							)}
							{onRetry && phase !== 'signed' && (
								<Button variant="outline" size="sm" onClick={onRetry}>
									{retryLabel}
								</Button>
							)}
							{onDismiss && (
								<Button
									variant="ghost"
									size="icon-xs"
									aria-label="Dismiss error"
									onClick={onDismiss}
								>
									<XIcon />
								</Button>
							)}
						</div>
					)}
				</div>
				{(more || signIn || note || (accountSignIn && phase === 'signing')) && (
					<div className="notice-card-body">
						{note && <output className="block">{note}</output>}
						{accountSignIn && phase === 'signing' && (
							<ProviderSignIn
								api={accountSignIn.api}
								provider={account.provider}
								label={account.label}
								reload={noop}
								disabled={false}
								connected={false}
								autoStart
								openUrl={accountSignIn.openUrl}
								onConnected={finished}
								onEnded={ended}
							/>
						)}
						{more && (
							<div>
								<button
									type="button"
									className="text-xs text-muted-foreground underline-offset-2 hover:underline"
									aria-expanded={open}
									onClick={() => setOpen((value) => !value)}
								>
									Details
								</button>
								{open && <p className="mt-1 break-words text-xs text-muted-foreground">{more}</p>}
							</div>
						)}
						{signIn && (
							<p>
								{onSignIn
									? `Choose Sign in to sign in to ${signIn.name}; its sign-in opens in a tab here and asks what it needs. Then try again.`
									: `${signIn.name} is signed out. Sign in to it, then choose Retry.`}
							</p>
						)}
					</div>
				)}
			</div>
		</div>
	)
}

function noop(): void {}
