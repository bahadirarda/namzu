import { useRef, useState } from 'react'
import type { ScannedFolder, TrustScannedResult } from '../shared/first-run-protocol.js'
import type { DesktopApi, ProjectView } from '../shared/protocol.js'
import {
	SHOWN_FOLDERS,
	consentLine,
	foldersCapLine,
	foldersFoundLabel,
	projectsIntro,
	recentFolderPaths,
	tickedInList,
	trustButtonLabel,
} from './first-run-model.js'
import { FolderAccessDialog } from './folder-access-dialog.js'
import { FolderTrustDialog } from './folder-trust-dialog.js'
import { CheckIcon, FolderIcon, FolderOpenIcon } from './icons.js'
import { plainErrorText } from './plain-error.js'
import { relativeTimeLabel } from './time-format.js'
import { Button } from './ui/button.js'

type Scan =
	| { phase: 'idle' }
	| { phase: 'loading' }
	| { phase: 'error' }
	| { phase: 'done'; folders: ScannedFolder[] }

type Outcome = TrustScannedResult['results'][number]['status']

type Api = Pick<
	DesktopApi,
	| 'scanProjects'
	| 'trustScannedFolders'
	| 'openProject'
	| 'trustFolder'
	| 'checkFolder'
	| 'cancelFolderCheck'
	| 'openExternal'
>

const OUTCOME_TEXT: Partial<Record<Outcome, string>> = {
	failed: 'Could not add this folder.',
	review: 'Use Choose folder to look at this one first.',
}

/**
 * The projects band. Nothing is read until "Find my projects" is pressed. Ticking only selects:
 * a folder is trusted when the person presses the consent button, or answers the folder dialog.
 */
export function ProjectsBand({
	api,
	productName,
	onAdded,
}: { api: Api; productName: string; onAdded: (count: number) => void }) {
	const [scan, setScan] = useState<Scan>({ phase: 'idle' })
	const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
	const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({})
	const [trusting, setTrusting] = useState(false)
	const [problem, setProblem] = useState<string>()
	const [chosen, setChosen] = useState<ProjectView>()
	const [own, setOwn] = useState<{ path: string; name: string }[]>([])
	const finder = useRef<HTMLButtonElement>(null)
	const folders = scan.phase === 'done' ? scan.folders : []
	const shown = folders.slice(0, SHOWN_FOLDERS)
	const open = tickedInList(shown, ticked).filter((path) => outcomes[path] === undefined)

	const find = async () => {
		if (!api.scanProjects) return
		setScan({ phase: 'loading' })
		setTicked(new Set())
		setOutcomes({})
		setProblem(undefined)
		try {
			const result = await api.scanProjects()
			setScan({ phase: 'done', folders: result.folders })
		} catch {
			setScan({ phase: 'error' })
		}
	}
	const toggle = (path: string) =>
		setTicked((current) => {
			const next = new Set(current)
			if (!next.delete(path)) next.add(path)
			return next
		})
	const trust = async () => {
		if (!api.trustScannedFolders || open.length === 0) return
		setTrusting(true)
		setProblem(undefined)
		try {
			const answer = await api.trustScannedFolders(open)
			const next = { ...outcomes }
			for (const item of answer.results) next[item.path] = item.status
			setOutcomes(next)
			onAdded(
				answer.results.filter((item) => item.status === 'added' || item.status === 'already')
					.length,
			)
		} catch (failure) {
			setProblem(plainErrorText(failure, 'add these folders'))
		} finally {
			setTrusting(false)
		}
	}
	const choose = async () => {
		if (!api.openProject) return
		setProblem(undefined)
		try {
			const project = await api.openProject()
			if (!project) return
			if (project.trustCheck || project.broadFolder || project.riskySettings) setChosen(project)
			else {
				setOwn((list) => [...list, { path: project.path, name: project.name }])
				onAdded(1)
			}
		} catch (failure) {
			setProblem(plainErrorText(failure, 'add this folder'))
		}
	}
	const trustChosen = async (token: string | undefined) => {
		if (!token || !api.trustFolder) throw new Error('Choose the folder again.')
		const added = await api.trustFolder(token)
		setOwn((list) => [...list, { path: added.path, name: added.name }])
		setChosen(undefined)
		onAdded(1)
	}
	const now = Date.now()
	return (
		<section className="first-run-band" aria-label="Projects">
			<h2 className="first-run-label">Projects</h2>
			<div className="first-run-rows">
				<div className="first-run-row first-run-row-top">
					<span className="first-run-icon">
						<FolderIcon aria-hidden="true" />
					</span>
					<span className="first-run-copy">
						<span className="first-run-name">Bring in your projects</span>
						<span className="first-run-detail">{projectsIntro(productName)}</span>
					</span>
					<Button
						ref={finder}
						size="sm"
						variant="outline"
						disabled={scan.phase === 'loading' || !api.scanProjects}
						onClick={() => void find()}
					>
						{scan.phase === 'done' ? 'Search again' : 'Find my projects'}
					</Button>
				</div>
				{scan.phase === 'loading' && (
					<p className="first-run-note first-run-placeholder">Looking for your folders…</p>
				)}
				{scan.phase === 'error' && (
					<div className="first-run-row">
						<p className="first-run-note" role="alert">
							Could not look for your folders.
						</p>
						<Button size="xs" variant="outline" onClick={() => void find()}>
							Try again
						</Button>
					</div>
				)}
				{scan.phase === 'done' && folders.length === 0 && (
					<p className="first-run-note">No folders found. You can add one yourself.</p>
				)}
				{scan.phase === 'done' && folders.length > 0 && (
					<div className="first-run-found">
						<div className="first-run-found-head">
							<span>{foldersFoundLabel(folders.length)}</span>
							<span className="first-run-found-actions">
								<Button
									size="xs"
									variant="ghost-muted"
									onClick={() => setTicked(new Set(recentFolderPaths(folders, now)))}
								>
									Select recent
								</Button>
								<Button size="xs" variant="ghost-muted" onClick={() => setTicked(new Set())}>
									Clear
								</Button>
							</span>
						</div>
						<ul className="first-run-found-list">
							{shown.map((folder) => {
								const outcome = outcomes[folder.path]
								const done = outcome === 'added' || outcome === 'already'
								return (
									<li key={folder.path} className="first-run-folder">
										{done ? (
											<span className="first-run-check-mark" aria-hidden="true">
												<CheckIcon />
											</span>
										) : (
											<input
												type="checkbox"
												className="first-run-checkbox"
												checked={ticked.has(folder.path)}
												disabled={trusting}
												aria-label={`Select ${folder.name}`}
												onChange={() => toggle(folder.path)}
											/>
										)}
										<span className="first-run-copy">
											<span className="first-run-name">{folder.name}</span>
											<span className="first-run-detail" title={folder.path}>
												{folder.display} · {folder.remote ?? 'no git remote'}
											</span>
											{outcome && OUTCOME_TEXT[outcome] && (
												<span className="first-run-problem">{OUTCOME_TEXT[outcome]}</span>
											)}
										</span>
										<span className="first-run-when">
											{done ? 'Added' : relativeTimeLabel(folder.lastUsedAt, now)}
										</span>
									</li>
								)
							})}
						</ul>
						{foldersCapLine(folders.length) && (
							<p className="first-run-note">{foldersCapLine(folders.length)}</p>
						)}
					</div>
				)}
				{open.length > 0 && (
					<div className="first-run-consent">
						<p className="first-run-note">{consentLine(productName)}</p>
						<Button size="sm" variant="outline" disabled={trusting} onClick={() => void trust()}>
							{trustButtonLabel(open.length)}
						</Button>
					</div>
				)}
				<div className="first-run-row">
					<span className="first-run-icon">
						<FolderOpenIcon aria-hidden="true" />
					</span>
					<span className="first-run-name">Add a folder yourself</span>
					<Button size="xs" variant="outline" onClick={() => void choose()}>
						Choose folder
					</Button>
				</div>
				{own.map(({ path, name }) => (
					<div className="first-run-row" key={path}>
						<span className="first-run-icon first-run-check-mark">
							<CheckIcon aria-hidden="true" />
						</span>
						<span className="first-run-name">{name}</span>
						<span className="first-run-when">Added</span>
					</div>
				))}
				{problem && (
					<p className="first-run-problem" role="alert">
						{problem}
					</p>
				)}
			</div>
			{chosen?.trustCheck && (
				<FolderTrustDialog
					key={`first-run-trust:${chosen.trustCheck.token}`}
					name={chosen.name}
					path={chosen.path}
					token={chosen.trustCheck.token}
					check={(token) =>
						api.checkFolder ? api.checkFolder(token) : Promise.reject(new Error('Restart the app.'))
					}
					openGuide={
						api.openExternal
							? (url) => void api.openExternal?.(url).catch(() => undefined)
							: undefined
					}
					onTrust={() => trustChosen(chosen.trustCheck?.token)}
					onCancel={(again) => {
						const token = chosen.trustCheck?.token
						setChosen(undefined)
						if (token) void api.cancelFolderCheck?.(token)?.catch(() => undefined)
						if (again) void choose()
					}}
					returnFocus={() => finder.current}
				/>
			)}
			{chosen && !chosen.trustCheck && (
				<FolderAccessDialog
					key={`first-run-access:${chosen.path}`}
					name={chosen.name}
					path={chosen.path}
					broad={chosen.broadFolder?.kind}
					risky={chosen.riskySettings?.found}
					details={chosen.riskySettings?.details}
					incomplete={chosen.riskySettings?.incomplete}
					onClose={() => setChosen(undefined)}
					returnFocus={() => finder.current}
					onCancel={() => {
						const again = Boolean(chosen.broadFolder)
						setChosen(undefined)
						if (again) void choose()
					}}
					onConfirm={() => trustChosen(chosen.broadFolder?.token ?? chosen.riskySettings?.token)}
				/>
			)}
		</section>
	)
}
