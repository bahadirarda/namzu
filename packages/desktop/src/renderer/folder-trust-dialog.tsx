import { useEffect, useRef, useState } from 'react'
import type { FolderCheckView } from '../shared/protocol.js'
import { FOLDER_TRUST_GUIDE_URL, FolderAccessDialog } from './folder-access-dialog.js'

/**
 * The trust question for a folder that was just picked. It is on screen before anything is known
 * about the folder: it asks main what the folder would start by itself (`check`, which reads files
 * and runs nothing) and shows "Checking this folder…" until the answer comes. Trust stays off until
 * then; a check that failed is said plainly and Trust is possible with that warning.
 */

export type FolderCheckResult =
	| { state: 'checking' }
	| { state: 'done' | 'failed'; view: FolderCheckView }

/** The state the dialog shows for what the check has answered so far. */
export function folderCheckResult(
	view: FolderCheckView | undefined,
	rejected: boolean,
): FolderCheckResult {
	if (rejected) return { state: 'failed', view: { found: [], failed: true } }
	if (!view) return { state: 'checking' }
	return { state: view.failed ? 'failed' : 'done', view }
}

/**
 * What main has answered about the folder `token` names, asked once for each token. `check` may be a
 * new function at every redraw of the window: asking again for that would start a new check each
 * time and drop the one on its way.
 */
export function useFolderCheck(
	token: string,
	check: (token: string) => Promise<FolderCheckView>,
): FolderCheckResult {
	const latest = useRef(check)
	latest.current = check
	const [answer, setAnswer] = useState<{
		token?: string
		view?: FolderCheckView
		rejected: boolean
	}>({ rejected: false })
	useEffect(() => {
		let current = true
		latest.current(token).then(
			(view) => current && setAnswer({ token, view, rejected: false }),
			() => current && setAnswer({ token, rejected: true }),
		)
		return () => {
			current = false
		}
	}, [token])
	// An answer about another folder is no answer about this one.
	return answer.token === token
		? folderCheckResult(answer.view, answer.rejected)
		: { state: 'checking' }
}

export function FolderTrustDialog({
	name,
	path,
	token,
	check,
	onTrust,
	onCancel,
	openGuide,
	returnFocus,
}: {
	name: string
	path: string
	token: string
	check: (token: string) => Promise<FolderCheckView>
	onTrust: () => Promise<void>
	/** The person gave up: the check is stopped and the folder is forgotten. `chooseAgain` when the dialog offered another folder (a broad one). */
	onCancel: (chooseAgain: boolean) => void
	openGuide?: (url: string) => void
	returnFocus: () => HTMLElement | null
}) {
	const result = useFolderCheck(token, check)
	const view = result.state === 'checking' ? undefined : result.view
	return (
		<FolderAccessDialog
			name={name}
			path={path}
			broad={view?.broadFolder}
			risky={view?.found}
			details={view?.details}
			incomplete={view?.incomplete}
			check={result.state}
			onGuide={openGuide ? () => openGuide(FOLDER_TRUST_GUIDE_URL) : undefined}
			onConfirm={onTrust}
			onCancel={() => onCancel(Boolean(view?.broadFolder))}
			onClose={() => onCancel(false)}
			returnFocus={returnFocus}
		/>
	)
}
