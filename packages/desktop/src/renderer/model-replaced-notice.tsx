import { useEffect, useRef } from 'react'
import { InfoIcon, XIcon } from './icons.js'
import { Button } from './ui/button.js'

/**
 * One quiet line above the box for a model this conversation uses and cannot reach. It offers only
 * the ways on that apply: a sign-in, another model, or neither.
 */
export function ModelReplacedNotice({
	text,
	onSignIn,
	onSwitch,
	onDismiss,
	shownAs,
	onShown,
}: {
	text: string
	onSignIn?: () => void
	onSwitch?: () => void
	onDismiss?: () => void
	/** Names what is on screen; `onShown` runs once for each name, only while the line is mounted. */
	shownAs?: string
	onShown?: () => void
}) {
	const shown = useRef(onShown)
	shown.current = onShown
	useEffect(() => {
		if (shownAs !== undefined) shown.current?.()
	}, [shownAs])
	return (
		<output className="mb-2 flex w-full justify-center" data-model-notice>
			<div className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2">
				<div className="flex min-w-0 flex-[1_1_16rem] items-start gap-2 text-base text-foreground">
					<InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
					<p className="min-w-0 flex-1">{text}</p>
				</div>
				<div className="ml-auto flex items-center gap-2">
					{onSignIn && (
						<Button variant="outline" size="sm" onClick={onSignIn}>
							Sign in
						</Button>
					)}
					{onSwitch && (
						<Button variant="outline" size="sm" onClick={onSwitch}>
							Switch model
						</Button>
					)}
					{onDismiss && (
						<Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={onDismiss}>
							<XIcon />
						</Button>
					)}
				</div>
			</div>
		</output>
	)
}
