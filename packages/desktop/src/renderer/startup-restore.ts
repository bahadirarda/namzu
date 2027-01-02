import type { ProjectIcon } from '../shared/project-settings-protocol.js'
import type {
	ConversationUnreadView,
	ConversationView,
	DesktopBoot,
	ProjectView,
} from '../shared/protocol.js'
import type { SidebarArrangement } from '../shared/sidebar-arrangement.js'
import type { SidebarFilter, SidebarSectionId, SidebarView } from '../shared/sidebar-sections.js'
import type { SidebarSnapshot } from '../shared/sidebar-snapshot.js'

/**
 * The pre-paint snapshot main handed to this page, and the one-time right to seed state from
 * it. Only the panes mounted by the launch commit may use it: a pane opened later would start
 * from data that is already stale, and reads the live state instead.
 */
let boot: DesktopBoot | undefined
let seedable = false
export function adoptBoot(value: DesktopBoot | undefined): void {
	boot = value
	seedable = value?.launch === true
	sidebar = value && {
		projects: value.projects,
		tabs: value.conversations,
		snapshot: value.sidebar,
		collapsedSections: value.collapsedSections ?? [],
		sidebarFilter: value.sidebarFilter,
		sidebarView: value.sidebarView,
		sidebarArrangement: value.sidebarArrangement,
		projectPins: value.projectPins,
		archivedProjects: value.archivedProjects,
		projectIcons: value.projectIcons,
		unread: value.unread,
	}
}
export function launchSeed(): DesktopBoot | undefined {
	return seedable ? boot : undefined
}
export function settleLaunchSeed(): void {
	seedable = false
}

/**
 * What the sidebar draws on its very first frame. Unlike the launch seed it is offered to every
 * pane that mounts, a reload and a page that comes back from Settings included, because it
 * follows the live lists: the pane that last changed them leaves its picture here. It only
 * ever fills the sidebar; the live reads reconcile it in place and nothing else reads it.
 */
export interface SidebarSeed {
	projects: ProjectView[]
	/** The saved views of the conversations open as tabs, which say which project is in front. */
	tabs: ConversationView[]
	snapshot?: SidebarSnapshot
	collapsedSections: SidebarSectionId[]
	sidebarFilter?: SidebarFilter
	sidebarView?: SidebarView
	sidebarArrangement?: SidebarArrangement
	projectPins?: readonly string[]
	archivedProjects?: readonly string[]
	projectIcons?: Readonly<Record<string, ProjectIcon>>
	unread?: ConversationUnreadView
}
let sidebar: SidebarSeed | undefined
export function sidebarSeed(): SidebarSeed | undefined {
	return sidebar
}
export function rememberSidebar(update: Partial<SidebarSeed>): void {
	sidebar = { projects: [], tabs: [], collapsedSections: [], ...sidebar, ...update }
}

export type RestoreDecision = 'restore' | 'home'

/**
 * What the pane shows while its saved tab is being brought back.
 *
 * Only the restore the pane starts with counts. A conversation opened after it draws what is
 * known of it at once: its saved messages, or the transcript's own wait for one never read.
 *
 * - `restore`: a skeleton of the conversation. Never the home composer, the welcome or an
 *   empty project home: those say "nothing here" about a tab that is coming back.
 * - `home`: the person asked to start on the home screen, there is no tab to restore, the
 *   restore has finished, or it cannot finish (the tab's folder failed to open, or the load
 *   reported an error) and the ordinary screens carry the explanation. So does a box in use: what
 *   is typed must not lose the box it is typed in.
 */
export function restoreDecision(input: {
	/** The saved setting; unknown until the snapshot or the settings read arrives. */
	startupHome: boolean
	activeTabId: string
	restoring: boolean
	/** The pane's first restore is over: what is read now is a conversation being switched to. */
	restored?: boolean
	/** The load of the active tab already failed. */
	failed: boolean
	/** The box on screen goes on with this tab, see `boxGoesOn`. */
	boxInUse?: boolean
	/** The active tab's folder, when known. */
	tabProject?: { status: 'connecting' | 'ready' | 'error'; trusted: boolean }
}): RestoreDecision {
	if (input.startupHome || !input.activeTabId || !input.restoring || input.restored) return 'home'
	if (input.failed || input.boxInUse) return 'home'
	const folder = input.tabProject
	// A folder that failed to open, or that is not trusted here, will not restore: its own
	// screen (the error, or the trust dialog) says why.
	if (folder && (folder.status === 'error' || (folder.status === 'ready' && !folder.trusted)))
		return 'home'
	return 'restore'
}

/**
 * A saved tab in a folder that is connected and trusted is opened from what was saved of it, without
 * waiting for the lists of conversations: main holds every saved tab of an open project and reads it
 * from that project alone, while a list is read from the logs of every conversation in it. A folder
 * that is not trusted or is gone keeps its own screen, so those still wait.
 */
export function opensBeforeList(
	saved: ConversationView | undefined,
	folder: ProjectView | undefined,
): saved is ConversationView {
	return Boolean(
		saved && !saved.palId && folder?.status === 'ready' && folder.trusted && !folder.missing,
	)
}

/**
 * The box on screen stays, and takes words, while the tab in front is read: for the chat of a new
 * project, whose home shows until the chat is read, for a conversation the person picked, once it
 * is the one shown, and for a conversation that is only read again after its engine came back.
 */
export function boxGoesOn(input: {
	activeTabId: string
	sessionId: string
	/** The chat a new project is about to show. */
	arriving: string
	/** The conversation this pane last read to its end. */
	read: string
	/** The conversation last picked here; a saved tab brought back at a start is not one. */
	picked: string
	failed: boolean
}): boolean {
	if (!input.activeTabId || input.failed) return false
	return (
		input.activeTabId === input.arriving ||
		(input.activeTabId === input.sessionId &&
			(input.sessionId === input.read || input.sessionId === input.picked))
	)
}
