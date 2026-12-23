import { Dialog } from '@base-ui/react/dialog'
import { useEffect, useRef, useState } from 'react'
import type {
	CommitFileView,
	CommitOutcomeView,
	CommitPreviewView,
	CommitRequestView,
	CommitResultView,
} from '../shared/commit-protocol.js'
import { commitDialogModel } from './commit-model.js'
import { copyPlainText } from './copy-button.js'
import { plainErrorText } from './plain-error.js'
import { Button } from './ui/button.js'
import './commit-dialog.css'
import './dialog.css'

type Stage =
	| { name: 'loading' }
	| { name: 'ready'; preview: CommitPreviewView }
	| { name: 'failed'; error: string }
	| { name: 'done'; result: CommitResultView }

const STATE_WORD = { modified: 'Changed', added: 'New', deleted: 'Deleted', renamed: 'Renamed' }

/**
 * Commit changes of the project folder: every changed file, with this conversation's ticked, a
 * message, and the branch. Nothing is committed until the person presses Commit. A message left
 * blank is written at that moment by the small model, which sees only the ticked files' changes; the
 * dialog says so. Namzu never pushes.
 */
export function CommitDialog({
	load,
	run,
	onClose,
	returnFocus,
	staged,
}: {
	/** Opened to commit what is staged: whole files are then taken only when the person says so. */
	staged?: boolean
	load: () => Promise<CommitPreviewView | null>
	run: (request: CommitRequestView) => Promise<CommitOutcomeView>
	onClose: () => void
	returnFocus: () => HTMLElement | null
}) {
	const [stage, setStage] = useState<Stage>({ name: 'loading' })
	const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
	const [message, setMessage] = useState('')
	const [pending, setPending] = useState(false)
	// What is staged is what a commit takes. Once shown, or asked for, a look again keeps it: an
	// index emptied meanwhile never turns into whole files by itself.
	const [choice, setChoice] = useState<'staged' | 'files' | undefined>(
		staged ? 'staged' : undefined,
	)
	const [error, setError] = useState('')
	const [copied, setCopied] = useState(false)
	const mounted = useRef(true)
	const loadRef = useRef(load)
	loadRef.current = load
	const inFlight = useRef(false)
	/** Reads what could be committed. Looking again keeps the message and what was ticked. */
	const look = (again = false) => {
		setError('')
		setStage({ name: 'loading' })
		void loadRef.current().then(
			(preview) => {
				if (!mounted.current) return
				if (!preview) {
					setStage({ name: 'failed', error: 'This engine cannot commit from here.' })
					return
				}
				const listed = [...preview.files, ...(preview.others ?? [])].map((file) => file.path)
				setTicked(
					(before) =>
						new Set(
							again
								? listed.filter((path) => before.has(path))
								: preview.files.map((file) => file.path),
						),
				)
				if (preview.staged) setChoice((before) => before ?? 'staged')
				// An engine that cannot write one later needs the message in the box now.
				if (!again) setMessage(preview.writesMessage ? '' : preview.suggestedMessage)
				setStage({ name: 'ready', preview })
			},
			(failure) => {
				if (mounted.current)
					setStage({ name: 'failed', error: plainErrorText(failure, 'check the changes') })
			},
		)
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
	const preview = stage.name === 'ready' ? stage.preview : undefined
	const mode = choice ?? (preview?.staged ? 'staged' : 'files')
	const model = preview ? commitDialogModel(preview, ticked, message, mode) : undefined
	const others = preview?.others ?? []
	const fileRow = (file: CommitFileView) => {
		const name = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path
		return (
			<li key={file.path}>
				<label>
					<input
						type="checkbox"
						checked={ticked.has(file.path)}
						disabled={pending}
						onChange={(event) =>
							setTicked((all) => {
								const next = new Set(all)
								if (event.target.checked) next.add(file.path)
								else next.delete(file.path)
								return next
							})
						}
					/>
					<span className="commit-file-name" title={name}>
						{name}
					</span>
					<span className="commit-file-state">{STATE_WORD[file.state]}</span>
				</label>
			</li>
		)
	}
	const commit = async () => {
		if (!preview || !model?.canCommit || inFlight.current) return
		inFlight.current = true
		setPending(true)
		setError('')
		try {
			const result = await run({
				paths: model.paths,
				message,
				fingerprints: Object.fromEntries(
					[...preview.files, ...others]
						.filter((f) => model.paths.includes(f.path))
						.map((f) => [f.path, f.fingerprint]),
				),
				...(preview.head ? { head: preview.head } : {}),
				...(mode === 'staged' && preview.staged ? { staged: preview.staged.fingerprint } : {}),
			})
			if (!mounted.current) return
			if (result.ok) setStage({ name: 'done', result })
			else setError(result.reason)
		} catch (failure) {
			if (mounted.current) setError(plainErrorText(failure, 'commit'))
		} finally {
			inFlight.current = false
			if (mounted.current) setPending(false)
		}
	}
	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open && !inFlight.current) onClose()
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						className="dialog-popup commit-dialog"
						data-commit-dialog={stage.name}
						finalFocus={returnFocus}
					>
						<Dialog.Title className="dialog-title">
							{stage.name === 'done' ? 'Committed' : 'Commit changes'}
						</Dialog.Title>
						{stage.name === 'loading' && <p className="dialog-body">Checking what changed…</p>}
						{stage.name === 'failed' && (
							<p className="dialog-body" role="alert">
								{stage.error}
							</p>
						)}
						{stage.name === 'done' && (
							<div className="dialog-body">
								<p data-commit-result>
									{stage.result.hash && <code>{stage.result.hash}</code>} {stage.result.subject}
								</p>
								{stage.result.note && (
									<p className="commit-note" role="alert">
										{stage.result.note}
									</p>
								)}
								<p className="commit-note">
									The totals count this conversation’s edits, so they do not change.
								</p>
								{stage.result.hash && (
									<Button
										type="button"
										variant="ghost-muted"
										size="xs"
										onClick={() => {
											void copyPlainText(stage.result.hash).then(() => setCopied(true))
										}}
									>
										{copied ? 'Copied' : 'Copy the hash'}
									</Button>
								)}
							</div>
						)}
						{preview && model && (
							<>
								<p className="commit-branch" data-commit-branch>
									{preview.detached
										? 'Not on a branch'
										: `On ${preview.branch ?? 'the current branch'}`}
								</p>
								{(preview.staged || mode === 'staged') && (
									<fieldset className="commit-scope" disabled={pending}>
										<legend>Commit</legend>
										<label>
											<input
												type="radio"
												name="commit-scope"
												checked={mode === 'staged'}
												onChange={() => setChoice('staged')}
											/>
											What is staged
										</label>
										<label>
											<input
												type="radio"
												name="commit-scope"
												checked={mode === 'files'}
												onChange={() => setChoice('files')}
											/>
											Whole files
										</label>
									</fieldset>
								)}
								{model.blocker && (
									<p className="commit-note" role="alert">
										{model.blocker}
									</p>
								)}
								{mode === 'staged' && preview.staged && (
									<ul className="commit-files" aria-label="Staged files">
										{preview.staged.files.map((file) => {
											const name = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path
											return (
												<li key={file.path}>
													<span className="commit-staged-row">
														<span className="commit-file-name" title={name}>
															{name}
														</span>
														<span className="commit-file-state">{STATE_WORD[file.state]}</span>
													</span>
												</li>
											)
										})}
									</ul>
								)}
								{mode === 'files' && preview.files.length > 0 && (
									<ul
										className="commit-files"
										aria-label={
											others.length > 0 ? 'Changed by this conversation' : 'Files to commit'
										}
									>
										{preview.files.map(fileRow)}
									</ul>
								)}
								{mode === 'files' && others.length > 0 && (
									<>
										<p className="commit-note">
											{preview.files.length > 0
												? 'Other changes in this folder'
												: 'Not changed by this conversation’s edits. Tick what to commit.'}
										</p>
										<ul className="commit-files" aria-label="Other changes in this folder">
											{others.map(fileRow)}
										</ul>
									</>
								)}
								<label className="commit-message">
									<span>Message</span>
									<textarea
										aria-label="Commit message"
										aria-describedby={preview.writesMessage ? 'commit-blank-note' : undefined}
										placeholder={
											preview.writesMessage ? 'Leave blank to have it written' : undefined
										}
										value={message}
										rows={4}
										disabled={pending}
										onChange={(event) => setMessage(event.target.value)}
									/>
								</label>
								{preview.writesMessage && (
									<p className="commit-note" id="commit-blank-note">
										A blank message is written when you commit. The small model sees only the
										changes being committed.
									</p>
								)}
								{preview.messageSource === 'model' && (
									<p className="commit-note">
										Suggested by the small model, which saw only these files’ changes.
									</p>
								)}
								<ul className="commit-lines">
									{model.lines.map((line) => (
										<li key={line}>{line}</li>
									))}
								</ul>
								{error && (
									<pre className="commit-error" role="alert">
										{error}
									</pre>
								)}
							</>
						)}
						<div className="dialog-actions">
							<Button type="button" variant="ghost" onClick={onClose} disabled={pending}>
								{stage.name === 'done' ? 'Close' : 'Cancel'}
							</Button>
							{(stage.name === 'failed' || error || model?.blocker) && (
								<Button type="button" variant="ghost" disabled={pending} onClick={() => look(true)}>
									Check again
								</Button>
							)}
							{preview && model && (
								<Button
									type="button"
									disabled={!model.canCommit || pending}
									title={model.reason}
									onClick={() => void commit()}
								>
									{pending ? 'Committing…' : 'Commit'}
								</Button>
							)}
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
