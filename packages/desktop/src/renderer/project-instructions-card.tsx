import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import {
	PROJECT_INSTRUCTIONS_LIMIT,
	type ProjectInstructionsView,
} from '../shared/project-settings-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import {
	beginInstructionDraft,
	discardInstructionDraft,
	instructionDraft,
	saveInstructionDraft,
	subscribeInstructionDrafts,
	writeInstructionDraft,
} from './instruction-drafts.js'
import { plainErrorText } from './plain-error.js'
import { INSTRUCTIONS_EMPTY_TEXT, instructionsPreview } from './project-files-model.js'
import { counterText, tooLongText } from './project-settings-model.js'
import { Button } from './ui/button.js'

/**
 * What the project tells every new thread, shown without a file name: the first lines, and an
 * edit action. The text is kept where it always was (the project's instructions file); this card
 * reads and saves it through the same calls as the Memory page, so the two never disagree.
 */
export function ProjectInstructionsCard({
	api,
	projectId,
	file,
}: {
	api: DesktopApi
	projectId: string
	/** The name to show for a file that is in the person's own folder. */
	file?: string
}) {
	const [view, setView] = useState<ProjectInstructionsView>()
	const writing = () => instructionDraft(projectId)
	const draft = useSyncExternalStore(subscribeInstructionDrafts, writing, writing)
	const [problem, setProblem] = useState<string>()
	const [showFile, setShowFile] = useState(false)
	const editing = draft !== undefined

	const load = useCallback(async () => {
		try {
			const fresh = await api.projectInstructions?.(projectId)
			if (fresh) setView(fresh)
		} catch (error) {
			setProblem(plainErrorText(error, 'read the instructions'))
		}
	}, [api, projectId])
	useEffect(() => {
		void projectId
		setView(undefined)
		setProblem(undefined)
	}, [projectId])
	// Read on arrival, and again whenever writing starts or ends.
	useEffect(() => {
		void editing
		setShowFile(false)
		void load()
	}, [load, editing])
	// The file moved on under the text. With nothing typed it follows the file; with the same words
	// already there the writing is done. Otherwise the person chooses.
	const moved =
		draft !== undefined && view !== undefined && !view.locked && view.revision !== draft.revision
	useEffect(() => {
		if (!moved || !view || !draft || draft.saving) return
		if (view.text === draft.text || view.text === `${draft.text}\n`)
			discardInstructionDraft(api, projectId)
		else if (draft.text === draft.base) beginInstructionDraft(api, projectId, view)
	}, [api, projectId, moved, view, draft])

	const save = async (over?: string) => {
		if (!draft || draft.saving) return
		if (over === undefined && draft.text === draft.base)
			return discardInstructionDraft(api, projectId)
		setProblem(undefined)
		try {
			// A file found changed is read again, so the newer text can be looked at here.
			if ((await saveInstructionDraft(api, projectId, over)) === 'changed') await load()
		} catch (error) {
			setProblem(plainErrorText(error, 'save the instructions'))
		}
	}

	const tooLong =
		draft === undefined ? undefined : tooLongText(draft.text.length, PROJECT_INSTRUCTIONS_LIMIT)
	const preview = instructionsPreview(view?.text ?? '')
	return (
		<section
			className="context-card pf-instructions"
			data-context-card="instructions"
			aria-label="Instructions"
		>
			<span className="context-card-head">
				<h3 className="context-card-title">Instructions</h3>
				{file && <span className="context-card-meta">{file}</span>}
				{!editing && (
					<Button
						type="button"
						variant="ghost-muted"
						size="xs"
						aria-label="Edit instructions"
						disabled={!view || view.locked}
						onClick={() => view && beginInstructionDraft(api, projectId, view)}
					>
						Edit
					</Button>
				)}
			</span>
			{draft ? (
				<>
					<textarea
						className="pf-textarea"
						aria-label="Instructions text"
						value={draft.text}
						readOnly={draft.saving}
						placeholder={INSTRUCTIONS_EMPTY_TEXT}
						onChange={(event) => writeInstructionDraft(api, projectId, event.target.value)}
						// biome-ignore lint/a11y/noAutofocus: the person just pressed Edit
						autoFocus
					/>
					<span className="pf-count">
						{counterText(draft.text.length, PROJECT_INSTRUCTIONS_LIMIT)}
					</span>
					{tooLong && (
						<output className="context-card-text" data-instructions-too-long>
							{tooLong}
						</output>
					)}
					{moved && (
						<span role="alert" className="context-card-text" data-instructions-changed>
							The instructions file changed while you were writing. Your text is still here.
						</span>
					)}
					{moved && showFile && (
						<>
							<span className="context-card-meta" aria-hidden="true">
								Now in the file
							</span>
							<textarea
								className="pf-textarea"
								aria-label="Text now in the file"
								value={view?.text ?? ''}
								placeholder="The file is now empty or gone."
								readOnly
							/>
						</>
					)}
					<span className="pf-actions">
						<Button
							type="button"
							size="sm"
							disabled={draft.saving || tooLong !== undefined}
							onClick={() => void save(moved ? view?.revision : undefined)}
						>
							{moved ? 'Save over it' : 'Save'}
						</Button>
						{moved && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								aria-expanded={showFile}
								onClick={() => setShowFile((shown) => !shown)}
							>
								{showFile ? 'Hide the file’s text' : 'Show the file’s text'}
							</Button>
						)}
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={draft.saving}
							onClick={() => {
								discardInstructionDraft(api, projectId)
								setProblem(undefined)
							}}
						>
							{moved ? 'Discard mine' : 'Cancel'}
						</Button>
					</span>
				</>
			) : preview ? (
				<span className="context-card-text pf-preview" data-instructions-preview>
					{preview}
				</span>
			) : (
				<span className="context-card-text" data-instructions-empty>
					{view ? INSTRUCTIONS_EMPTY_TEXT : 'Reading…'}
				</span>
			)}
			{view?.locked && (
				<span className="context-card-text">
					The instructions are a link or a folder, so they can only be changed by hand.
				</span>
			)}
			{problem && (
				<span role="alert" className="project-threads-error">
					{problem}
				</span>
			)}
		</section>
	)
}
