/** A link in a reply that leads to no file: whether Namzu is offered to find it, and what is asked. */
import { baseNameOf } from './project-refs.js'

/** The offer the file pane shows under a file that is gone. */
export interface FindOffer {
	/** The message is on its way, or the reply it started is still running. */
	busy: boolean
	ask: () => void
}

/** A page, a picture, a PDF or a video: what a person opens to look at, not to read as source. */
export const offersFinding = (path: string): boolean =>
	/\.(?:html?|svg|pdf|png|jpe?g|gif|webp|avif|mp4|m4v|mov|webm)$/i.test(path)

/** Only the file's name goes in the message, and only one that reads as a name. */
export function findFileMessage(path: string): string {
	const name = baseNameOf(path)
	const said = /^[\p{L}\p{M}\p{N} ._()-]{1,120}$/u.test(name) ? `“${name}”` : 'a file I picked'
	return `I opened a link to ${said}, but no file is there. Please find it and link to it by its full path. If it no longer exists, say so and offer to make it again.`
}
