import { useRef, useState } from 'react'
import type { ConfigSettingsView } from '../shared/config-settings-protocol.js'
import { computerUseEnabled, configSettingId } from './config-settings-model.js'
import { LoaderCircleIcon } from './icons.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'

const ENABLED = 'computerUse.enabled'

export interface ComputerUseSettingsTarget {
	section: 'computer-use'
	focusId: string
}

export interface ComputerUseControl {
	read(projectId: string): Promise<ConfigSettingsView>
	openSettings(target: ComputerUseSettingsTarget): void
	open(): void
}

/** Read only on request. A disabled or unreadable switch opens its own row in Settings. */
export async function computerUseSetup(
	read: ComputerUseControl['read'],
	projectId: string,
): Promise<ComputerUseSettingsTarget | undefined> {
	try {
		if (computerUseEnabled(await read(projectId))) return undefined
	} catch {
		// Settings can explain why the engine did not answer and offers a retry.
	}
	return { section: 'computer-use', focusId: configSettingId(ENABLED) }
}

/** A separate screen task never writes to the conversation's draft. */
export function ComputerUseLauncher({
	control,
	projectId,
	disabled,
	side,
}: {
	control: ComputerUseControl
	projectId: string
	disabled: boolean
	side: 'top' | 'right'
}) {
	const [checking, setChecking] = useState(false)
	const pending = useRef(false)
	const current = useRef(control)
	current.current = control
	const open = async (button: HTMLButtonElement) => {
		if (disabled || pending.current) return
		pending.current = true
		setChecking(true)
		const setting = await computerUseSetup(control.read, projectId)
		pending.current = false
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
						size="icon"
						variant="ghost-muted"
						className="rail-button computer-use-launcher"
						data-frame-control="computer-use"
						aria-label="Computer Use"
						aria-haspopup="dialog"
						aria-busy={checking}
						disabled={disabled}
						onClick={(event) => void open(event.currentTarget)}
					/>
				}
			>
				{checking ? (
					<LoaderCircleIcon
						className="animate-spin motion-reduce:animate-none"
						aria-hidden="true"
					/>
				) : (
					<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
						<path
							fillRule="evenodd"
							d="M12 1.8c2.1 0 3.8 1.35 4.65 3.07 1.91-.36 3.9.26 4.89 1.98 1.07 1.84.61 3.95-.49 5.45 1.1 1.5 1.56 3.61.49 5.45-.99 1.72-2.98 2.34-4.89 1.98C15.8 21.45 14.1 22.8 12 22.8s-3.8-1.35-4.65-3.07c-1.91.36-3.9-.26-4.89-1.98C1.39 15.91 1.85 13.8 2.95 12.3c-1.1-1.5-1.56-3.61-.49-5.45.99-1.72 2.98-2.34 4.89-1.98C8.2 3.15 9.9 1.8 12 1.8Zm-2.6 4.7a.67.67 0 0 0-1.06.63l1.2 10.36a.67.67 0 0 0 1.2.32l2.05-2.73 3.29-.42a.67.67 0 0 0 .32-1.19L9.4 6.5Z"
						/>
					</svg>
				)}
			</TooltipTrigger>
			<TooltipPopup side={side}>
				{checking ? 'Checking Computer Use settings…' : 'Open Computer Use'}
			</TooltipPopup>
		</Tooltip>
	)
}
