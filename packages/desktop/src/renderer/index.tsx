import React from 'react'
import { createRoot } from 'react-dom/client'
import { startBrand } from './brand.js'
import { FirstRunGate } from './first-run-gate.js'
import { startInterfaceFont } from './interface-font.js'
import { TooltipProvider } from './ui/tooltip.js'
import { WorkspaceHost } from './workspace-host.js'
import './style.css'

startInterfaceFont()
startBrand()

createRoot(document.getElementById('root') as HTMLElement).render(
	<React.StrictMode>
		<TooltipProvider delay={250}>
			<FirstRunGate>
				<WorkspaceHost />
			</FirstRunGate>
		</TooltipProvider>
	</React.StrictMode>,
)
