import { Dialog } from '@base-ui/react/dialog'
import { useEffect, useRef, useState } from 'react'
import {
	type CommitOutcomeView,
	type CommitPreviewView,
	type CommitRequestView,
	PR_BODY_MAX,
	PR_TITLE_MAX,
	type PrOutcomeView,
	type PrPreviewView,
	type PrRequestView,
} from '../shared/commit-protocol.js'
import { prDialogModel } from './commit-model.js'
import { plainErrorText } from './plain-error.js'
import { Button } from './ui/button.js'
import './commit-dialog.css'
import './dialog.css'

type Preview = Extract<PrPreviewView, { ok: true }>

type Stage =
	| { name: 'loading' }
	| { name: 'ready'; preview: Preview; local: CommitPreviewView | null }
	| { name: 'failed'; error: string }
	| { name: 'done'; number?: number; url?: string; branch: string }

/**
 * Creates the pull request of the conversation's branch. Nothing is committed, pushed or sent until
 * the person presses one of the buttons, and each says what it does first. A title or description
 * left blank is written at that moment from the branch's commits and changes.
 */
export function CreatePrDialog({
	load,
	loadLocal,
	commit,
	create,
	open,
	draftByDefault,
	onClose,
	returnFocus,
}: {
	load: () => Promise<PrPreviewView | null>
	/** What could be committed first. */
	loadLocal: () => Promise<CommitPreviewView | null>
	commit: (request: CommitRequestView) => Promise<CommitOutcomeView>
	create: (request: PrRequestView) => Promise<PrOutcomeView>
	open: (url: string) => void
	draftByDefault: boolean
	onClose: () => void
	returnFocus: () => HTMLElement | null
}) {
	const [stage, setStage] = useState<Stage>({ name: 'loading' })
	const [title, setTitle] = useState('')
	const [body, setBody] = useState('')
	const [include, setInclude] = useState(false)
	const [phase, setPhase] = useState<'' | 'committing' | 'creating'>('')
	const [error, setError] = useState('')
	const [committed, setCommitted] = useState<{ hash: string; subject: string }>()
	const mounted = useRef(true)
	const inFlight = useRef(false)
	const loaders = useRef({ load, loadLocal })
	loaders.current = { load, loadLocal }
	const read = async (): Promise<Stage> => {
		try {
			const [preview, local] = await Promise.all([
				loaders.current.load(),
				// Without it there is only nothing to include.
				loaders.current
					.loadLocal()
					.catch(() => null),
			])
			if (!preview)
				return { name: 'failed', error: 'This engine cannot create a pull request from here.' }
			return preview.ok
				? { name: 'ready', preview, local }
				: { name: 'failed', error: preview.reason }
		} catch (failure) {
			return { name: 'failed', error: plainErrorText(failure, 'check the branch') }
		}
	}
	const readRef = useRef(read)
	readRef.current = read
	const look = () => {
		setError('')
		setStage({ name: 'loading' })
		void readRef.current().then((next) => {
			if (mounted.current) setStage(next)
		})
	}
	const lookRef = useRef(look)
	lookRef.current = look
	useEffect(() => {
		mounted.current = true
		lookRef.current()
		return () => {
			mounted.current = false
		}
	}, [])
	const ready = stage.name === 'ready' ? stage : undefined
	const preview = ready?.preview
	const model = preview ? prDialogModel(preview, ready?.local, include) : undefined
	const localCount = (ready?.local?.files.length ?? 0) + (ready?.local?.others?.length ?? 0)
	const pending = phase !== ''
	const press = async (draft: boolean, web: boolean) => {
		if (!ready || !model || model.reason || inFlight.current) return
		const { preview: shown, local } = ready
		inFlight.current = true
		setError('')
		let madeCommit = false
		try {
			if (model.paths.length > 0 && local) {
				setPhase('committing')
				const outcome = await commit({
					paths: model.paths,
					message: local.writesMessage ? '' : local.suggestedMessage,
					fingerprints: Object.fromEntries(
						[...local.files, ...(local.others ?? [])]
							.filter((file) => model.paths.includes(file.path))
							.map((file) => [file.path, file.fingerprint]),
					),
					...(local.head ? { head: local.head } : {}),
				})
				if (!mounted.current) return
				if (!outcome.ok) {
					setError(outcome.reason)
					return
				}
				madeCommit = true
				setCommitted({ hash: outcome.hash, subject: outcome.subject })
				setInclude(false)
			}
			setPhase('creating')
			const outcome = await create({
				from: shown.from,
				remote: shown.remote,
				branch: shown.branch,
				base: shown.base,
				repository: shown.repository,
				title,
				body,
				draft,
				web,
				push: model.does !== 'create',
			})
			if (!mounted.current) return
			if (outcome.ok) {
				// The browser holds the rest of it.
				if (outcome.web) onClose()
				else
					setStage({
						name: 'done',
						branch: shown.branch,
						...(outcome.number ? { number: outcome.number } : {}),
						...(outcome.url ? { url: outcome.url } : {}),
					})
				return
			}
			setError(outcome.pushed ? `The branch was pushed.\n${outcome.reason}` : outcome.reason)
			// Look again: what was committed or pushed is not done twice, the buttons say what is left,
			// and a pull request that stands in the way is shown.
			const next = await readRef.current()
			if (mounted.current) setStage(next)
		} catch (failure) {
			if (mounted.current) setError(plainErrorText(failure, 'create the pull request'))
		} finally {
			inFlight.current = false
			if (mounted.current) setPhase('')
		}
	}
	const before =
		model?.does === 'commit-and-push'
			? 'Commit, push and '
			: model?.does === 'push'
				? 'Push and '
				: ''
	const action = (words: string) => (before ? `${before}${words}` : capital(words))
	const choice = (draft: boolean, web: boolean, label: string) => (
		<Button
			type="button"
			variant={draft === draftByDefault && !web ? 'default' : 'outline'}
			disabled={Boolean(model?.reason) || pending}
			title={model?.reason}
			onClick={() => void press(draft, web)}
		>
			{label}
		</Button>
	)
	return (
		<Dialog.Root
			open
			onOpenChange={(next) => {
				if (!next && !inFlight.current) onClose()
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						className="dialog-popup commit-dialog"
						data-pr-dialog={stage.name}
						finalFocus={returnFocus}
					>
						<Dialog.Title className="dialog-title">Create PR</Dialog.Title>
						{stage.name === 'loading' && <p className="dialog-body">Checking the branch…</p>}
						{stage.name === 'failed' && (
							<p className="dialog-body commit-said" role="alert">
								{stage.error}
							</p>
						)}
						{committed && (
							<p className="commit-note" data-commit-result>
								Committed <code>{committed.hash}</code> {committed.subject}
							</p>
						)}
						{stage.name === 'done' && (
							<output className="dialog-body" data-pr-result>
								Created pull request{stage.number ? ` #${stage.number}` : ''} for {stage.branch}.
							</output>
						)}
						{preview && model && (
							<>
								<p className="commit-branch" data-pr-branch>
									{preview.repository}: {preview.head} → {preview.base}
								</p>
								{preview.existing ? (
									<p className="commit-note" role="alert">
										A pull request already exists for this branch (#{preview.existing.number}).
									</p>
								) : (
									<>
										<label className="commit-message">
											<span>Title</span>
											<input
												aria-label="Pull request title"
												placeholder="Leave blank to have it written"
												value={title}
												maxLength={PR_TITLE_MAX}
												disabled={pending}
												onChange={(event) => setTitle(event.target.value)}
											/>
										</label>
										<label className="commit-message">
											<span>Description</span>
											<textarea
												aria-label="Pull request description"
												placeholder="Leave blank to have it written"
												value={body}
												rows={6}
												maxLength={PR_BODY_MAX}
												disabled={pending}
												onChange={(event) => setBody(event.target.value)}
											/>
										</label>
										{localCount > 0 && (
											<label className="commit-include">
												<input
													type="checkbox"
													checked={include && !model.includeBlocker}
													disabled={pending || Boolean(model.includeBlocker)}
													onChange={(event) => setInclude(event.target.checked)}
												/>
												<span>Commit and push local changes</span>
												<span className="commit-file-state">
													{localCount === 1 ? '1 file' : `${localCount} files`}
												</span>
											</label>
										)}
										{model.includeBlocker && <p className="commit-note">{model.includeBlocker}</p>}
										{model.reason && <p className="commit-note">{model.reason}</p>}
										<ul className="commit-lines">
											{model.lines.map((line) => (
												<li key={line}>{line}</li>
											))}
										</ul>
									</>
								)}
							</>
						)}
						{error && (
							<pre className="commit-error" role="alert">
								{error}
							</pre>
						)}
						{preview && !preview.existing && (
							<div className="commit-choices">
								{choice(true, false, action('create draft PR'))}
								{choice(false, false, action('create PR'))}
								{choice(false, true, before ? `${before}open PR in browser` : 'Open PR in browser')}
							</div>
						)}
						{pending && (
							<output className="commit-note">
								{phase === 'committing' ? 'Committing…' : 'Creating PR…'}
							</output>
						)}
						<div className="dialog-actions">
							<Button type="button" variant="ghost" onClick={onClose} disabled={pending}>
								{stage.name === 'done' ? 'Close' : 'Cancel'}
							</Button>
							{(stage.name === 'failed' || error) && (
								<Button type="button" variant="ghost" disabled={pending} onClick={look}>
									Check again
								</Button>
							)}
							{preview?.existing && (
								<Button type="button" onClick={() => open(preview.existing?.url ?? '')}>
									Open PR in browser
								</Button>
							)}
							{stage.name === 'done' && stage.url && (
								<Button type="button" onClick={() => open(stage.url ?? '')}>
									View PR
								</Button>
							)}
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1)
