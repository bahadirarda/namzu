import { useState } from 'react'
import type { LiveAgentActivity } from '../shared/protocol.js'
import { StopAllButton } from './stop-all-button.js'
import { chipText } from './subagent-pane-model.js'

/** "2 subagents working", above the composer: one opens its panel, several open a small list. */
export function SubagentChip({
	agents,
	open,
	stopAll,
}: {
	agents: readonly LiveAgentActivity[]
	open: (child: string, title: string) => void
	/** Stops every one of them; absent where agents cannot be stopped. */
	stopAll?: () => Promise<unknown>
}) {
	const [list, setList] = useState(false)
	if (agents.length === 0) return null
	const choose = (agent: LiveAgentActivity) => {
		setList(false)
		if (agent.sessionId) open(agent.sessionId, agent.title ?? 'Subagent')
	}
	return (
		<div className="subagent-chip-wrap">
			<button
				type="button"
				className="subagent-chip"
				aria-haspopup={agents.length > 1 ? 'true' : undefined}
				aria-expanded={agents.length > 1 ? list : undefined}
				onClick={() => {
					const only = agents[0]
					if (agents.length === 1 && only) choose(only)
					else setList((shown) => !shown)
				}}
			>
				<span className="subagent-chip-dot" aria-hidden="true" />
				{chipText(agents.length)}
			</button>
			{stopAll && (
				<StopAllButton label="Stop all subagents in this conversation" onStopAll={stopAll} />
			)}
			{list && agents.length > 1 && (
				<ul className="subagent-chip-list">
					{agents.map((agent) => (
						<li key={agent.sessionId}>
							<button type="button" onClick={() => choose(agent)}>
								<span>{agent.title ?? 'Subagent'}</span>
								{agent.activity && <small>{agent.activity}</small>}
							</button>
						</li>
					))}
				</ul>
			)}
		</div>
	)
}
