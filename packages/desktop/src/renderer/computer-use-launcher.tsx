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
							d="M12 3.07C16.33 3.07 20.01 6.33 21.86 9.63Q23.19 12 21.86 14.37C20.01 17.67 16.33 20.93 12 20.93C7.67 20.93 3.99 17.67 2.14 14.37Q0.81 12 2.14 9.63C3.99 6.33 7.67 3.07 12 3.07Z M12 4.68C15.63 4.68 18.69 7.36 20.31 10.05Q21.48 12 20.31 13.95C18.69 16.64 15.63 19.32 12 19.32C8.37 19.32 5.31 16.64 3.69 13.95Q2.52 12 3.69 10.05C5.31 7.36 8.37 4.68 12 4.68Z M9.32 7.76L15.97 9.81A1.25 1.25 0 0 1 16.08 12.15Q13.31 13.31 12.15 16.08A1.25 1.25 0 0 1 9.81 15.97L7.76 9.32A1.25 1.25 0 0 1 9.32 7.76Z"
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
