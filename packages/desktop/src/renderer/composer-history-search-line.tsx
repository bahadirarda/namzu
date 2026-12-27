import {
	type KeyboardEvent,
	type RefObject,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from 'react'
import { type CommandShortcuts, commandPressed } from '../shared/commands.js'
import {
	type MessageSearch,
	beginSearch,
	searchKey,
	searchReport,
	searchText,
} from './composer-history-search.js'
import { isComposing } from './composer-keys.js'

/** How long the box rests before the line says which keys the search takes. */
const HINTS_AFTER_MS = 6000

/** The line over the box while it searches earlier messages. */
export function MessageSearchLine({ search }: { search: MessageSearch }) {
	const [hints, setHints] = useState(false)
	// biome-ignore lint/correctness/useExhaustiveDependencies: every step of the search rests anew.
	useEffect(() => {
		setHints(false)
		const timer = setTimeout(() => setHints(true), HINTS_AFTER_MS)
		return () => clearTimeout(timer)
	}, [search])
	return (
		<div className="pb-2 text-xs text-muted-foreground" data-message-search>
			<span aria-hidden="true" className="flex min-w-0 items-center gap-1">
				<span className={search.failed ? 'shrink-0 text-destructive' : 'shrink-0'}>
					Search earlier messages:
				</span>
				<span className="min-w-0 truncate font-mono text-foreground">
					{search.query}
					<span className="motion-safe:animate-pulse">▎</span>
				</span>
				<span
					className={`ms-auto shrink-0 transition-opacity motion-reduce:transition-none ${hints ? 'opacity-100' : 'opacity-0'}`}
				>
					↑↓ older or newer · Esc cancels
				</span>
			</span>
			<output className="sr-only">{searchReport(search)}</output>
		</div>
	)
}

/** The draft while a search shows other words over it. */
export interface HeldDraft {
	/** Shows words in place of the draft: nothing is saved and nothing counts as the person's change. */
	show: (words: string) => void
	/**
	 * Puts the draft back, then writes `words`, when given, as the person's own. `null` leaves what
	 * reached the box by another road.
	 */
	end: (words?: string | null) => void
}

/** What a message box needs to search the earlier messages of its conversation. */
export interface EarlierMessageSearch {
	/** The earlier messages, newest first. */
	entries: () => readonly string[]
	hold: () => HeldDraft
}

/**
 * The search of the message box: what it is showing, and what a key press does to it. `owner` names
 * the draft; when it changes, or the box goes away, the draft the search began over is put back.
 */
export function useMessageSearch({
	owner,
	draft,
	input,
	earlier,
	mac,
	shortcuts,
}: {
	owner: string
	/** The words the box holds now. */
	draft: string
	input: RefObject<HTMLTextAreaElement | null>
	/** Absent where there is no conversation to search. */
	earlier: EarlierMessageSearch | undefined
	mac: boolean
	shortcuts: CommandShortcuts | undefined
}) {
	const [search, setSearch] = useState<MessageSearch | null>(null)
	// The draft of the owner the search began with, not of whoever the box serves now.
	const held = useRef<HeldDraft | null>(null)
	const select = useRef<readonly [number, number] | null>(null)
	const end = (words?: string | null) => {
		held.current?.end(words)
		held.current = null
		setSearch(null)
	}
	/** The box keeps what it shows: from here on it is the draft. */
	const accept = (current: MessageSearch) => {
		const words = searchText(current)
		end(words === current.draft ? undefined : words)
	}
	// biome-ignore lint/correctness/useExhaustiveDependencies: the new text is what the caret waits for.
	useLayoutEffect(() => {
		const range = select.current
		if (!range) return
		select.current = null
		input.current?.setSelectionRange(range[0], range[1])
	}, [draft, search, input])
	// biome-ignore lint/correctness/useExhaustiveDependencies: another owner is another draft.
	useEffect(() => () => end(), [owner])
	// Words that reach the box by another road (typing by voice, a paste, sending) end the search.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `end` is a fresh closure each render.
	useEffect(() => {
		if (search && draft !== searchText(search)) end(null)
	}, [draft, search])
	return {
		search,
		/** The box keeps what it shows; typing and clicking in it do this. */
		keep: () => {
			if (search) accept(search)
		},
		/** True when the press was the search's and the box must do nothing else with it. */
		onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
			const again = commandPressed(
				'search-history',
				{
					key: event.key,
					code: event.code,
					ctrlKey: event.ctrlKey,
					altKey: event.altKey,
					shiftKey: event.shiftKey,
					metaKey: event.metaKey,
					isComposing: isComposing(event),
					getModifierState: (modifier) => event.getModifierState(modifier),
				},
				mac,
				shortcuts,
			)
			const claim = () => {
				event.preventDefault()
				event.stopPropagation()
				event.nativeEvent.stopImmediatePropagation()
			}
			if (!search) {
				if (!again || !earlier) return false
				claim()
				const box = event.currentTarget
				const selection = [box.selectionStart, box.selectionEnd] as const
				held.current = earlier.hold()
				setSearch(beginSearch(earlier.entries(), draft, selection))
				return true
			}
			const result = searchKey(
				search,
				{
					key: event.key,
					ctrlKey: event.ctrlKey,
					metaKey: event.metaKey,
					altKey: event.altKey,
					composing: isComposing(event),
				},
				again,
			)
			if (result.action === 'keep') {
				if (!result.pass) claim()
				accept(search)
				return !result.pass
			}
			claim()
			const text = result.action === 'cancel' ? search.draft : searchText(result.search)
			// A match is read from its start; a cancelled search gives back what was selected.
			select.current =
				result.action === 'cancel'
					? search.selection
					: result.search.at < 0
						? search.selection
						: [0, 0]
			if (result.action === 'cancel') end()
			else {
				if (text !== draft) held.current?.show(text)
				setSearch(result.search)
			}
			return true
		},
	}
}
