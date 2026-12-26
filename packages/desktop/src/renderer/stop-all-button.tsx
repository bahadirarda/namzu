import { useState } from 'react'
import { LoaderCircleIcon, SquareIcon } from './icons.js'
import { Button } from './ui/button.js'

/** One press for every per-item stop of a conversation's running work; `label` says which work. */
export function StopAllButton({
	label,
	onStopAll,
	className,
}: {
	label: string
	/** Stops each running item; it shows its own failures and settles when all were asked. */
	onStopAll: () => Promise<unknown>
	className?: string
}) {
	const [stopping, setStopping] = useState(false)
	return (
		<Button
			type="button"
			variant="ghost-muted"
			size="icon-xs"
			className={className}
			aria-label="Stop all"
			title={label}
			disabled={stopping}
			onClick={() => {
				setStopping(true)
				void onStopAll().finally(() => setStopping(false))
			}}
		>
			{stopping ? (
				<LoaderCircleIcon className="task-spinner" aria-hidden="true" />
			) : (
				<SquareIcon aria-hidden="true" />
			)}
		</Button>
	)
}
