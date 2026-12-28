import { useEffect } from 'react'
import { ConnectorTools } from './connector-tools.js'
import type { ConnectorRowModel } from './customize-model.js'
import { DetailFrame, Tile } from './customize-parts.js'
import { PlugIcon } from './icons.js'
import { McpServersRows } from './mcp-servers-section.js'
import { Switch } from './settings-row.js'
import type { McpServersControls } from './use-mcp-servers.js'
import type { UserMcpServersControls } from './use-user-mcp-servers.js'

/**
 * One connector on the Plugins page: the switch plugins have, then where it stands, with approval,
 * test, sign-in and, for one of the person's own, Edit and Remove.
 */
export function ConnectorDetail({
	connector,
	servers,
	own,
	on,
	onSwitch,
	switchDisabled,
	fixed,
	everywhere,
	onBack,
}: {
	connector: ConnectorRowModel
	servers: McpServersControls
	own?: UserMcpServersControls
	on: boolean
	/** Absent where the engine has no switch, or this server has none. */
	onSwitch?: (on: boolean) => void
	switchDisabled: boolean
	/** Set outside the person's settings. */
	fixed: boolean
	/** Its switch is not one project's. */
	everywhere: boolean
	onBack: () => void
}) {
	const clearError = own?.clearError
	// A refusal about another connector does not follow the person here.
	// biome-ignore lint/correctness/useExhaustiveDependencies: once for each connector opened.
	useEffect(() => clearError?.(), [connector.name])
	// Listing tools starts the server, so only for one that is in use and would start.
	const entry = servers.view?.servers.find((server) => server.name === connector.name)
	const listable =
		on && entry && (entry.state === 'connected' || entry.state === 'idle') && !entry.off
	return (
		<DetailFrame
			backLabel="Plugins"
			onBack={onBack}
			tile={<Tile icon={PlugIcon} size={44} />}
			title={connector.name}
			subtitle={`${connector.type} connector · ${connector.source}`}
			note={
				fixed
					? 'Set outside your settings, so it has no switch.'
					: !on
						? `Turned off${everywhere ? ' in every project' : ''}. Nothing starts it until you turn it on.`
						: everywhere && onSwitch
							? 'Its switch applies to every project.'
							: undefined
			}
			actions={
				onSwitch && (
					<Switch
						label={`Use ${connector.name}`}
						checked={on}
						disabled={switchDisabled}
						onChange={onSwitch}
					/>
				)
			}
		>
			<div className="customize-panel">
				<McpServersRows servers={servers} own={own} only={connector.name} />
				{listable && servers.rowActions?.tools && (
					<ConnectorTools key={connector.name} name={connector.name} actions={servers.rowActions} />
				)}
			</div>
		</DetailFrame>
	)
}
