import { useEffect, useRef, useState } from 'react'
import { MAX_TITLE_LENGTH } from './rename-conversation-dialog.js'
import { TitleSuggestionField, useTitleSuggestion } from './title-suggestion.js'

/**
 * A sidebar row's name as a field, with the text selected. Enter saves, Escape puts the old name
 * back and leaving the field saves. An empty name asks for the automatic one.
 */
export function SidebarRowRename({
	title,
	typed,
	onDone,
	suggest,
}: {
	title: string
	/** What was typed before a save that failed. */
	typed?: string | undefined
	/** The new name, or nothing when it is left as it was; `keyboard` says how the edit ended. */
	onDone: (next: string | undefined, keyboard: boolean) => void
	/** A name to offer while the field is empty. */
	suggest?: (() => Promise<string | null>) | undefined
}) {
	const [value, setValue] = useState(typed ?? title)
	const field = useRef<HTMLInputElement>(null)
	// One edit ends once: the blur that follows the field's removal must not save again.
	const ended = useRef(false)
	useEffect(() => {
		field.current?.focus()
		field.current?.select()
	}, [])
	// Whether the person is on the way elsewhere: a press outside the field, Tab or a shortcut.
	const leaving = useRef(false)
	useEffect(() => {
		const pointer = (event: PointerEvent) => {
			leaving.current = event.target !== field.current
		}
		const key = (event: KeyboardEvent) => {
			leaving.current = event.key === 'Tab' || event.metaKey || event.ctrlKey
		}
		window.addEventListener('pointerdown', pointer, true)
		window.addEventListener('keydown', key, true)
		return () => {
			window.removeEventListener('pointerdown', pointer, true)
			window.removeEventListener('keydown', key, true)
		}
	}, [])
	const suggestion = useTitleSuggestion(value, suggest, setValue)
	const finish = (save: boolean, keyboard: boolean) => {
		if (ended.current) return
		ended.current = true
		const next = value.trim()
		onDone(save && next !== title.trim() ? next : undefined, keyboard)
	}
	return (
		<TitleSuggestionField badge={suggestion.badge}>
			<input
				ref={field}
				className="sidebar-row-rename"
				aria-label="Conversation name"
				dir="auto"
				maxLength={MAX_TITLE_LENGTH}
				autoComplete="off"
				spellCheck={false}
				value={value}
				placeholder={suggestion.placeholder}
				aria-describedby={suggestion.describedBy}
				onChange={(event) => setValue(event.target.value)}
				onBlur={(event) => {
					if (leaving.current || ended.current) return finish(true, false)
					// The app moves the keyboard by itself, to the message box of the conversation the
					// first of the two clicks just opened. The name stays open for typing.
					const input = event.currentTarget
					requestAnimationFrame(() => {
						if (!ended.current && input.isConnected) input.focus()
					})
				}}
				// The row under the field keeps its own clicks, menu and keys out of the typing.
				onClick={(event) => event.stopPropagation()}
				onContextMenu={(event) => event.stopPropagation()}
				onKeyDown={(event) => {
					if (event.nativeEvent.isComposing || event.keyCode === 229) return
					event.stopPropagation()
					if (suggestion.take(event)) {
						leaving.current = false
						return
					}
					if (event.key === 'Enter') {
						event.preventDefault()
						finish(true, true)
					} else if (event.key === 'Escape') {
						event.preventDefault()
						finish(false, true)
					}
				}}
			/>
		</TitleSuggestionField>
	)
}
