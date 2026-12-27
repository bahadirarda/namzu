import { ArrowRight, LoaderCircle } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { UpdateState } from '../shared/update-protocol.js'
import { Button } from './ui/button.js'
import {
	type UpdateBannerAction,
	type UpdateControls,
	updateAnnouncement,
	updateBannerModel,
} from './update-model.js'
import './update-notice.css'

export const preparingRestart = 'Preparing to restart…'

/**
 * A press that restarts is answered by main once it has decided, which can take a moment: until
 * then the control says so.
 */
export function usePressedRestart(): [boolean, (run: (() => unknown) | undefined) => void] {
	const [pressed, setPressed] = useState(false)
	const press = (run: (() => unknown) | undefined) => {
		const answer = run?.()
		if (!answer) return
		setPressed(true)
		const done = () => setPressed(false)
		void Promise.resolve(answer).then(done, done)
	}
	return [pressed, press]
}

/**
 * The one notice about the app's own update, at the foot of the sidebar (and of the Settings list
 * while a restart waits there). It takes no focus and covers nothing. While nothing is worth saying
 * it draws nothing.
 */
export function UpdateNotice({
	controls,
	inSettings = false,
	onFocusLost,
}: {
	controls: UpdateControls
	inSettings?: boolean
	/** The control that had the focus is gone and nothing here takes its place. */
	onFocusLost?: () => void
}) {
	const model = updateBannerModel(controls.state, { inSettings })
	const [pressed, press] = usePressedRestart()
	const root = useRef<HTMLElement>(null)
	const noteId = useId()
	// Asked while drawing, before the old control leaves the page.
	const hadFocus = useRef(false)
	hadFocus.current = Boolean(root.current?.contains(document.activeElement))
	useLayoutEffect(() => {
		if (!hadFocus.current) return
		hadFocus.current = false
		if (root.current?.contains(document.activeElement)) return
		const next = root.current?.querySelector<HTMLElement>('[data-update-primary]')
		if (next) next.focus({ preventScroll: true })
		else if (controls.state.status !== 'installing') onFocusLost?.()
	})
	if (!model) return null

	const run: Record<UpdateBannerAction, () => void> = {
		restart: () => press(controls.onRestart ?? controls.onOpen),
		download: () => controls.onDownload?.(),
		retry: () => press(controls.onRetry),
		'close-copies': () => press(controls.onCloseCopies),
		cancel: () => controls.onCancel?.(),
		'restart-now': () => press(controls.onRestartNow),
		check: () => controls.onCheck(),
		dismiss: () => controls.onDismiss?.(),
	}
	// Found, downloading and ready are one row that is itself the button.
	const single =
		model.kind === 'available' || model.kind === 'downloading' || model.kind === 'ready'
	const busy = model.kind === 'downloading' || pressed
	const label = pressed ? preparingRestart : model.text
	const action = model.actions[0]
	return (
		<section
			ref={root}
			className="update-notice"
			data-update-notice={model.kind}
			aria-label="Update"
		>
			{single ? (
				<button
					type="button"
					className="update-notice-row"
					data-update-primary=""
					data-frame-control="update"
					aria-disabled={busy || undefined}
					aria-label={model.hover ? `${label}. ${model.hover}` : label}
					title={model.hover}
					onClick={() => {
						if (!busy && action) run[action]()
					}}
				>
					<span className="update-notice-label">{label}</span>
					{busy ? (
						<LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
					) : (
						<ArrowRight aria-hidden="true" />
					)}
				</button>
			) : (
				<div className="update-notice-card">
					<p className="update-notice-title">{model.text}</p>
					{model.detail && <p className="update-notice-detail">{model.detail}</p>}
					<div className="update-notice-actions">
						{model.actions.map((item, index) => {
							// A restart can be taken back while main is still deciding about it.
							const held = pressed && item !== 'cancel'
							const says = model.kind === 'waiting' ? item === 'restart-now' : index === 0
							return (
								<Button
									key={item}
									size="sm"
									variant="outline"
									data-update-primary={index === 0 ? '' : undefined}
									data-frame-control={index === 0 ? 'update' : undefined}
									aria-describedby={
										item === 'close-copies' || item === 'restart-now' ? noteId : undefined
									}
									aria-disabled={held || undefined}
									onClick={() => {
										if (!held) run[item]()
									}}
								>
									{pressed && says
										? preparingRestart
										: item === 'retry' && model.actions.length === 1
											? // Where it stands alone there is room to say what else it does.
												'Try again and restart'
											: actionLabel[item]}
								</Button>
							)
						})}
					</div>
					{model.actions.includes('close-copies') && (
						<p id={noteId} className="update-notice-detail">
							Closing stops what is running there.
						</p>
					)}
					{model.note && (
						<p id={noteId} className="update-notice-detail">
							{model.note}
						</p>
					)}
				</div>
			)}
		</section>
	)
}

const actionLabel: Record<UpdateBannerAction, string> = {
	restart: 'Restart to update',
	download: 'Download update',
	// Both restart once what they need is in hand, and say so.
	// Short: two of them stand in one row of the sidebar.
	// Beside "Close and update": both restart, and two of them stand in one row of the sidebar.
	retry: 'Restart',
	'close-copies': 'Close and update',
	cancel: 'Don’t restart',
	'restart-now': 'Restart now',
	check: 'Try again',
	dismiss: 'Dismiss',
}

/**
 * Says the notice aloud when it becomes something new. Drawn once per window, apart from the row
 * and the rail button, so swapping those two does not say it again.
 */
export function UpdateAnnouncer({ state }: { state: UpdateState }) {
	const previous = useRef<UpdateState>({ status: 'disabled' })
	const first = useRef(true)
	const [text, setText] = useState('')
	useEffect(() => {
		// A window or pane that takes this over mid-way says nothing about what is already there.
		const before = first.current && state.status !== 'disabled' ? state : previous.current
		first.current = false
		previous.current = state
		const next = updateAnnouncement(before, state)
		if (next) setText(next)
		// A line that no longer holds is taken away, so the same words can be said again later.
		else if (updateBannerModel(before)?.kind !== updateBannerModel(state)?.kind) setText('')
	}, [state])
	return (
		<output className="sr-only" aria-live="polite">
			{text}
		</output>
	)
}
