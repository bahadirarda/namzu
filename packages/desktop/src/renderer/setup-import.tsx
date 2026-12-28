/**
 * Taking over another agent program's setup: what was found, each part with a switch, and what came
 * of bringing it over. Settings, the first run and a newly added project all open the same list.
 */
import { Dialog } from '@base-ui/react/dialog'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DesktopApi } from '../shared/protocol.js'
import type {
	SetupImportItem,
	SetupImportOutcome,
	SetupKind,
	SetupSource,
} from '../shared/setup-import-protocol.js'
import { plainErrorText } from './plain-error.js'
import { Button } from './ui/button.js'
import { Switch } from './ui/switch.js'
import './setup-import.css'

type Api = Pick<DesktopApi, 'setupImport' | 'applySetupImport' | 'onEvent'>

/** The program a setup is taken from, as the person knows it. */
const sourceName = (source: SetupSource): string => (source === 'claude' ? 'Claude Code' : 'Codex')
const KIND_NAMES: Record<SetupKind, string> = {
	instructions: 'Instructions',
	mcp: 'Connectors',
	hooks: 'Hooks',
	skills: 'Skills',
	prompts: 'Prompts',
}

const keyOf = (item: SetupImportItem) => `${item.projectId ?? ''}:${item.id}`
const groupOf = (item: SetupImportItem) =>
	item.projectName ? `${sourceName(item.source)} · ${item.projectName}` : sourceName(item.source)

/** Whether anything in the list can be brought over, as opposed to only named as left behind. */
export const hasImportable = (items: readonly SetupImportItem[]) =>
	items.some((item) => item.names.length > 0)

type Found =
	| { phase: 'checking' }
	| { phase: 'failed'; reason: string }
	| { phase: 'done'; items: SetupImportItem[] }

/** What there is to bring over; asked again whenever `moved` changes or `check` is called. */
export function useSetupFound(api: Api, projectId?: string, moved = '') {
	const [found, setFound] = useState<Found>({ phase: 'checking' })
	const asked = useRef(0)
	const read = api.setupImport
	const check = useCallback(() => {
		const request = ++asked.current
		if (!read) return
		setFound({ phase: 'checking' })
		read(projectId).then(
			(items) => {
				if (asked.current === request) setFound({ phase: 'done', items })
			},
			(failure) => {
				if (asked.current === request)
					setFound({ phase: 'failed', reason: plainErrorText(failure, 'look for a setup') })
			},
		)
	}, [read, projectId])
	// biome-ignore lint/correctness/useExhaustiveDependencies: `moved` asks again.
	useEffect(() => {
		check()
		return () => {
			asked.current++
		}
	}, [check, moved])
	return { found, check }
}

function detailOf(item: SetupImportItem): string {
	if (item.kind !== 'instructions') return `Copied into ${item.target}`
	return item.scope === 'project'
		? 'Writes AGENTS.md with a line that reads this file, so there stays one file.'
		: `Writes ${item.target} with a line that reads this file.`
}

type Stage =
	| { name: 'review'; problem?: string }
	| { name: 'running' }
	| { name: 'done'; outcome: SetupImportOutcome }

export function SetupImportDialog({
	api,
	items,
	title,
	description,
	cancelLabel,
	onClose,
}: {
	api: Api
	items: readonly SetupImportItem[]
	title: string
	description: string
	cancelLabel: string
	/** `imported` is true when something was written. */
	onClose: (imported: boolean) => void
}) {
	const [off, setOff] = useState<ReadonlySet<string>>(new Set())
	const [stage, setStage] = useState<Stage>({ name: 'review' })
	const chosen = items.filter((item) => item.names.length > 0 && !off.has(keyOf(item)))
	const running = stage.name === 'running'
	const imported = stage.name === 'done' && stage.outcome.imported.length > 0
	const run = async () => {
		if (!api.applySetupImport || running) return
		setStage({ name: 'running' })
		try {
			const outcome = await api.applySetupImport(
				chosen.map((item) => ({
					id: item.id,
					names: item.names,
					...(item.projectId ? { projectId: item.projectId } : {}),
				})),
			)
			setStage({ name: 'done', outcome })
		} catch (failure) {
			setStage({ name: 'review', problem: plainErrorText(failure, 'bring this over') })
		}
	}
	const groups = [...new Set(items.map(groupOf))]
	const waiting =
		stage.name === 'done' &&
		stage.outcome.imported.some((done) => done.id === 'claude:project:hooks')
	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open && !running) onClose(imported)
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup className="dialog-popup setup-import-dialog">
						<Dialog.Title className="dialog-title">
							{stage.name === 'done' ? (imported ? 'Imported' : 'Nothing was imported') : title}
						</Dialog.Title>
						{stage.name !== 'done' && (
							<Dialog.Description className="dialog-body">{description}</Dialog.Description>
						)}
						<div className="setup-import-list">
							{stage.name === 'done' ? (
								<>
									{stage.outcome.imported.map((done) => {
										const item = items.find(
											(one) => one.id === done.id && one.projectId === done.projectId,
										)
										if (!item) return null
										return (
											<section key={keyOf(item)}>
												<p className="setup-import-name">
													{KIND_NAMES[item.kind]} from {groupOf(item)}
												</p>
												<ul>
													{done.names.map((name) => (
														<li key={name}>{name}</li>
													))}
												</ul>
											</section>
										)
									})}
									{stage.outcome.failed.length > 0 && (
										<section role="alert">
											<p className="setup-import-name">Not imported</p>
											<ul>
												{stage.outcome.failed.map((row) => (
													<li key={`${row.name}:${row.reason}`}>
														{row.name}: {row.reason}
													</li>
												))}
											</ul>
										</section>
									)}
									{waiting && (
										<p className="setup-import-detail">
											New hooks in a project do not run until you approve them in Settings, under
											Hooks.
										</p>
									)}
								</>
							) : (
								groups.map((group) => (
									<section key={group}>
										<h3 className="setup-import-group">{group}</h3>
										{items
											.filter((item) => groupOf(item) === group)
											.map((item) => {
												const key = keyOf(item)
												const label = `${KIND_NAMES[item.kind]} from ${group}`
												return (
													<div className="setup-import-row" key={key}>
														<div className="setup-import-copy">
															<p className="setup-import-name">{KIND_NAMES[item.kind]}</p>
															{item.names.length > 0 && (
																<>
																	<p className="setup-import-detail">{detailOf(item)}</p>
																	<ul>
																		{item.names.map((name) => (
																			<li key={name}>{name}</li>
																		))}
																	</ul>
																</>
															)}
															{item.leftOut.length > 0 && (
																<>
																	<p className="setup-import-detail">Left out:</p>
																	<ul className="setup-import-left">
																		{item.leftOut.map((row) => (
																			<li key={`${row.name}:${row.reason}`}>
																				{row.name}: {row.reason}
																			</li>
																		))}
																	</ul>
																</>
															)}
														</div>
														{item.names.length > 0 && (
															<Switch
																label={label}
																checked={!off.has(key)}
																disabled={running}
																onChange={(on) =>
																	setOff((current) => {
																		const next = new Set(current)
																		if (on) next.delete(key)
																		else next.add(key)
																		return next
																	})
																}
															/>
														)}
													</div>
												)
											})}
									</section>
								))
							)}
						</div>
						{stage.name === 'review' && stage.problem && (
							<p role="alert" className="setup-import-problem">
								{stage.problem}
							</p>
						)}
						<div className="dialog-actions">
							{stage.name === 'done' ? (
								<Button onClick={() => onClose(imported)}>Done</Button>
							) : (
								<>
									<Button variant="outline" disabled={running} onClick={() => onClose(false)}>
										{cancelLabel}
									</Button>
									<Button disabled={running || chosen.length === 0} onClick={() => void run()}>
										{running ? 'Importing…' : 'Import'}
									</Button>
								</>
							)}
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

const DIALOG_WORDS = {
	title: 'Choose what to import',
	description: 'Each part is listed before anything is written. Nothing you have is replaced.',
}

/** The control of the Settings row: what was found, or that there is nothing to bring over. */
export function SetupImportControl({ api }: { api: Api }) {
	const { found, check } = useSetupFound(api)
	const [open, setOpen] = useState(false)
	const items = found.phase === 'done' ? found.items : []
	if (found.phase === 'checking') return <output className="setup-import-state">Checking…</output>
	return (
		<>
			{found.phase === 'failed' ? (
				<span className="setup-import-state" role="alert">
					{found.reason}
				</span>
			) : (
				// What was only left out is still listed, with why, behind the same button.
				!hasImportable(items) && <span className="setup-import-state">Nothing to import</span>
			)}
			{items.length > 0 ? (
				<Button variant="outline" size="sm" onClick={() => setOpen(true)}>
					Import
				</Button>
			) : (
				<Button variant="outline" size="sm" onClick={check}>
					Check again
				</Button>
			)}
			{open && (
				<SetupImportDialog
					api={api}
					items={items}
					{...DIALOG_WORDS}
					cancelLabel="Cancel"
					onClose={(imported) => {
						setOpen(false)
						if (imported) check()
					}}
				/>
			)}
		</>
	)
}

/**
 * Asked once for a project that was just added: when its instructions are only in another
 * program's file, the list of what its folder holds. Otherwise nothing is shown.
 */
export function ProjectSetupOffer({
	api,
	projectId,
	onDone,
}: {
	api: Api
	projectId: string
	onDone: () => void
}) {
	const { found } = useSetupFound(api, projectId)
	const offered =
		found.phase === 'done' &&
		found.items.some((item) => item.kind === 'instructions' && item.names.length > 0)
	const nothing = found.phase === 'failed' || (found.phase === 'done' && !offered)
	useEffect(() => {
		if (nothing) onDone()
	}, [nothing, onDone])
	if (found.phase !== 'done' || !offered) return null
	return (
		<SetupImportDialog
			api={api}
			items={found.items}
			{...DIALOG_WORDS}
			cancelLabel="Not now"
			onClose={onDone}
		/>
	)
}

/** The first run's row, drawn only when there is something to bring over. */
export function FirstRunImportBand({ api, moved }: { api: Api; moved: string }) {
	const { found, check } = useSetupFound(api, undefined, moved)
	const [open, setOpen] = useState(false)
	const [last, setLast] = useState<SetupImportItem[]>([])
	// A folder added on this page is read once it has connected.
	useEffect(
		() =>
			api.onEvent?.((event) => {
				if (event.kind === 'connection' && event.project.status === 'ready') check()
			}),
		[api, check],
	)
	useEffect(() => {
		if (found.phase === 'done') setLast(found.items)
	}, [found])
	if (!hasImportable(last) && !open) return null
	const from = [...new Set(last.map((item) => sourceName(item.source)))].join(' and ')
	return (
		<section className="first-run-band" aria-label="Import">
			<h2 className="first-run-label">Import</h2>
			<div className="first-run-rows">
				<div className="first-run-row">
					<span className="first-run-copy">
						<span className="first-run-name">Bring over your setup</span>
						<span className="first-run-detail">Found a setup from {from} on this computer.</span>
					</span>
					<Button size="sm" variant="outline" onClick={() => setOpen(true)}>
						Review
					</Button>
				</div>
			</div>
			{open && (
				<SetupImportDialog
					api={api}
					items={last}
					{...DIALOG_WORDS}
					cancelLabel="Not now"
					onClose={(imported) => {
						setOpen(false)
						if (imported) check()
					}}
				/>
			)}
		</section>
	)
}
