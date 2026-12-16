import { useRef, useState } from 'react'
import { COMPUTER_USE_REQUEST } from '../shared/computer-protocol.js'
import type { ConfigSettingsView } from '../shared/config-settings-protocol.js'
import { configSettingId, defaultToggle, stateFor } from './config-settings-model.js'
import { LoaderCircleIcon } from './icons.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'

const ENABLED = 'computerUse.enabled'

export { COMPUTER_USE_REQUEST }

export function toggleComputerUseRequest(draft: string): string {
	return draft.startsWith(COMPUTER_USE_REQUEST)
		? draft.slice(COMPUTER_USE_REQUEST.length)
		: COMPUTER_USE_REQUEST + draft
}

export function needsComputerTask(text: string): boolean {
	return text.startsWith(COMPUTER_USE_REQUEST) && !text.slice(COMPUTER_USE_REQUEST.length).trim()
}

export interface ComposerComputerUseControl {
	read(projectId: string): Promise<ConfigSettingsView>
	openSettings(focusId: string): void
}

/** Match Settings, including a project or administrator override of the saved switch. */
function computerUseEnabled(view: ConfigSettingsView): boolean {
	const state = stateFor(view, ENABLED)
	if (state?.effective !== undefined) return state.effective === true
	if (state?.set) return state.value === true
	const descriptor = view.descriptors.find((item) => item.path === ENABLED)
	return descriptor ? defaultToggle(descriptor, view) : false
}

/** Read only on request. A disabled or unreadable switch opens its own row in Settings. */
export async function computerUseSetup(
	read: ComposerComputerUseControl['read'],
	projectId: string,
): Promise<string | undefined> {
	try {
		if (computerUseEnabled(await read(projectId))) return undefined
	} catch {
		// Settings can explain why the engine did not answer and offers a retry.
	}
	return configSettingId(ENABLED)
}

/** Only the settings page can turn the capability on. This control just edits the message. */
export function ComposerComputerUse({
	control,
	projectId,
	active,
	disabled,
	onToggle,
}: {
	control: ComposerComputerUseControl
	projectId: string
	active: boolean
	disabled: boolean
	onToggle: () => void
}) {
	const [checking, setChecking] = useState(false)
	// Use the latest text if the person types while the engine reads the project's settings.
	const latest = useRef({ active, disabled, onToggle })
	latest.current = { active, disabled, onToggle }
	const toggle = async (button: HTMLButtonElement) => {
		if (disabled || checking) return
		if (active) return onToggle()
		setChecking(true)
		const setting = await computerUseSetup(control.read, projectId)
		setChecking(false)
		// The button is keyed to the draft owner. Never edit a different conversation.
		if (!button.isConnected || latest.current.disabled || latest.current.active) return
		if (setting) control.openSettings(setting)
		else latest.current.onToggle()
	}
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<Button
						type="button"
						size="icon-sm"
						variant="ghost-muted"
						className="composer-computer-use"
						aria-label="Computer Use"
						aria-pressed={active}
						aria-busy={checking}
						disabled={disabled}
						onClick={(event) => void toggle(event.currentTarget)}
					/>
				}
			>
				{checking ? (
					<LoaderCircleIcon className="composer-send-spinner size-4" aria-hidden="true" />
				) : (
					<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="size-4">
						<path
							d="M10 17H4a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v6M9 17v3.5M6 20.5h6"
							stroke="currentColor"
							strokeWidth="1.9"
							strokeLinecap="round"
						/>
						<path
							d="m12 9 10 6-4.6 1.2L15 21z"
							fill="currentColor"
							stroke="currentColor"
							strokeWidth="1.5"
							strokeLinejoin="round"
						/>
					</svg>
				)}
			</TooltipTrigger>
			<TooltipPopup>
				{checking
					? 'Checking Computer Use settings…'
					: active
						? 'Remove the Computer Use request from this message'
						: 'Computer Use · Request a task on your screen'}
			</TooltipPopup>
		</Tooltip>
	)
}
