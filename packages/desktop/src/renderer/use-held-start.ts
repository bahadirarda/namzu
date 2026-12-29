import { useEffect, useMemo, useRef } from 'react'

/**
 * A Start pressed before this PC has answered what a Pal's computer needs. It is carried out when
 * the answer arrives, unless the person said "Not now" for that Pal meanwhile, or is no longer on
 * what they pressed it on: the answer can take many seconds, and a start, or the jump to the Pal's
 * page that setup needs, must not follow them there.
 */
export function useHeldStart<Pal extends { id: string }>(input: {
	/** The answer is still to come. */
	pending: boolean
	/** Names what is on screen; a held Start is dropped when it changes. */
	shown: string
	pals: readonly Pal[]
	start: (target: Pal) => void
}) {
	const { pending, shown, pals } = input
	const held = useRef<string | undefined>(undefined)
	const start = useRef(input.start)
	start.current = input.start
	// Before the effect that starts: an answer and a move in one render drop it.
	useEffect(() => {
		void shown
		held.current = undefined
	}, [shown])
	useEffect(() => {
		const id = held.current
		if (pending || !id) return
		held.current = undefined
		const target = pals.find((item) => item.id === id)
		if (target) start.current(target)
	}, [pending, pals])
	return useMemo(
		() => ({
			hold: (palId: string) => {
				held.current = palId
			},
			drop: (palId: string) => {
				if (held.current === palId) held.current = undefined
			},
		}),
		[],
	)
}
