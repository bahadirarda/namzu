/**
 * Changes of an added folder name files inside that folder, while a comment or a line added to the
 * message has to name the file the whole way, or the agent would look for it in the project's own
 * folder. This turns one into the other at the pane's edge.
 */
import { type ContextType, useCallback, useContext, useMemo } from 'react'
import { LineFeedback, type ReferenceJump } from '../line-feedback.js'
import type { LineReference } from '../line-reference.js'

const WHOLE = /^(?:\/|[A-Za-z]:\/)/

/** The line feedback as Changes reads it; `folder` is the added folder shown, if one is. */
export function useFolderFeedback(folder: string | undefined): ContextType<typeof LineFeedback> {
	const outer = useContext(LineFeedback)
	const whole = useCallback(
		(reference: LineReference): LineReference =>
			!folder || WHOLE.test(reference.path)
				? reference
				: { ...reference, path: `${folder}/${reference.path}` },
		[folder],
	)
	// Kept steady: a line's selection is cleared when the function that reports it changes.
	const outerSelect = outer?.select
	const select = useCallback(
		(id: string, reference?: LineReference) => outerSelect?.(id, reference && whole(reference)),
		[outerSelect, whole],
	)
	// Kept steady too: a jump is followed once each time it changes.
	const outerJump = outer?.jump
	const jump = useMemo(
		(): ReferenceJump | undefined =>
			folder && outerJump?.reference.path.startsWith(`${folder}/`)
				? {
						...outerJump,
						reference: {
							...outerJump.reference,
							path: outerJump.reference.path.slice(folder.length + 1),
						},
					}
				: undefined,
		[folder, outerJump],
	)
	if (!outer || !folder) return outer
	const here = (reference: LineReference) => reference.path.startsWith(`${folder}/`)
	const short = (reference: LineReference): LineReference => ({
		...reference,
		path: reference.path.slice(folder.length + 1),
	})
	const { comments } = outer
	return {
		...outer,
		select,
		jump,
		comments: comments && {
			...comments,
			list: comments.list.filter(here).map(short),
			writing: comments.writing && here(comments.writing) ? short(comments.writing) : undefined,
			start: (reference) => comments.start(whole(reference)),
			remove: (reference) => comments.remove(whole(reference)),
			open: (reference) => comments.open(whole(reference)),
		},
	}
}
