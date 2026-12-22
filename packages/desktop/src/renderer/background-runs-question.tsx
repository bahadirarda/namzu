import { Dialog } from '@base-ui/react/dialog'
import { useRef, useState } from 'react'
import type { DesktopApi } from '../shared/protocol.js'
import { TriangleAlertIcon } from './icons.js'
import { notify } from './notify.js'
import { plainErrorText } from './plain-error.js'
import { refreshSchedule, useSchedule } from './schedule-store.js'
import './schedule-page.css'

type Bridge = Partial<
	Pick<DesktopApi, 'scheduleJobs' | 'scheduleService' | 'scheduleBackgroundAnswer'>
>

/**
 * Asked once, when there is first a task that runs on its own and no background service: should
 * tasks also run while Namzu is closed. Nothing is added to the computer without this answer.
 */
export function BackgroundRunsQuestion({ api }: { api: Bridge }) {
	const schedule = useSchedule(api)
	const [working, setWorking] = useState(false)
	const [failure, setFailure] = useState<string>()
	const popup = useRef<HTMLDivElement>(null)
	const due =
		schedule.service?.ask === true &&
		(schedule.jobs?.jobs.some((job) => job.state === 'active' && !job.manual) ?? false)
	if (!due && !working && failure === undefined) return null

	const answer = async (run: boolean) => {
		if (working) return
		setWorking(true)
		try {
			const reply = await api.scheduleBackgroundAnswer?.(run)
			await refreshSchedule(api)
			if (run && reply && !reply.ok) setFailure(reply.message)
			else {
				setFailure(undefined)
				if (run && reply) notify(reply.message, { tone: 'success' })
			}
		} catch (error) {
			setFailure(plainErrorText(error, 'change how tasks run'))
		}
		setWorking(false)
	}
	// After a failure the answer is already kept; closing leaves it for Settings to repair.
	const dismiss = () => {
		if (working) return
		if (failure !== undefined) setFailure(undefined)
		else void answer(false)
	}
	return (
		<Dialog.Root open onOpenChange={(open) => !open && dismiss()}>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					{/* The box takes the keyboard, not a button: it can appear while the person types,
					    and a stray Enter must not add anything to the computer. */}
					<Dialog.Popup
						ref={popup}
						tabIndex={-1}
						className="dialog-popup schedule-howto"
						initialFocus={popup}
					>
						<Dialog.Title className="dialog-title">
							Run scheduled tasks while Namzu is closed?
						</Dialog.Title>
						<Dialog.Description className="dialog-body">
							Namzu can add a small background service to this computer, so tasks still run when the
							app is closed. Without it they run only while Namzu is open. A sleeping computer runs
							nothing either way. You can change this in Settings.
						</Dialog.Description>
						{failure !== undefined && (
							<p className="schedule-problem" role="alert">
								<TriangleAlertIcon aria-hidden="true" />
								{failure}
							</p>
						)}
						<div className="dialog-actions">
							<button
								type="button"
								className="schedule-secondary"
								disabled={working}
								onClick={dismiss}
							>
								{failure !== undefined ? 'Close' : 'Only while Namzu is open'}
							</button>
							<button
								type="button"
								className="schedule-primary"
								disabled={working}
								onClick={() => void answer(true)}
							>
								{working ? 'Setting up…' : failure !== undefined ? 'Try again' : 'Also when closed'}
							</button>
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
