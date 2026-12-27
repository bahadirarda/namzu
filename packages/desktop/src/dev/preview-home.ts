/**
 * `/preview?home=<state>` shows one state of the new conversation with sample data:
 *
 * - `none`: no project at all, nothing made yet.
 * - `project`: the first sample project, no tab.
 * - `empty`: the same with an empty folder.
 * - `chat`: an empty conversation with no project in front.
 * - `pal`: a Pal's empty conversation.
 * - `split`: two panes, a project's empty conversation beside one with no project.
 * - `tabs`: the home-screen start: tabs kept, none selected.
 * - `nomodel`: nothing connected.
 * - `starting`: the project's engine never answers.
 * - `slow`: it answers after 8 seconds, so a message sent before that waits and then goes.
 * - `failed`, `missing`, `gate`: the project turns out unusable after the screen is up.
 */
import type {
	ChatMessage,
	ConversationView,
	DesktopApi,
	DesktopBoot,
	DesktopEvent,
	PalView,
	ProjectView,
	ProviderView,
	WorkspaceView,
} from '../shared/protocol.js'
import { DEFAULT_DESKTOP_SETTINGS } from '../shared/settings-protocol.js'

export const HOME_STATE = new URLSearchParams(location.search).get('home')

interface Sample {
	projects: ProjectView[]
	pals: PalView[]
	conversations: ConversationView[]
	messages: Map<string, ChatMessage[]>
	workspace: WorkspaceView
	available: ProviderView['available']
	emit: (event: DesktopEvent) => void
}

const date = '2026-10-01T09:00:00.000Z'

/** Arranges the sample data for the state asked for, and adds what only a chat or no project needs. */
export function applyPreviewHome(api: DesktopApi, sample: Sample): void {
	const { projects, pals, conversations, messages, workspace } = sample
	let chats = 0
	const openChat = async (): Promise<ProjectView> => {
		const idle = projects.find(
			(item) =>
				item.scratch &&
				!conversations.some(
					(row) => row.projectId === item.id && (messages.get(row.id)?.length ?? 0) > 0,
				),
		)
		if (idle) return structuredClone(idle)
		const chat: ProjectView = {
			id: `sample-chat-${++chats}`,
			name: 'No project',
			path: `/sample/chats/${chats}`,
			trusted: true,
			status: 'ready',
			isChat: true,
			scratch: true,
		}
		projects.push(chat)
		return structuredClone(chat)
	}
	const made: string[] = []
	Object.assign(api, {
		openChat,
		homeProviders: async (): Promise<ProviderView> => ({
			available: HOME_STATE === 'nomodel' ? [] : structuredClone(sample.available),
			selected: null,
		}),
	} satisfies Partial<DesktopApi>)
	// What the app's host would announce (a project or a conversation removed), sent by hand.
	Object.assign(window, { namzuPreviewEmit: sample.emit })
	// What a proof reads: everything the page asked to have made.
	const made_ = window as unknown as { namzuPreviewMade: string[] }
	made_.namzuPreviewMade = made
	const chatOpen = api.openChat as () => Promise<ProjectView>
	api.openChat = async () => {
		made.push('chat')
		return chatOpen()
	}
	const create = api.newConversation
	api.newConversation = async (id) => {
		made.push(`conversation:${id}`)
		return create(id)
	}
	if (!HOME_STATE) return
	// As the app does, a new conversation is a tab of the pane in focus.
	const newConversation = api.newConversation
	api.newConversation = async (id, options) => {
		const view = await newConversation(id)
		const groupId = workspace.layout.windows[0]?.focusedGroupId ?? undefined
		const root = workspace.layout.windows[0]?.root
		const front = root?.kind === 'group' && root.id === groupId ? root.activeTabId : ''
		// Announced and answered at once: the app's host sends the tab just before its reply.
		void api.workspaceAction?.({ kind: 'open', tabId: view.id, groupId })
		// One made behind leaves the tab in front where it was; an empty pane takes it in front.
		if (options?.background && front && groupId)
			void api.workspaceAction?.({ kind: 'activate', groupId, tabId: front })
		return view
	}
	// A sample send takes the words and answers nothing, so the way down can be looked at.
	api.send = async (id, prompt) => {
		// As from the app's host, the echo of the words arrives after the screen has moved on.
		setTimeout(() => sample.emit({ kind: 'prompt', sessionId: id, prompt, at: Date.now() }), 50)
	}

	const window_ = workspace.layout.windows[0]
	const root = window_?.root
	const group = root?.kind === 'group' ? root : undefined
	const tabs = (...ids: string[]) => {
		if (!group) return
		group.tabs = ids
		group.activeTabId = ids[0] ?? ''
	}
	const emptyConversation = (id: string, projectId: string, palId?: string) => {
		conversations.unshift({
			id,
			projectId,
			title: 'New conversation',
			updatedAt: date,
			...(palId ? { palId } : {}),
		})
		messages.set(id, [])
		return id
	}
	const first = projects[0] as ProjectView
	tabs()
	// A connection that is announced a moment after the screen is up, as the app's own start does.
	const later = (change: Partial<ProjectView>, after = 2500) => {
		first.status = 'connecting'
		first.trusted = false
		setTimeout(() => {
			Object.assign(first, change)
			sample.emit({ kind: 'connection', project: structuredClone(first) })
		}, after)
	}
	switch (HOME_STATE) {
		case 'none':
		case 'nomodel':
			projects.length = 0
			conversations.length = 0
			break
		case 'empty':
			first.emptyFolder = true
			break
		case 'chat': {
			const chat: ProjectView = {
				id: 'sample-chat',
				name: 'No project',
				path: '/sample/chats/one',
				trusted: true,
				status: 'ready',
				isChat: true,
				scratch: true,
			}
			projects.push(chat)
			tabs(emptyConversation('sample-chat-thread', chat.id))
			break
		}
		case 'pal': {
			pals.push({
				id: 'sample-pal-1',
				name: 'Sample Pal',
				purpose: 'Keeps an eye on the sample.',
				model: null,
				paused: false,
				revision: 1,
				workspace: '/sample/pals/one',
				createdAt: date,
				updatedAt: date,
			})
			projects.push({
				id: 'project-sample-pal-1',
				name: 'Sample Pal',
				path: '/sample/pals/one',
				trusted: true,
				status: 'ready',
				palId: 'sample-pal-1',
			})
			tabs(emptyConversation('sample-pal-thread', 'project-sample-pal-1', 'sample-pal-1'))
			break
		}
		case 'split': {
			if (!window_ || !group) break
			tabs(emptyConversation('sample-split-project', first.id))
			const chat: ProjectView = {
				id: 'sample-chat',
				name: 'No project',
				path: '/sample/chats/one',
				trusted: true,
				status: 'ready',
				isChat: true,
				scratch: true,
			}
			projects.push(chat)
			const other = emptyConversation('sample-split-chat', chat.id)
			window_.root = {
				kind: 'split',
				id: 'preview-split',
				direction: 'horizontal',
				ratio: 0.5,
				first: group,
				second: { kind: 'group', id: 'preview-second', tabs: [other], activeTabId: other },
			}
			break
		}
		case 'tabs': {
			tabs('sample-thread-1', 'sample-thread-2')
			// The setting as main hands it to the first paint.
			Object.assign(api, {
				boot: {
					launch: true,
					settings: { ...DEFAULT_DESKTOP_SETTINGS, startup: 'home' },
					workspace: structuredClone(workspace),
					projects: structuredClone(projects),
					conversations: structuredClone(conversations.slice(0, 2)),
					collapsedSections: [],
				} satisfies Partial<DesktopBoot> as unknown as DesktopBoot,
			})
			break
		}
		case 'starting':
			first.status = 'connecting'
			first.trusted = false
			break
		case 'slow':
			later({ status: 'ready', trusted: true }, 8000)
			break
		case 'failed':
			later({ status: 'error', error: 'The Namzu runtime did not start.' })
			break
		case 'missing':
			later({ status: 'error', error: 'Folder not found', missing: true })
			break
		case 'gate':
			later({ status: 'ready', trusted: false })
			break
	}
}
