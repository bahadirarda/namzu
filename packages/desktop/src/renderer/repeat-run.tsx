import { type ReactNode, useContext, useState } from 'react'
import type { ThreadState, TimelineEntry } from '../shared/projection.js'
import { changeTotals, receiptOf } from './changes-totals.js'
import { ChevronRightIcon } from './icons.js'
import { toolTranscriptPresentation } from './tool-transcript-presentation.js'
import { actionIcon, countedLines } from './tool-transcript-row.js'
import { RowChoicesContext, useTranscriptDetail } from './transcript-detail.js'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from './ui/collapsible.js'

/** Calls that count as the same work when they name the same file, by tool. */
const REPEATABLE: Partial<Record<string, string>> = {
	read: 'read',
	write: 'write',
	edit: 'edit',
	multiedit: 'edit',
}

/** What makes two calls the same: the kind of file work and the file. Only a call that succeeded. */
function repeatKey(thread: ThreadState, entry: TimelineEntry): string | undefined {
	if (entry.kind !== 'tool') return undefined
	const family = REPEATABLE[thread.tools[entry.id]?.title ?? '']
	if (!family) return undefined
	const shown = toolTranscriptPresentation(thread, entry.id)
	return shown?.state === 'completed' && shown.file ? `${family} ${shown.file.path}` : undefined
}

/** The entries in order, with calls that repeat the one before them kept together. */
export function repeatGroups(
	thread: ThreadState,
	entries: readonly TimelineEntry[],
): TimelineEntry[][] {
	const groups: TimelineEntry[][] = []
	let last: string | undefined
	for (const entry of entries) {
		const key = repeatKey(thread, entry)
		const group = groups.at(-1)
		if (key && key === last && group) group.push(entry)
		else groups.push([entry])
		last = key
	}
	return groups
}

/** The same call made several times in a row: the last one's words and how often, over each of them. */
export function RepeatRow({
	thread,
	entries,
	open,
	onOpenChange,
	title,
	children,
}: {
	thread: ThreadState
	entries: readonly TimelineEntry[]
	/** The person's saved choice, when there is one. */
	open?: boolean
	onOpenChange?: (open: boolean) => void
	/** The row stands as the line of its work: the tooltip that line would have had. */
	title?: string
	/** The calls' own rows. */
	children: ReactNode
}) {
	const [chosen, setChosen] = useState<boolean>()
	const everything = useTranscriptDetail() === 'everything'
	const rows = useContext(RowChoicesContext)
	const shown = entries.flatMap((entry) => {
		const presentation =
			entry.kind === 'tool' ? toolTranscriptPresentation(thread, entry.id) : undefined
		return presentation ? [presentation] : []
	})
	const last = shown.at(-1)
	if (!last?.file) return null
	// The row's own choice is kept by its first call, so it survives moving into a group.
	const first = entries[0]?.kind === 'tool' ? `repeat:${entries[0].id}` : undefined
	const kept = first ? rows?.get(first) : undefined
	// A call the person had opened by hand stays in view when others fold in with it.
	const opened = entries.some((entry) => entry.kind === 'tool' && rows?.get(entry.id))
	// Counted as the file's changes are elsewhere: a change that was undone is not counted twice.
	const { added, removed } = changeTotals(
		entries.flatMap((entry) => {
			const tool = entry.kind === 'tool' ? thread.tools[entry.id] : undefined
			const receipt = tool && receiptOf(tool)
			return receipt ? [receipt] : []
		}),
	)
	const count = `${entries.length} calls`
	// The words of the last call that changed the file: a later one that changed nothing does not
	// speak for the changes counted beside it.
	const said = [...shown].reverse().find((item) => item.stats?.added || item.stats?.removed) ?? last
	const Icon = actionIcon(last.kind)
	return (
		<Collapsible
			className="tool completed tool-repeat"
			title={title}
			open={kept ?? open ?? chosen ?? (everything || opened)}
			onOpenChange={(next) => {
				setChosen(next)
				if (first) rows?.set(first, next)
				onOpenChange?.(next)
			}}
		>
			<CollapsibleTrigger
				className="tool-trigger"
				aria-label={[
					`${said.lead ?? ''} ${last.file.name}`.trim(),
					count,
					...countedLines(added, removed),
				].join('. ')}
			>
				<Icon className="tool-icon" aria-hidden="true" />
				<span className="tool-label tool-label-split">
					<span className="tool-main">
						{said.lead && <span className="tool-verb">{said.lead}</span>}{' '}
						<span className="tool-file">{last.file.name}</span>
					</span>
					<span className="tool-tail completed">· {count}</span>
					{(added > 0 || removed > 0) && (
						<span className="tool-stats">
							{added > 0 && <span className="tool-stats-added">+{added}</span>}
							{removed > 0 && <span className="tool-stats-removed">−{removed}</span>}
						</span>
					)}
				</span>
				<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
			</CollapsibleTrigger>
			<CollapsiblePanel keepMounted>
				<div className="tool-group-entries" data-card="">
					{children}
				</div>
			</CollapsiblePanel>
		</Collapsible>
	)
}
