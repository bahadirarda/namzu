import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import './title-suggestion.css'

export const SUGGESTING_TITLE = 'Suggesting a title…'

/**
 * A name offered in a rename field the person emptied; `suggest` is given only while one is open.
 * It is asked for once per edit, stands as the
 * placeholder, and Tab writes it into the field. Where none comes the field stays blank.
 */
export function useTitleSuggestion(
	value: string,
	suggest: (() => Promise<string | null>) | undefined,
	write: (title: string) => void,
) {
	const [answer, setAnswer] = useState<{ title?: string } | 'asking'>()
	const asked = useRef(false)
	// Counts the edits, so an answer to one that ended is not offered in the next.
	const edit = useRef(0)
	const empty = value === ''
	useEffect(() => {
		if (!suggest) {
			if (!asked.current) return
			asked.current = false
			edit.current += 1
			setAnswer(undefined)
			return
		}
		if (!empty || asked.current) return
		asked.current = true
		const mine = edit.current
		setAnswer('asking')
		const settle = (title: string | null) => {
			if (edit.current === mine) setAnswer(title ? { title } : {})
		}
		// A name that did not come leaves the field blank; the app's process records why.
		suggest().then(settle, () => settle(null))
	}, [empty, suggest])
	const offered = empty && typeof answer === 'object' ? answer.title : undefined
	const hint = useId()
	return {
		placeholder: empty && answer === 'asking' ? SUGGESTING_TITLE : offered,
		describedBy: offered ? hint : undefined,
		/** True when the key took the suggestion, so the field has nothing more to do with it. */
		take(event: KeyboardEvent<HTMLInputElement>): boolean {
			if (
				!offered ||
				event.key !== 'Tab' ||
				event.shiftKey ||
				event.ctrlKey ||
				event.metaKey ||
				event.altKey ||
				event.nativeEvent.isComposing
			)
				return false
			event.preventDefault()
			event.stopPropagation()
			write(offered)
			return true
		},
		badge: offered ? (
			<span className="title-suggestion-key" id={hint} title="Tab uses this title">
				<span aria-hidden="true">Tab</span>
				<span className="sr-only">Press Tab to use the suggested title.</span>
			</span>
		) : null,
	}
}

/** The field with room for the key's mark beside it; the same elements with and without one. */
export function TitleSuggestionField({
	badge,
	children,
}: {
	badge: ReactNode
	children: ReactNode
}) {
	return (
		<span className="title-suggestion-field">
			{children}
			{badge}
		</span>
	)
}
