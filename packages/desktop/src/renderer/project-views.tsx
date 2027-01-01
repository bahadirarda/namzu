import { useEffect, useState } from 'react'
import { displayPath } from './path-display.js'
import { plainError } from './plain-error.js'
import { afterQuietPeriod } from './project-stage.js'
import { Button } from './ui/button.js'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from './ui/empty.js'
import './project-views.css'

function useAfterQuietPeriod(): boolean {
	const [elapsed, setElapsed] = useState(false)
	useEffect(() => afterQuietPeriod(() => setElapsed(true)), [])
	return elapsed
}

/** A Pal's own page while it connects. Any other place shows its box meanwhile. */
export function ProjectConnecting({ name }: { name: string }) {
	const visible = useAfterQuietPeriod()
	return (
		<Empty className="welcome project-connecting" aria-busy="true" data-visible={visible}>
			{/* Mounted from the start so the text, added later, is announced once and politely. */}
			<output className="project-connecting-note" data-visible={visible}>
				{visible && (
					<>
						<span className="project-connecting-spinner" aria-hidden="true" />
						Opening {name}…
					</>
				)}
			</output>
		</Empty>
	)
}

export function ProjectOpenError({
	message,
	onRetry,
	stillFailing,
}: {
	message: string
	onRetry: () => void
	/** The last Try again ended in the same failure: say so, and name the next step. */
	stillFailing?: boolean
}) {
	return (
		<Empty className="welcome project-open-error">
			<EmptyHeader className="max-w-lg px-8">
				<EmptyTitle>
					<h1>Couldn’t open this folder</h1>
				</EmptyTitle>
				<EmptyDescription>{plainError(message, 'connect to this folder').text}</EmptyDescription>
				{stillFailing && (
					<EmptyDescription>
						Still couldn’t connect. Restart the engine from the project menu, update Namzu, or open
						the logs to see what failed.
					</EmptyDescription>
				)}
			</EmptyHeader>
			<Button type="button" className="primary" size="default" onClick={onRetry}>
				Try again
			</Button>
		</Empty>
	)
}

/** The folder was moved or deleted. Not a trust problem, so no trust words: find it, or let it go. */
export function ProjectFolderMissing({
	name,
	path,
	onLocate,
	onRemove,
	removeDisabled,
}: {
	name: string
	path: string
	onLocate?: () => void
	onRemove?: (trigger: HTMLElement | null) => void
	removeDisabled?: boolean
}) {
	return (
		<Empty className="welcome project-open-error project-missing" data-project-folder-missing>
			<EmptyHeader className="max-w-lg px-8">
				<EmptyTitle>
					<h1>“{name}” can’t be found</h1>
				</EmptyTitle>
				<EmptyDescription>
					This folder no longer exists. It may have been moved, renamed or deleted. If you moved or
					renamed it, point Namzu at its new place. Nothing was deleted.
				</EmptyDescription>
				<EmptyDescription className="project-path" title={path}>
					{displayPath(path)}
				</EmptyDescription>
			</EmptyHeader>
			<div className="project-missing-actions">
				{onLocate && (
					<Button type="button" className="primary" size="default" onClick={onLocate}>
						Locate folder…
					</Button>
				)}
				{onRemove && (
					<Button
						type="button"
						variant="outline"
						size="default"
						disabled={removeDisabled}
						onClick={(event) => onRemove(event.currentTarget)}
					>
						Remove project…
					</Button>
				)}
			</div>
		</Empty>
	)
}
