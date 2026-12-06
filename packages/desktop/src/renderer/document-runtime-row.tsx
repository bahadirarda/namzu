import { LoaderCircle } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { DocumentRuntimeStatus } from '../shared/document-runtime-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import { documentRuntimeRowView } from './document-runtime-model.js'
import { Button } from './ui/button.js'

/** While a check runs, ask again this often. */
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
					if (next.state === 'checking') timer = setTimeout(ask, ASK_AGAIN_MS)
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
		setStatus({ state: 'checking' })
		void api
			?.documentRuntimeStatus?.({ recheck: true })
			.then(setStatus)
			.catch(() => undefined)
	}, [api])
	return supported ? { status, recheck } : undefined
}

/** One row of "Programs Namzu works with": the Python the app carries for documents. */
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
					{view.versions && <span className="engine-update-versions">{view.versions}</span>}
				</div>
				<p className="engine-update-status" data-tone={view.tone === 'error' ? 'error' : 'ok'}>
					{view.status}
				</p>
				{view.note && <p className="engine-update-note">{view.note}</p>}
			</div>
			<div className="engine-update-control">
				<Button
					size="sm"
					variant="outline"
					disabled={view.busy}
					aria-busy={view.busy}
					aria-label="Check Python for documents again"
					onClick={recheck}
				>
					{view.busy && (
						<LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
					)}
					{view.busy ? 'Checking…' : 'Check again'}
				</Button>
			</div>
		</li>
	)
}
