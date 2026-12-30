import { type MutableRefObject, useEffect, useState } from 'react'
import type { ConversationView, DesktopApi } from '../shared/protocol.js'

/**
 * The box of the tab a start brings back is on screen before the conversation is read, so a person
 * can write in it while its engine starts. This names that tab once its stored words are in the box:
 * a letter typed any sooner would replace them. Sending still waits for the conversation.
 *
 * Returns '' while there is no such box: nothing is held back, the tab is a Pal's, which has its own
 * screen, or its folder is not one of the window's projects.
 */
export function useRestoreBox(input: {
	/** The pane still shows the outline in place of the restored conversation. */
	held: boolean
	/** The saved view of the tab in front. */
	saved: ConversationView | undefined
	folderKnown: boolean
	api: Pick<DesktopApi, 'draft'>
	/** The words each box of the pane holds. */
	words: MutableRefObject<Record<string, string>>
	setWords: (tab: string, words: string) => void
}): string {
	const { held, saved, folderKnown, api, words, setWords } = input
	const tab = held && saved && !saved.palId && folderKnown ? saved.id : ''
	const [read, setRead] = useState('')
	// biome-ignore lint/correctness/useExhaustiveDependencies: read once per tab; `setWords` is a fresh closure each render.
	useEffect(() => {
		if (!tab) return
		let current = true
		void api.draft(tab).then(
			(stored) => {
				if (!current) return
				// The opening may have put them there already, or newer ones.
				if (words.current[tab] === undefined) setWords(tab, stored)
				setRead(tab)
			},
			// The opening reads them too, and says why it could not.
			() => {},
		)
		return () => {
			current = false
		}
	}, [tab, api])
	return read === tab ? tab : ''
}
