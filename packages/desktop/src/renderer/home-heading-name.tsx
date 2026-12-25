import { useLayoutEffect, useRef, useState } from 'react'
import { fitTitle } from './fit-title.js'
import { measurer } from './fitted-title.js'
import { subscribeInterfaceFont } from './interface-font.js'
import { serifFaceCovers } from './serif-face.js'

/** The most letters of a name the heading draws, the ellipsis counted. */
const SHOWN = 40

const segmenter = new Intl.Segmenter()
const letters = (text: string) => Array.from(segmenter.segment(text)).length

/** A name as the heading holds it before it is fitted to the room: whole, or cut at 40 letters. */
export function headingName(name: string): string {
	const full = name.normalize('NFC')
	return letters(full) > SHOWN ? fitTitle([full], SHOWN, letters) : full
}

/**
 * The project's name at the end of the home heading, with the words that follow it. The heading is
 * set in the serif face; a name with a character that face lacks is drawn whole in the interface
 * face. The name and what follows it never part, so where the sentence needs a second line both move
 * there. A name with no room is shortened in the text itself, so the "?" follows the ellipsis
 * directly: a CSS cut leaves the rest of a letter's room empty before it.
 */
export function HomeHeadingName({ name, after }: { name: string; after: string }) {
	const full = name.normalize('NFC')
	const serif = serifFaceCovers(full)
	const capped = headingName(name)
	const box = useRef<HTMLSpanElement>(null)
	const [fitted, setFitted] = useState<{ of: string; text: string }>()
	const shown = fitted?.of === capped ? fitted.text : capped
	useLayoutEffect(() => {
		const element = box.current
		const heading = element?.closest('h1')
		if (!element || !heading) return
		let live = true
		const fit = () => {
			const measure = measurer(element)
			// The room on a line of its own: the heading's width, less what follows the name.
			const tail = after ? (measurer(heading)?.(after) ?? 0) : 0
			const room = heading.clientWidth - tail - 1
			if (live && measure && room > 0)
				setFitted({ of: capped, text: fitTitle([capped], room, measure) })
		}
		fit()
		const fonts = document.fonts
		void fonts?.ready.then(fit)
		fonts?.addEventListener?.('loadingdone', fit)
		const unsubscribe = subscribeInterfaceFont(fit)
		const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(fit)
		observer?.observe(heading)
		return () => {
			live = false
			unsubscribe()
			fonts?.removeEventListener?.('loadingdone', fit)
			observer?.disconnect()
		}
	}, [capped, after])
	const cut = shown !== full
	return (
		<span className="home-heading-tail">
			<span
				ref={box}
				className="home-heading-name"
				data-face={serif ? 'serif' : 'interface'}
				title={cut ? name : undefined}
				aria-hidden={cut || undefined}
			>
				{shown}
			</span>
			{cut && <span className="sr-only">{name}</span>}
			{after}
		</span>
	)
}
