import { useEffect, useRef, useState } from 'react'
import type { TerminalSelectionPlace, TerminalSession } from './terminal-session.js'
import { Button } from './ui/button.js'

/**
 * "Add to message" beside what is selected in a terminal. Pressing it hands the words on to be
 * added to the message; it sends nothing, and nothing goes to the program in the terminal.
 */
export function TerminalSelectionOffer({
	session,
	onAdd,
}: {
	session: TerminalSession
	/** Answers whether the words went into the message. */
	onAdd: (text: string) => boolean
}) {
	const [offer, setOffer] = useState<TerminalSelectionPlace>()
	const [said, setSaid] = useState('')
	const anchor = useRef<HTMLSpanElement>(null)
	useEffect(() => {
		const frame = anchor.current?.parentElement
		if (!frame) return
		// While the pointer is down the selection is still being made.
		let pressed = false
		const read = () => {
			const next = pressed ? undefined : session.selectionPlace(frame)
			setOffer((held) =>
				held?.text === next?.text && held?.top === next?.top && held?.left === next?.left
					? held
					: next,
			)
		}
		const down = (event: PointerEvent) => {
			if ((event.target as Element).closest('.terminal-selection-offer')) return
			setSaid('')
			pressed = true
			read()
		}
		const up = () => {
			if (!pressed) return
			pressed = false
			setTimeout(read)
		}
		const stop = session.onSelection(read)
		frame.addEventListener('pointerdown', down, true)
		window.addEventListener('pointerup', up, true)
		window.addEventListener('pointercancel', up, true)
		read()
		return () => {
			stop()
			frame.removeEventListener('pointerdown', down, true)
			window.removeEventListener('pointerup', up, true)
			window.removeEventListener('pointercancel', up, true)
		}
	}, [session])
	return (
		<>
			<span ref={anchor} hidden />
			<output className="sr-only" aria-live="polite">
				{said}
			</output>
			{offer && (
				<div className="terminal-selection-offer" style={{ top: offer.top, left: offer.left }}>
					<Button
						type="button"
						variant="outline"
						size="sm"
						// The press must not take the keyboard or the selection it is about.
						onMouseDown={(event) => event.preventDefault()}
						onClick={() => {
							if (!onAdd(offer.text)) return
							setSaid('Added terminal output to the message.')
							session.clearSelection()
						}}
					>
						Add to message
					</Button>
				</div>
			)}
		</>
	)
}
