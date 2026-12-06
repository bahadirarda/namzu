import { useState } from 'react'
import type { SignInHelp } from './engine-setup.js'
import { InfoIcon, XIcon } from './icons.js'
import { ensurePlain } from './plain-error.js'
import { Button } from './ui/button.js'

export function ChatErrorBanner({
	message,
	details,
	onDismiss,
	onRetry,
	retryLabel = 'Reconnect',
	signIn,
	onSignIn,
}: {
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
	const plain = ensurePlain(message)
	const shown = plain.text
	const more = details ?? plain.details
	const [open, setOpen] = useState(false)
	const hasActions = Boolean((signIn && onSignIn) || onRetry || onDismiss)
	return (
		<div className="flex w-full justify-center" role="alert">
			<div className="notice-card error-banner">
				<div className="notice-card-head">
					<InfoIcon aria-hidden="true" className="notice-card-icon text-error-foreground" />
					<div className="notice-card-title">{shown}</div>
					{hasActions && (
						<div className="notice-card-actions">
							{signIn && onSignIn && (
								<Button variant="outline" size="sm" onClick={() => onSignIn(signIn.engine)}>
									Sign in
								</Button>
							)}
							{onRetry && (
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
				{(more || signIn) && (
					<div className="notice-card-body">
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
