import { Dialog } from '@base-ui/react/dialog'
import { useEffect, useRef, useState } from 'react'
import type { BrowserDataSummary } from '../shared/browser-data.js'
import type { DesktopApi } from '../shared/protocol.js'
import { formatBytes } from '../shared/storage-protocol.js'
import { plainErrorText } from './plain-error.js'
import { Button } from './ui/button.js'

/** Chooses what to delete from the built-in browser, saying first what goes and what stays. */
export function BrowserDataDialog({
	api,
	onClose,
	returnFocus,
}: {
	api: DesktopApi
	onClose: () => void
	returnFocus: () => HTMLElement | null
}) {
	const [summary, setSummary] = useState<BrowserDataSummary>()
	const [kinds, setKinds] = useState({ history: true, siteData: true, cache: true })
	const [pending, setPending] = useState(false)
	const [error, setError] = useState('')
	const cancel = useRef<HTMLButtonElement>(null)
	useEffect(() => {
		let live = true
		void api.browserData?.().then(
			(next) => live && setSummary(next),
			(failure) => live && setError(plainErrorText(failure, 'read the browsing data')),
		)
		return () => {
			live = false
		}
	}, [api])
	const remove = async () => {
		setPending(true)
		setError('')
		try {
			await api.clearBrowserData?.(kinds)
			onClose()
		} catch (failure) {
			setError(plainErrorText(failure, 'delete the browsing data'))
			setPending(false)
		}
	}
	const visited = summary?.history
	const choices = [
		{
			key: 'history' as const,
			label: 'Browsing history',
			detail: !visited
				? ''
				: visited.sites === 0
					? 'No sites visited.'
					: visited.sites === 1
						? `From ${visited.last}.`
						: `From ${visited.last} + ${visited.sites - 1} ${visited.sites === 2 ? 'site' : 'sites'}.`,
		},
		{
			key: 'siteData' as const,
			label: 'Cookies and site data',
			detail: !summary
				? ''
				: summary.sites === 0
					? 'No site has cookies now.'
					: `Cookies from ${summary.sites} ${summary.sites === 1 ? 'site' : 'sites'}. Where you are signed in, you will be signed out.`,
		},
		{
			key: 'cache' as const,
			label: 'Cached images and files',
			detail: summary ? `${formatBytes(summary.cacheBytes)} now.` : '',
		},
	]
	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open && !pending) onClose()
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						initialFocus={cancel}
						finalFocus={returnFocus}
						className="dialog-popup"
						data-dialog-size="confirm"
					>
						<Dialog.Title className="dialog-title">Delete browsing data</Dialog.Title>
						<Dialog.Description className="dialog-body">
							From Namzu’s own browser. This cannot be undone. Downloaded files, open tabs,
							conversations, your projects and your other browsers stay.
						</Dialog.Description>
						<div className="mt-3 flex flex-col gap-2">
							{choices.map((choice) => (
								<label key={choice.key} className="flex items-start gap-2 text-sm">
									<input
										type="checkbox"
										className="mt-0.5 size-4 accent-(--primary)"
										checked={kinds[choice.key]}
										disabled={pending}
										onChange={(event) =>
											setKinds((current) => ({ ...current, [choice.key]: event.target.checked }))
										}
									/>
									<span className="flex flex-col">
										<span>{choice.label}</span>
										<span className="text-muted-foreground">{choice.detail}</span>
									</span>
								</label>
							))}
						</div>
						{summary?.inUse && (
							<p className="mt-3 text-sm">Namzu is browsing right now. What it is using stays.</p>
						)}
						{error && (
							<p role="alert" className="mt-3 text-sm text-destructive-foreground">
								{error}
							</p>
						)}
						<div className="dialog-actions">
							<Button ref={cancel} variant="outline" disabled={pending} onClick={onClose}>
								Cancel
							</Button>
							<Button
								variant="destructive"
								disabled={pending || !summary || !(kinds.history || kinds.siteData || kinds.cache)}
								onClick={() => void remove()}
							>
								Delete data
							</Button>
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
