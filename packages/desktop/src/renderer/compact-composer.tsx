import { type ReactNode, useEffect, useRef, useState } from 'react'

import { ArrowUpIcon } from './icons.js'
import { Button } from './ui/button.js'
import { useUnsavedWork } from './unsaved-work.js'

/** What stands unsent in a box that the app closed itself, by the thread it was for. */
const kept = new Map<string, string>()

/** The person closed the box: what was in it goes with it. */
export function forgetDraft(key: string): void {
	kept.delete(key)
}

/**
 * The small message box that side panels share: one growing text field and a send arrow, with the
 * main composer's keys (Enter sends, Shift+Enter breaks the line).
 */
export function CompactComposer({
	placeholder,
	label,
	disabled,
	disabledReason,
	maxLength = 16_000,
	onSend,
	notice,
	autoFocus,
	keep,
}: {
	/** Names this box, so what is unsent in it outlives a close that was not the person's. */
	keep?: string
	placeholder: string
	label: string
	disabled?: boolean
	disabledReason?: string
	maxLength?: number
	/** Resolves when the message was taken; the box clears then and keeps the text when it throws. */
	onSend: (text: string) => Promise<void> | void
	notice?: ReactNode
	autoFocus?: boolean
}) {
	const [draft, setDraft] = useState(() => (keep && kept.get(keep)) || '')
	useEffect(() => {
		if (!keep) return
		if (draft) kept.set(keep, draft)
		else kept.delete(keep)
	}, [keep, draft])
	const [failure, setFailure] = useState('')
	const [pending, setPending] = useState(false)
	const sending = useRef(false)
	// What is written here lives only in this box, until the message is taken.
	useUnsavedWork(pending || draft.trim() !== '', 'A message being written to an agent')
	const send = async () => {
		const text = draft.trim()
		if (!text || disabled || sending.current) return
		sending.current = true
		setPending(true)
		setFailure('')
		// The box lets go at once; a message that was not taken comes back into it.
		setDraft('')
		try {
			await onSend(text)
		} catch (error) {
			setDraft((typed) => typed || text)
			setFailure(error instanceof Error ? error.message : 'Could not send the message.')
		} finally {
			sending.current = false
			setPending(false)
		}
	}
	return (
		<form
			className="compact-composer"
			onSubmit={(event) => {
				event.preventDefault()
				void send()
			}}
		>
			{notice}
			{failure && <p role="alert">{failure}</p>}
			<div className="compact-composer-box">
				<textarea
					aria-label={label}
					placeholder={placeholder}
					title={disabled ? disabledReason : undefined}
					rows={1}
					maxLength={maxLength}
					value={draft}
					disabled={disabled}
					// biome-ignore lint/a11y/noAutofocus: the person just opened this box to write in it.
					autoFocus={autoFocus}
					onChange={(event) => setDraft(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
							event.preventDefault()
							void send()
						}
					}}
				/>
				<Button
					type="submit"
					size="icon-xs"
					aria-label="Send"
					title={disabled ? disabledReason : undefined}
					disabled={disabled || !draft.trim()}
				>
					<ArrowUpIcon aria-hidden="true" />
				</Button>
			</div>
		</form>
	)
}
