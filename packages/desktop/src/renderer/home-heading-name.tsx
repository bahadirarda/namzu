import { useLayoutEffect, useRef, useState } from 'react'
import { displayFaceText } from './display-face.js'
import { fitTitle } from './fit-title.js'
import { measurer } from './fitted-title.js'

/** The most characters of a name the heading draws. */
const SHOWN = 40

/**
 * The project's name inside the home heading. It is drawn in the display face when every character
 * of it is in that face, and otherwise the whole name stays in the interface face (composer.css).
 * A name with no room is shortened in the text itself, so the "?" follows the ellipsis directly:
 * a CSS cut leaves the rest of a letter's room empty before it.
 */
export function HomeHeadingName({ name }: { name: string }) {
	const text = displayFaceText(name)
	const full = text ?? name
	const characters = Array.from(full)
	const capped =
		characters.length > SHOWN
			? `${characters
					.slice(0, SHOWN - 1)
					.join('')
					.trimEnd()}…`
			: full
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
			// The room CSS gives the name: the heading's width, less one em for the "?".
			const room = heading.clientWidth - Number.parseFloat(getComputedStyle(element).fontSize)
			if (live && measure && room > 0)
				setFitted({ of: capped, text: fitTitle([capped], room, measure) })
		}
		fit()
		const fonts = document.fonts
		void fonts?.ready.then(fit)
		fonts?.addEventListener?.('loadingdone', fit)
		const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(fit)
		observer?.observe(heading)
		return () => {
			live = false
			fonts?.removeEventListener?.('loadingdone', fit)
			observer?.disconnect()
		}
	}, [capped])
	const cut = shown !== full
	return (
		<>
			<span
				ref={box}
				className="home-heading-name"
				data-face={text === undefined ? 'interface' : 'display'}
				title={cut ? name : undefined}
				aria-hidden={cut || undefined}
			>
				{shown}
			</span>
			{cut && <span className="sr-only">{name}</span>}
		</>
	)
}
