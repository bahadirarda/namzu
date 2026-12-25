import { useEffect, useState } from 'react'
import type { DesktopApi, LiveAgentActivity } from '../shared/protocol.js'

/** The agents the engine runs for this conversation, polled once a second while any of them works. */
export function useBackgroundAgents(api: DesktopApi, owner: string, watch: string | undefined) {
	const [snapshot, setSnapshot] = useState<{
		owner: string
		live: Map<string, LiveAgentActivity>
	}>()
	useEffect(() => {
		if (!watch || !api.listAgents) return
		let closed = false
		let timer: ReturnType<typeof setTimeout> | undefined
		const refresh = async () => {
			try {
				const result = await api.listAgents?.(owner)
				if (closed || !result || result.asleep) return
				const live = new Map<string, LiveAgentActivity>()
				for (const child of result.live) {
					if (child.sessionId) live.set(`session:${child.sessionId}`, child)
					if (child.toolUseId) live.set(`tool:${child.toolUseId}`, child)
				}
				setSnapshot({ owner, live })
				if (result.live.some((child) => child.running))
					timer = setTimeout(() => void refresh(), 1000)
			} catch {
				// The next conversation or launch takes a fresh snapshot.
			}
		}
		void refresh()
		return () => {
			closed = true
			clearTimeout(timer)
		}
	}, [api, owner, watch])
	return snapshot?.owner === owner ? snapshot.live : undefined
}
