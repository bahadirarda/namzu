import { useEffect, useState } from 'react'
import type { DesktopApi } from '../shared/protocol.js'
import { productName as readProductName } from './brand.js'
import { computerLine, startEnabled } from './first-run-model.js'
import { ModelsBand } from './first-run-models.js'
import { ProjectsBand } from './first-run-projects.js'
import { FirstRunImportBand } from './setup-import.js'
import { Button } from './ui/button.js'
import { useDecisionModel } from './use-decision-model.js'
import { useProviderConnections } from './use-provider-connections.js'
import './first-run.css'

/**
 * The first thing a new profile sees: one page with the models and the projects.
 * Start needs a model that is ready; Skip is always there and lands on the normal welcome. Nothing
 * on the page trusts a folder by itself.
 */
export function FirstRunPage({ api, onDone }: { api: DesktopApi; onDone: () => void }) {
	const name = readProductName()
	const connections = useProviderConnections(api, true)
	const decision = useDecisionModel(api)
	const [computer, setComputer] = useState<string>()
	const [saving, setSaving] = useState(false)
	const [problem, setProblem] = useState<string>()
	// Folders added on this page may hold a setup of their own, which the import row then lists.
	const [added, setAdded] = useState(0)
	useEffect(() => {
		let live = true
		void api
			.humanComputer?.()
			.then((view) => live && setComputer(view.name))
			.catch(() => undefined)
		return () => {
			live = false
		}
	}, [api])
	const ready = startEnabled(connections.rows)
	const finish = async (outcome: 'started' | 'skipped') => {
		setSaving(true)
		setProblem(undefined)
		try {
			await api.finishFirstRun?.(outcome)
			onDone()
		} catch {
			setProblem('Could not save your choice. Try again.')
			setSaving(false)
		}
	}
	return (
		<div className="first-run">
			<div className="first-run-drag" />
			<div className="first-run-scroll">
				<main className="first-run-column">
					<h1 className="first-run-title">Welcome to {name}</h1>
					<p className="first-run-subtitle">
						{computer?.trim() ? (
							<>
								Setting up <span className="first-run-computer">{computer.trim()}</span>.
							</>
						) : (
							computerLine(undefined)
						)}
					</p>
					<ModelsBand connections={connections} productName={name} decision={decision.view} />
					<ProjectsBand
						api={api}
						productName={name}
						onAdded={(count) => setAdded((before) => before + count)}
					/>
					<FirstRunImportBand api={api} moved={String(added)} />
				</main>
			</div>
			<footer className="first-run-footer">
				<div className="first-run-footer-inner">
					<p className="first-run-footnote" role={problem ? 'alert' : undefined}>
						{problem ??
							(ready ? 'Keys and sign-ins stay on this computer.' : 'Connect a model to start.')}
					</p>
					<Button variant="ghost-muted" disabled={saving} onClick={() => void finish('skipped')}>
						Skip
					</Button>
					<Button disabled={saving || !ready} onClick={() => void finish('started')}>
						Start
					</Button>
				</div>
			</footer>
		</div>
	)
}
