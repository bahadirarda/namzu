import { useCallback, useEffect, useState } from 'react'
import {
	PROJECT_INSTRUCTIONS_LIMIT,
	type ProjectInstructionsView,
} from '../shared/project-settings-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import { plainErrorText } from './plain-error.js'
import { INSTRUCTIONS_EMPTY_TEXT, instructionsPreview } from './project-files-model.js'
import { counterText, tooLongText } from './project-settings-model.js'
import { saveUnchangedInstructions } from './save-instructions.js'
import { Button } from './ui/button.js'
import { useUnsavedWork } from './unsaved-work.js'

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
	const [draft, setDraft] = useState<string>()
	const [problem, setProblem] = useState<string>()
	const [saving, setSaving] = useState(false)

	const load = useCallback(async () => {
		try {
			const fresh = await api.projectInstructions?.(projectId)
			if (fresh) setView(fresh)
		} catch (error) {
			setProblem(plainErrorText(error, 'read the instructions'))
		}
	}, [api, projectId])
	useUnsavedWork(
		draft !== undefined && draft !== view?.text,
		'Unsaved project instructions',
		async () => {
			if (!view || draft === undefined) return
			await saveUnchangedInstructions(api, projectId, draft, view.revision)
			setDraft(undefined)
			await load()
		},
	)
	useEffect(() => {
		setView(undefined)
		setDraft(undefined)
		void load()
	}, [load])

	const save = async () => {
		if (!view || draft === undefined || saving) return
		if (draft === view.text) return setDraft(undefined)
		setSaving(true)
		try {
			const outcome = await api.saveProjectInstructions?.(projectId, draft, view.revision)
			await load()
			if (outcome === 'changed') {
				setProblem('The instructions changed while you were editing. The current text is shown.')
			} else setProblem(undefined)
			setDraft(undefined)
		} catch (error) {
			setProblem(plainErrorText(error, 'save the instructions'))
		} finally {
			setSaving(false)
		}
	}

	const editing = draft !== undefined
	const tooLong =
		draft === undefined ? undefined : tooLongText(draft.length, PROJECT_INSTRUCTIONS_LIMIT)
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
						onClick={() => setDraft(view?.text ?? '')}
					>
						Edit
					</Button>
				)}
			</span>
			{editing ? (
				<>
					<textarea
						className="pf-textarea"
						aria-label="Instructions text"
						value={draft}
						placeholder={INSTRUCTIONS_EMPTY_TEXT}
						onChange={(event) => setDraft(event.target.value)}
						// biome-ignore lint/a11y/noAutofocus: the person just pressed Edit
						autoFocus
					/>
					<span className="pf-count">{counterText(draft.length, PROJECT_INSTRUCTIONS_LIMIT)}</span>
					{tooLong && (
						<output className="context-card-text" data-instructions-too-long>
							{tooLong}
						</output>
					)}
					<span className="pf-actions">
						<Button
							type="button"
							size="sm"
							disabled={saving || tooLong !== undefined}
							onClick={() => void save()}
						>
							Save
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={saving}
							onClick={() => {
								setDraft(undefined)
								setProblem(undefined)
							}}
						>
							Cancel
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
