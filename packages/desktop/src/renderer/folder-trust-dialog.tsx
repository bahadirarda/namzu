import { useEffect, useState } from 'react'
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
	const [answer, setAnswer] = useState<{ view?: FolderCheckView; rejected: boolean }>({
		rejected: false,
	})
	useEffect(() => {
		let current = true
		check(token).then(
			(view) => current && setAnswer({ view, rejected: false }),
			() => current && setAnswer({ rejected: true }),
		)
		return () => {
			current = false
		}
	}, [check, token])
	const result = folderCheckResult(answer.view, answer.rejected)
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
