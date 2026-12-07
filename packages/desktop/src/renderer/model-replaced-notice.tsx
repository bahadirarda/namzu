import { InfoIcon, XIcon } from './icons.js'
import { Button } from './ui/button.js'

/**
 * One quiet line for a conversation that runs on another model than the one saved, because the
 * saved one's service needs signing in again. It names both and offers the two ways forward.
 */
export function ModelReplacedNotice({
	text,
	onSignIn,
	onSwitch,
	onDismiss,
}: {
	text: string
	onSignIn: () => void
	onSwitch: () => void
	onDismiss?: () => void
}) {
	return (
		<div className="connection-error">
			<output className="flex w-full justify-center">
				<div className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2">
					<div className="flex min-w-0 flex-1 items-start gap-2 text-base text-foreground">
						<InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
						<p className="min-w-0 flex-1">{text}</p>
					</div>
					<Button variant="outline" size="sm" onClick={onSignIn}>
						Sign in
					</Button>
					<Button variant="outline" size="sm" onClick={onSwitch}>
						Switch model
					</Button>
					{onDismiss && (
						<Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={onDismiss}>
							<XIcon />
						</Button>
					)}
				</div>
			</output>
		</div>
	)
}
