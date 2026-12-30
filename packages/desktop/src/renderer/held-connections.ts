import type { ProjectView } from '../shared/protocol.js'

type Said = Pick<ProjectView, 'id' | 'status' | 'trusted' | 'connection'>

/** The number a pane can read from: that of a connected, trusted project. */
const readable = (project: Said): number | undefined =>
	project.status === 'ready' && project.trusted ? project.connection : undefined

/**
 * Which engine connection a pane already reads each project from. The list of projects and the
 * "ready" event both tell of the same connection, in either order: the second one to arrive says
 * nothing new, and what was read since the first is still right. A connection that was lost, started
 * again or trusted anew is another one, and what came from the last has to be read again.
 */
export class HeldConnections {
	/** A project heard of has an entry; without a number there is nothing to read from. */
	private readonly held = new Map<string, number | undefined>()

	/**
	 * The list tells of a project first, or not at all: for one already heard of, a new number stays
	 * unsaid here, so its event is still taken for the new connection it is.
	 */
	listed(projects: readonly Said[]): void {
		for (const project of projects) {
			const number = readable(project)
			if (number !== undefined && !this.held.has(project.id)) this.held.set(project.id, number)
		}
	}

	/** Takes in a connection event; true when it tells of the connection already held. */
	told(project: Said): boolean {
		const number = readable(project)
		const same = number !== undefined && this.held.get(project.id) === number
		this.held.set(project.id, number)
		return same
	}
}
