/**
 * How long each conversation has gone unlooked at, and which development servers were stopped for
 * that, to be started again when the person is back. Kept by the application, so it outlasts an
 * engine put to sleep. It is told the time and what is on screen, and does nothing itself.
 */

import type { DevServerRestedView, DevServersView } from '../shared/dev-server-protocol.js'

/** A conversation off screen and doing nothing for this long has its servers stopped. */
export const SERVER_REST_AFTER_MS = 30 * 60_000

export type RestedServer = DevServerRestedView & {
	/** Where its page was, which is not the launch file's address where the port had moved. */
	url?: string | undefined
}

/** `left` is one that could not be started again: it stands stopped, to be restarted by hand. */
type Kept = RestedServer & { state: 'resting' | 'waking' | 'left' }

export class ServerRest {
	/** When each conversation was last on screen or at work. */
	private readonly used = new Map<string, number>()
	/** Since when one never seen so is counted. */
	private readonly known = new Map<string, number>()
	/** Looked into since it was last used: nothing more to stop. */
	private readonly settled = new Set<string>()
	private readonly rested = new Map<string, Map<string, Kept>>()

	use(id: string, now: number): void {
		this.used.set(id, now)
		this.settled.delete(id)
	}

	/** Whether it has gone unlooked at long enough, and has not been looked into since. */
	due(id: string, now: number): boolean {
		const since = this.used.get(id) ?? this.known.get(id)
		if (since === undefined) {
			this.known.set(id, now)
			return false
		}
		return !this.settled.has(id) && now - since >= SERVER_REST_AFTER_MS
	}

	/** Whether somebody used it lately: its folder's servers may be what they use. */
	recent(id: string, now: number): boolean {
		const at = this.used.get(id)
		return at !== undefined && now - at < SERVER_REST_AFTER_MS
	}

	settle(id: string): void {
		this.settled.add(id)
	}

	keep(id: string, servers: readonly RestedServer[]): void {
		if (servers.length === 0) return
		const kept = this.rested.get(id) ?? new Map<string, Kept>()
		for (const server of servers) kept.set(server.name, { ...server, state: 'resting' })
		this.rested.set(id, kept)
	}

	/** The ones to start again now that the person is back; they are waking from here on. */
	wake(id: string): RestedServer[] {
		const resting = [...(this.rested.get(id)?.values() ?? [])].filter(
			(each) => each.state === 'resting',
		)
		for (const each of resting) each.state = 'waking'
		return resting.map(({ state: _state, ...server }) => server)
	}

	woke(id: string, name: string, started: boolean): void {
		const kept = this.rested.get(id)?.get(name)
		if (!kept || kept.state !== 'waking') return
		if (started) this.drop(id, name)
		else kept.state = 'left'
	}

	/** The person ran or stopped it, or it runs again: it is no longer Namzu's to bring back. */
	drop(id: string, name: string): void {
		const kept = this.rested.get(id)
		kept?.delete(name)
		if (kept?.size === 0) this.rested.delete(id)
	}

	/** Lets go of the conversations that are no longer there. */
	prune(there: { has(id: string): boolean }): void {
		for (const map of [this.used, this.known, this.rested] as const)
			for (const id of [...map.keys()]) if (!there.has(id)) map.delete(id)
		for (const id of [...this.settled]) if (!there.has(id)) this.settled.delete(id)
	}

	/**
	 * The servers as the engine told them, with the rested ones shown as ended, to be restarted: an
	 * engine started since knows nothing of them. `fresh` is an answer just given, which also says
	 * that one runs or failed by other hands.
	 */
	show(id: string, view: DevServersView, fresh: boolean): DevServersView {
		const kept = this.rested.get(id)
		if (!kept) return view
		if (fresh)
			for (const [name, each] of [...kept]) {
				const row = view.servers.find((server) => server.name === name)
				const moved = !row || (each.state !== 'waking' && (row.live || row.state !== 'stopped'))
				if (moved) this.drop(id, name)
			}
		return {
			...view,
			servers: view.servers.map((row) => {
				const each = this.rested.get(id)?.get(row.name)
				if (!each || row.live || (row.state !== 'stopped' && each.state !== 'waking')) return row
				// Where its port had moved, what answers on the launch file's says nothing of its page.
				const { busy, ...told } = row
				return {
					...told,
					...(busy && each.port === row.port ? { busy } : {}),
					port: each.port,
					url: each.url ?? row.url,
					state: each.state === 'waking' ? 'starting' : 'stopped',
					ended: true,
					...(each.state === 'resting' ? { rested: true as const } : {}),
				}
			}),
		}
	}
}
