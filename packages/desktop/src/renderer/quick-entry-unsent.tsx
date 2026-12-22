/**
 * Quick Entry messages that did not go. The box has closed by then, so each one is kept here with
 * its own way on until the person sends or discards it: a notice that leaves, or that a second one
 * replaces, would take the words and files with it. Kept for the window, not for one pane.
 */
import { useState, useSyncExternalStore } from 'react'
import type { AttachmentInput, QuickEntryItem } from '../shared/protocol.js'
import { copyPlainText } from './copy-button.js'
import { Button } from './ui/button.js'

export interface UnsentQuickEntry {
	key: number
	item: QuickEntryItem
	/** The conversation made for it, which has the words in its message box. */
	target?: string
	/** The files that conversation did not take. */
	missing?: AttachmentInput[]
}

let kept: readonly UnsentQuickEntry[] = []
let count = 0
const listeners = new Set<() => void>()

function set(next: readonly UnsentQuickEntry[]): void {
	kept = next
	for (const listener of listeners) listener()
}

export function keepUnsent(entry: Omit<UnsentQuickEntry, 'key'>): void {
	count += 1
	set([...kept, { ...entry, key: count }])
}

export function dropUnsent(key: number): void {
	set(kept.filter((entry) => entry.key !== key))
}

/** What one conversation still has not taken, after another try. */
export function setUnsentMissing(key: number, missing: AttachmentInput[]): void {
	set(kept.map((entry) => (entry.key === key ? { ...entry, missing } : entry)))
}

const subscribe = (listener: () => void) => {
	listeners.add(listener)
	return () => {
		listeners.delete(listener)
	}
}

export function useUnsentQuickEntries(): readonly UnsentQuickEntry[] {
	return useSyncExternalStore(
		subscribe,
		() => kept,
		() => kept,
	)
}

/** The words, with the long pastes that became files put back after them. */
function wordsOf({ item, missing }: UnsentQuickEntry): string {
	const pasted = (missing ?? item.files ?? [])
		.filter((file) => file.name === 'pasted-text.txt')
		.map((file) => new TextDecoder().decode(file.bytes))
	return [item.text, ...pasted].filter(Boolean).join('\n\n')
}

function sentence({ target, missing }: UnsentQuickEntry): string {
	if (!target)
		return 'Your Quick Entry message wasn’t sent: no conversation could be opened for it.'
	if (missing?.length)
		return `Your Quick Entry message wasn’t sent: ${missing.length === 1 ? 'a file wasn’t' : `${missing.length} files weren’t`} added. Its words are in the message box of its own conversation.`
	return 'Your Quick Entry message wasn’t sent. It is in the message box of its own conversation.'
}

export function QuickEntryUnsent({
	entries,
	elsewhere,
	onRetry,
	onOpen,
	onAddFiles,
}: {
	entries: readonly UnsentQuickEntry[]
	/** Where it could go instead, when the project it named cannot take it now. */
	elsewhere: (entry: UnsentQuickEntry) => { id: string | null; label: string } | undefined
	onRetry: (entry: UnsentQuickEntry, projectId?: string | null) => void
	onOpen: (entry: UnsentQuickEntry) => void
	onAddFiles: (entry: UnsentQuickEntry) => Promise<void>
}) {
	const [copied, setCopied] = useState<number>()
	const [adding, setAdding] = useState<number>()
	if (entries.length === 0) return null
	return (
		<ul
			className="connection-error flex max-h-60 flex-col gap-2 overflow-y-auto"
			aria-label="Quick Entry messages not sent"
		>
			{entries.map((entry) => {
				const { item, target, missing } = entry
				const files = (missing ?? item.files ?? []).map((file) => file.name).join(', ')
				const words = wordsOf(entry)
				const instead = target ? undefined : elsewhere(entry)
				return (
					<li key={entry.key} className="rounded-lg border border-border p-3">
						<p role="alert" className="text-sm">
							{sentence(entry)}
						</p>
						{item.text && (
							<p className="mt-1 truncate text-xs text-muted-foreground">{item.text}</p>
						)}
						{files && <p className="mt-1 truncate text-xs text-muted-foreground">{files}</p>}
						<div className="mt-2 flex flex-wrap gap-2">
							{target ? (
								<Button type="button" variant="outline" size="xs" onClick={() => onOpen(entry)}>
									Open
								</Button>
							) : (
								<Button type="button" variant="outline" size="xs" onClick={() => onRetry(entry)}>
									Try again
								</Button>
							)}
							{instead && (
								<Button
									type="button"
									variant="outline"
									size="xs"
									onClick={() => onRetry(entry, instead.id)}
								>
									{instead.label}
								</Button>
							)}
							{Boolean(missing?.length) && (
								<Button
									type="button"
									variant="ghost-muted"
									size="xs"
									disabled={adding !== undefined}
									onClick={() => {
										setAdding(entry.key)
										void onAddFiles(entry).finally(() => setAdding(undefined))
									}}
								>
									Add the files again
								</Button>
							)}
							{words && (
								<Button
									type="button"
									variant="ghost-muted"
									size="xs"
									onClick={() => {
										void copyPlainText(words).then(() => setCopied(entry.key))
									}}
								>
									{copied === entry.key ? 'Copied' : 'Copy the words'}
								</Button>
							)}
							<Button
								type="button"
								variant="ghost-muted"
								size="xs"
								onClick={() => dropUnsent(entry.key)}
							>
								{target && !missing?.length ? 'Dismiss' : 'Discard'}
							</Button>
						</div>
					</li>
				)
			})}
		</ul>
	)
}
