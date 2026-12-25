import { Dialog } from '@base-ui/react/dialog'
import { useState } from 'react'
import { type ExternalEngine, engineSetup, type setupPlatform } from './engine-setup.js'
import { CopyableCommand } from './harness-picker.js'
import { Button } from './ui/button.js'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from './ui/collapsible.js'

/**
 * For the few people who install programs by hand: a small dialog, opened on purpose, where the
 * command stays behind "Show the command". The row itself never prints a command.
 */
export function EngineInstallDetails({
	engine,
	platform,
}: {
	engine: ExternalEngine
	platform: ReturnType<typeof setupPlatform>
}) {
	const [open, setOpen] = useState(false)
	const setup = engineSetup(engine, platform)
	return (
		<Dialog.Root open={open} onOpenChange={setOpen}>
			<Dialog.Trigger
				className="engine-update-link"
				aria-label={`Install ${setup.name} another way`}
			>
				Install another way
			</Dialog.Trigger>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim dialog-over-popover" />
				<Dialog.Viewport className="dialog-viewport dialog-over-popover">
					<Dialog.Popup className="dialog-popup max-w-md">
						<Dialog.Title className="dialog-title">Install {setup.name} another way</Dialog.Title>
						<Dialog.Description className="dialog-body">
							The Install button does this for you. If you prefer to set it up yourself, the exact
							command is here. Choose Check again afterwards.
						</Dialog.Description>
						<Collapsible className="mt-3">
							<CollapsibleTrigger className="text-sm font-medium text-foreground underline underline-offset-2">
								Show the command
							</CollapsibleTrigger>
							<CollapsiblePanel rows>
								<div className="engine-update-install">
									{setup.install.map((step) => (
										<CopyableCommand key={step.command} command={step.command} label={step.label} />
									))}
								</div>
							</CollapsiblePanel>
						</Collapsible>
						<div className="dialog-actions">
							<Dialog.Close render={<Button variant="outline" />}>Close</Dialog.Close>
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
