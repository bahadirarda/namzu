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
							d="M12 2.26C20.68 2.26 22.58 3.28 22.58 10.48C22.58 17.15 20.84 18.52 13.93 18.68 A1.16 1.16 0 0 0 13.96 21H14.4A1 1 0 0 1 14.4 23H9.6A1 1 0 0 1 9.6 21H10.04A1.16 1.16 0 0 0 10.07 18.68 C3.16 18.52 1.42 17.15 1.42 10.48C1.42 3.28 3.32 2.26 12 2.26Z M12 3.86C4.18 3.86 3.02 4.39 3.02 10.48S4.18 17.1 12 17.1S20.98 16.57 20.98 10.48S19.82 3.86 12 3.86Z"
						/>
						<path
							transform="translate(9.04 6.79) rotate(-41)"
							d="M-.874 -.582A1.05 1.05 0 0 1 .874 -.582 L4.394 4.698A1.05 1.05 0 0 1 3.43 6.326L2.35 6.233A1.05 1.05 0 0 0 1.21 7.279 V9.84A1.21 1.21 0 0 1 -1.21 9.84V7.279A1.05 1.05 0 0 0 -2.35 6.233 L-3.43 6.326A1.05 1.05 0 0 1 -4.394 4.698Z"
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
