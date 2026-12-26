import { LoaderCircle } from 'lucide-react'
import { useId, useState } from 'react'
import type { EngineUpdateId } from '../shared/engine-update-protocol.js'
import { BundledProgramRows, useBundledPrograms } from './bundled-programs-row.js'
import { DocumentRuntimeRow, useDocumentRuntime } from './document-runtime-row.js'
import { EngineInstallDetails } from './engine-install-details.js'
import { type ExternalEngine, setupPlatform } from './engine-setup.js'
import { useSignedOutEngines } from './engine-sign-in.js'
import { type EngineRowContext, engineCheckNote, engineRowView } from './engine-updates-model.js'
import { DownloadIcon } from './icons.js'
import { Button } from './ui/button.js'
import { useEngineUpdates } from './use-engine-updates.js'
import './engine-updates.css'

/** Where an update's terminal tab goes: the pane Settings is open in. */
export interface EngineUpdateTarget {
	groupId: string
	projectId?: string
	/**
	 * The person asked to watch an update: bring its terminal tab to the front. An update never
	 * takes the person out of Settings by itself; its progress shows on the row.
	 */
	onShowOutput?: (tabId: string) => void
	/** Opens the engine's own sign-in in a terminal tab, already running, for a signed-out engine. */
	onSignIn?: (engine: ExternalEngine) => void
}

interface Refusal {
	reason: string
}

/**
 * The three programs Namzu works beside: the two external engines and a standalone Namzu CLI. An
 * update runs only on a click, in a terminal tab the person can watch.
 */
export function EngineUpdateRows({ target }: { target?: EngineUpdateTarget }) {
	const engines = useEngineUpdates()
	const signedOut = useSignedOutEngines()
	const heading = useId()
	const [refused, setRefused] = useState<Partial<Record<EngineUpdateId, Refusal>>>({})
	const documents = useDocumentRuntime(typeof window === 'undefined' ? undefined : window.namzu)
	const carried = useBundledPrograms(typeof window === 'undefined' ? undefined : window.namzu)
	const platform = setupPlatform(typeof navigator === 'undefined' ? '' : navigator.userAgent)
	if (!engines || engines.state.items.length === 0) return null
	const now = Date.now()
	const rowContext = (id: EngineUpdateId): EngineRowContext => ({
		signedOut: signedOut.has(id),
		...(engines.state.checkFailure ? { failure: engines.state.checkFailure } : {}),
		...(engines.state.checkedAt === undefined ? {} : { checkedAt: engines.state.checkedAt }),
		now,
	})
	const checkNote = engineCheckNote(engines.state, now)
	const serverSide =
		engines.state.checkFailure !== undefined && engines.state.checkFailure.kind !== 'network'
	const runInstall = async (id: EngineUpdateId) => {
		if (id === 'namzu-cli') return
		setRefused((all) => ({ ...all, [id]: undefined }))
		const result = await engines.install(id)
		if (!result.ok) setRefused((all) => ({ ...all, [id]: { reason: result.reason } }))
	}
	const run = async (id: EngineUpdateId) => {
		if (!target) return
		setRefused((all) => ({ ...all, [id]: undefined }))
		const result = await engines.update(id, {
			groupId: target.groupId,
			projectId: target.projectId,
		})
		if (!result.ok) setRefused((all) => ({ ...all, [id]: { reason: result.reason } }))
	}
	return (
		<section className="engine-updates" aria-labelledby={heading}>
			<h3 id={heading} className="settings-subtitle">
				Programs Namzu works with
			</h3>
			{checkNote && (
				<p
					className="engine-update-note"
					{...(serverSide ? { 'data-server-error': '' } : { 'data-unreachable': '' })}
				>
					{checkNote}
				</p>
			)}
			<ul>
				{engines.state.items.map((item) => {
					const view = engineRowView(item, rowContext(item.id))
					const refusal = refused[item.id]
					return (
						<li key={item.id} id={`setting-engine-${item.id}`} data-tone={view.tone}>
							<div className="engine-update-copy">
								<div className="engine-update-heading">
									<h4>{view.title}</h4>
									{view.versions && <span className="engine-update-versions">{view.versions}</span>}
								</div>
								<p className="engine-update-status" data-tone={view.tone}>
									{view.status}
								</p>
								{view.note && <p className="engine-update-note">{view.note}</p>}
								{(view.action === 'update' || view.action === 'retry') && (
									<p className="engine-update-command">
										{item.tabId
											? 'The update runs in a terminal tab you can watch.'
											: 'The update runs in the background.'}
									</p>
								)}
								{view.busy && item.tabId && target?.onShowOutput && (
									<p className="engine-update-command">
										<button
											type="button"
											className="engine-update-link"
											onClick={() => item.tabId && target.onShowOutput?.(item.tabId)}
										>
											Show terminal output
										</button>
									</p>
								)}
								{item.missing && !view.busy && item.id !== 'namzu-cli' && (
									<p className="engine-update-command">
										<EngineInstallDetails engine={item.id} platform={platform} />
									</p>
								)}
								{refusal && (
									<p role="alert" className="engine-update-refusal">
										{refusal.reason}
									</p>
								)}
							</div>
							<div className="engine-update-control">
								{view.action === 'install' && (
									<Button
										size="sm"
										variant="outline"
										aria-label={`Install ${item.name}`}
										onClick={() => void runInstall(item.id)}
									>
										<DownloadIcon aria-hidden="true" />
										{item.error ? 'Try again' : 'Install'}
									</Button>
								)}
								{item.missing && !view.busy && (
									<Button
										size="sm"
										variant="outline"
										disabled={engines.state.checking}
										aria-label={`Check again for ${item.name}`}
										title="Looks for the program on this computer"
										onClick={() => engines.check()}
									>
										{engines.state.checking ? 'Checking…' : 'Check again'}
									</Button>
								)}
								{view.signedOut && item.id !== 'namzu-cli' && target?.onSignIn && (
									<Button
										size="sm"
										variant="outline"
										aria-label={`Sign in to ${item.name}`}
										onClick={() => item.id !== 'namzu-cli' && target.onSignIn?.(item.id)}
									>
										Sign in
									</Button>
								)}
								{view.busy && (
									<Button size="sm" variant="outline" disabled aria-busy="true">
										<LoaderCircle
											aria-hidden="true"
											className="animate-spin motion-reduce:animate-none"
										/>
										{item.installing ? 'Installing…' : 'Updating…'}
									</Button>
								)}
								{(view.action === 'update' || view.action === 'retry') && (
									<Button
										size="sm"
										variant="outline"
										disabled={!target}
										aria-label={`${view.action === 'retry' ? 'Try again' : 'Update'} ${item.name}`}
										onClick={() => void run(item.id)}
									>
										<DownloadIcon aria-hidden="true" />
										{view.action === 'retry' ? 'Try again' : 'Update'}
									</Button>
								)}
							</div>
						</li>
					)
				})}
				{documents && <DocumentRuntimeRow status={documents.status} recheck={documents.recheck} />}
				<BundledProgramRows programs={carried} />
			</ul>
		</section>
	)
}
