import { LoaderCircle } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { DocumentRuntimeStatus } from '../shared/document-runtime-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import {
	checkingStatus,
	documentRuntimeRowView,
	statusMayChange,
} from './document-runtime-model.js'
import { Button } from './ui/button.js'

/** While the status can still change (a check, or a download), ask again this often. */
const ASK_AGAIN_MS = 1500

export function useDocumentRuntime(api: DesktopApi | undefined):
	| {
			status: DocumentRuntimeStatus | undefined
			recheck: () => void
	  }
	| undefined {
	const [status, setStatus] = useState<DocumentRuntimeStatus | undefined>(undefined)
	const supported = Boolean(api?.documentRuntimeStatus)
	useEffect(() => {
		if (!api?.documentRuntimeStatus) return
		let live = true
		let timer: ReturnType<typeof setTimeout> | undefined
		const ask = () => {
			void api
				.documentRuntimeStatus?.()
				.then((next) => {
					if (!live) return
					setStatus(next)
					if (statusMayChange(next)) timer = setTimeout(ask, ASK_AGAIN_MS)
				})
				.catch(() => undefined)
		}
		ask()
		return () => {
			live = false
			if (timer) clearTimeout(timer)
		}
	}, [api])
	const recheck = useCallback(() => {
		setStatus(checkingStatus)
		void api
			?.documentRuntimeStatus?.({ recheck: true })
			.then(setStatus)
			.catch(() => undefined)
	}, [api])
	return supported ? { status, recheck } : undefined
}

/** One row of "Programs Namzu works with": Namzu's Python. */
export function DocumentRuntimeRow({
	status,
	recheck,
}: {
	status: DocumentRuntimeStatus | undefined
	recheck: () => void
}) {
	const view = documentRuntimeRowView(status)
	return (
		<li id="setting-document-runtime" data-tone={view.tone}>
			<div className="engine-update-copy">
				<div className="engine-update-heading">
					<h4>{view.title}</h4>
				</div>
				<p className="engine-update-note">{view.description}</p>
				<p className="engine-update-status" data-tone={view.tone === 'error' ? 'error' : 'ok'}>
					{view.status}
				</p>
				{view.note && (
					<p className="engine-update-note" data-tone={view.noteTone}>
						{view.note}
					</p>
				)}
			</div>
			<div className="engine-update-control">
				<Button
					size="sm"
					variant="outline"
					disabled={view.busy}
					aria-busy={view.busy}
					aria-label="Check Python"
					onClick={recheck}
				>
					{view.busy && (
						<LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
					)}
					{view.busy ? (view.busyLabel ?? 'Checking…') : view.buttonLabel}
				</Button>
			</div>
		</li>
	)
}
