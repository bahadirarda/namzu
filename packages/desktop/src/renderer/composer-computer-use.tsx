import { useRef, useState } from 'react'
import type { ConfigSettingsView } from '../shared/config-settings-protocol.js'
import { computerUseEnabled, configSettingId } from './config-settings-model.js'
import { LoaderCircleIcon } from './icons.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'

const ENABLED = 'computerUse.enabled'

export interface ComposerComputerUseControl {
	read(projectId: string): Promise<ConfigSettingsView>
	openSettings(focusId: string): void
	open(): void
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

/** A separate screen task never writes to the conversation's draft. */
export function ComposerComputerUse({
	control,
	projectId,
	disabled,
}: {
	control: ComposerComputerUseControl
	projectId: string
	disabled: boolean
}) {
	const [checking, setChecking] = useState(false)
	const current = useRef(control)
	current.current = control
	const open = async (button: HTMLButtonElement) => {
		if (disabled || checking) return
		setChecking(true)
		const setting = await computerUseSetup(control.read, projectId)
		setChecking(false)
		// The button is keyed to the draft owner. The person may have switched conversations.
		if (!button.isConnected || button.disabled) return
		if (setting) current.current.openSettings(setting)
		else current.current.open()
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
						aria-haspopup="dialog"
						aria-busy={checking}
						disabled={disabled}
						onClick={(event) => void open(event.currentTarget)}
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
				{checking ? 'Checking Computer Use settings…' : 'Open Computer Use'}
			</TooltipPopup>
		</Tooltip>
	)
}
