/**
 * The Overview: the one long-lived conversation a project has when the coordinator is on, and the
 * gate every thread tool passes first. A thread is a teammate (see `../teams`) that carries a project
 * id; only the Overview of a project may start, message, stop or read one.
 *
 * The switch is the `coordinator.enabled` setting, the person's own (a repository cannot turn it on,
 * for the same reason it cannot turn on teammates: a project must not start helpers that spend a
 * person's limit).
 */

/** Whether a project may have an Overview: on unless the person's own config says `false`. */
export function coordinatorOn(
	config: { readonly coordinator?: { readonly enabled?: boolean } } | undefined,
): boolean {
	return config?.coordinator?.enabled !== false
}

/** The project an Overview belongs to. */
export interface ProjectRef {
	/** The app's id for the project; a thread carries it. */
	readonly id: string
	readonly name: string
	/** What the person wrote under "What do you want to work on?", when anything. */
	readonly goal?: string
}

/** Where a conversation stands: what the host knows about it right now, read at every call. */
export interface OverviewSource {
	/** The `coordinator.enabled` setting, read now. */
	readonly enabled: () => boolean
	/** The project this conversation is the Overview of, or undefined when it is not one. */
	readonly of: () => ProjectRef | undefined
}

export type OverviewGate =
	| { readonly ok: true; readonly project: ProjectRef }
	| { readonly ok: false; readonly reason: string }

export const OVERVIEW_OFF_TEXT =
	'The project overview is off. Turn on "Project overview and threads" in Settings, under Projects, to use threads.'
export const NOT_AN_OVERVIEW_TEXT =
	'Threads are started and managed from a project’s Overview conversation, and this conversation is not one. Do the work yourself, or ask the person to open the Overview.'
export const UNKNOWN_PROJECT_TEXT =
	'This Overview does not belong to a project Namzu knows, so a thread has nowhere to belong. Ask the person to open the Overview from the project again.'

/** The one question every thread tool asks before it does anything. */
export function overviewGate(source: OverviewSource): OverviewGate {
	if (!source.enabled()) return { ok: false, reason: OVERVIEW_OFF_TEXT }
	const project = source.of()
	if (project === undefined) return { ok: false, reason: NOT_AN_OVERVIEW_TEXT }
	if (project.id.trim().length === 0) return { ok: false, reason: UNKNOWN_PROJECT_TEXT }
	return { ok: true, project }
}
