/**
 * Quick Entry messages that did not go. The box has closed by then, so each one is kept here with
 * its own way on until the person sends or discards it: a notice that leaves, or that a second one
 * replaces, would take the words and files with it. Kept for the window, not for one pane; the app
 * has a copy, so that closing the window hands them to another.
 */
import { useState, useSyncExternalStore } from 'react'
import type { AttachmentInput, DesktopApi, HeldQuickEntry } from '../shared/protocol.js'
import { copyPlainText } from './copy-button.js'
import { Button } from './ui/button.js'

export interface UnsentQuickEntry extends HeldQuickEntry {
	key: number
}

let kept: readonly UnsentQuickEntry[] = []
let count = 0
const listeners = new Set<() => void>()
/** What each pane has taken and not sent yet. */
const onTheWay = new Map<string, readonly HeldQuickEntry[]>()
let holder: DesktopApi['holdQuickEntries']
let told = false

function tell(): void {
	const held = [...kept.map(({ key: _key, ...entry }) => entry), ...[...onTheWay.values()].flat()]
	if (!held.length && !told) return
	told = held.length > 0
	void holder?.(held).catch(() => undefined)
}

function set(next: readonly UnsentQuickEntry[]): void {
	kept = next
	tell()
	for (const listener of listeners) listener()
}

/** A pane says what it has on the way; `hold` is how the app is told of everything kept. */
export function holdOnTheWay(
	pane: string,
	entries: readonly HeldQuickEntry[],
	hold: DesktopApi['holdQuickEntries'],
): void {
	holder = hold
	if (!entries.length && !onTheWay.has(pane)) return
	if (entries.length) onTheWay.set(pane, entries)
	else onTheWay.delete(pane)
	tell()
}

export function keepUnsent(entry: HeldQuickEntry): void {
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

function sentence({ target, missing, onTheWay }: UnsentQuickEntry): string {
	if (onTheWay)
		return target
			? 'Your Quick Entry message wasn’t sent before its window closed. Its words are in the message box of its own conversation.'
			: 'Your Quick Entry message wasn’t sent before its window closed.'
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
