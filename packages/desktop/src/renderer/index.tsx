import React from 'react'
import { createRoot } from 'react-dom/client'
import { renderFailureLine } from '../shared/render-failure.js'
import { startBrand } from './brand.js'
import { watchFieldFocus } from './field-focus.js'
import { FirstRunGate } from './first-run-gate.js'
import { startInterfaceFont } from './interface-font.js'
import { TitleTooltips } from './ui/title-tooltips.js'
import { TooltipProvider } from './ui/tooltip.js'
import { WorkspaceHost } from './workspace-host.js'
import './style.css'

startInterfaceFont()
watchFieldFocus(document)
startBrand()

createRoot(document.getElementById('root') as HTMLElement, {
	// A part a boundary replaced with its notice is logged by the type of its error.
	onCaughtError: (error) => console.error(renderFailureLine(error)),
}).render(
	<React.StrictMode>
		<TooltipProvider delay={300} closeDelay={200}>
			<FirstRunGate>
				<WorkspaceHost />
			</FirstRunGate>
			<TitleTooltips />
		</TooltipProvider>
	</React.StrictMode>,
)
