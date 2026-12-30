import { AlertDialog } from '@base-ui/react/alert-dialog'
import { useEffect, useRef, useState } from 'react'
import { LoaderCircleIcon, SquareIcon } from './icons.js'
import { Button } from './ui/button.js'
import './dialog.css'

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

/** The words of the question before several tasks are stopped, apart so they can be tested as data. */
export function stopTasksQuestion(count: number) {
	const tasks = count === 1 ? 'task' : 'tasks'
	return {
		title: `Stop ${count} ${tasks}?`,
		description:
			'Work still under way may be lost, and it may not be possible to pick it up again.',
		cancel: 'Keep running',
		confirm: `Stop ${tasks}`,
	}
}

/**
 * Stop all for the background tasks: offered while two or more run, and it asks before it stops
 * them. The question counts what runs now and goes away by itself once nothing does.
 */
export function StopTasksButton({
	count,
	label,
	onStopAll,
	returnFocus,
	className,
}: {
	/** How many tasks a yes would stop, now. */
	count: number
	label: string
	/** Stops each running task; it shows its own failures and settles when all were asked. */
	onStopAll: () => Promise<unknown>
	/** Where focus goes after the question when the button is no longer drawn. */
	returnFocus: () => HTMLElement | null
	className?: string
}) {
	const [asking, setAsking] = useState(false)
	const [stopping, setStopping] = useState(false)
	const opener = useRef<HTMLButtonElement>(null)
	const confirm = useRef<HTMLButtonElement>(null)
	useEffect(() => {
		if (count === 0) setAsking(false)
	}, [count])
	const words = stopTasksQuestion(count)
	return (
		<>
			{(count > 1 || stopping) && (
				<Button
					ref={opener}
					type="button"
					variant="ghost-muted"
					size="icon-xs"
					className={className}
					aria-label="Stop all"
					title={label}
					disabled={stopping}
					onClick={() => setAsking(true)}
				>
					{stopping ? (
						<LoaderCircleIcon className="task-spinner" aria-hidden="true" />
					) : (
						<SquareIcon aria-hidden="true" />
					)}
				</Button>
			)}
			<AlertDialog.Root
				open={asking && count > 0}
				onOpenChange={(open) => {
					if (!open) setAsking(false)
				}}
			>
				<AlertDialog.Portal>
					<AlertDialog.Backdrop className="dialog-scrim" />
					<AlertDialog.Viewport className="dialog-viewport">
						<AlertDialog.Popup
							initialFocus={confirm}
							finalFocus={() => {
								const button = opener.current
								if (button && !button.disabled) return button
								// The button is gone, or waits disabled while the tasks stop. The pane takes the
								// keyboard itself: handed to the dialog it would go to the first control inside,
								// which leaves with its row when that task stops.
								queueMicrotask(() => returnFocus()?.focus({ preventScroll: true }))
								return false
							}}
							className="dialog-popup"
							data-dialog-size="confirm"
						>
							<AlertDialog.Title className="dialog-title">{words.title}</AlertDialog.Title>
							<AlertDialog.Description className="dialog-body">
								{words.description}
							</AlertDialog.Description>
							<div className="dialog-actions">
								<Button type="button" variant="outline" onClick={() => setAsking(false)}>
									{words.cancel}
								</Button>
								<Button
									ref={confirm}
									type="button"
									variant="destructive"
									// The key that opened the question, still held, does not answer it.
									onKeyDown={(event) => {
										if (event.repeat) event.preventDefault()
									}}
									onClick={() => {
										setAsking(false)
										setStopping(true)
										void onStopAll().finally(() => setStopping(false))
									}}
								>
									{words.confirm}
								</Button>
							</div>
						</AlertDialog.Popup>
					</AlertDialog.Viewport>
				</AlertDialog.Portal>
			</AlertDialog.Root>
		</>
	)
}
