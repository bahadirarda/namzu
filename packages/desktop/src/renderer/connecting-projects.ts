import type { ProjectView } from '../shared/protocol.js'

/**
 * Waits for a project whose engine is still starting: a conversation asked for beside this pane or in
 * a window of its own is made there once it can be, instead of in another project that happens to be
 * ready. What the pane itself is owed by such a project is `OwedPlace` in app.tsx.
 */
export class ConnectingProjects {
	private projects: readonly ProjectView[] = []
	private readonly waiting = new Map<string, ((project: ProjectView | undefined) => void)[]>()

	/** What the window knows of its projects now. */
	set(projects: readonly ProjectView[]): void {
		this.projects = projects
		for (const [id, resolve] of [...this.waiting]) {
			const project = projects.find((item) => item.id === id)
			if (project?.status === 'connecting') continue
			this.waiting.delete(id)
			for (const done of resolve) done(project)
		}
	}

	/** The project as it is once it is not connecting any more; nothing when it has gone. */
	settled(id: string): Promise<ProjectView | undefined> {
		const project = this.projects.find((item) => item.id === id)
		if (project?.status !== 'connecting') return Promise.resolve(project)
		return new Promise((resolve) => {
			this.waiting.set(id, [...(this.waiting.get(id) ?? []), resolve])
		})
	}
}
