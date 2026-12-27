import { expect, it } from 'vitest'
import { type LibraryHost, type LibraryProject, libraryView } from './library.js'

const projects: LibraryProject[] = [
	{ id: 'app', path: '/work/app', name: 'app' },
	{ id: 'docs', path: '/work/app/docs', name: 'docs' },
	{ id: 'chat', path: '/data/chats/1', name: '1', chat: true },
]
const file = (path: string, at: string, sessionId = 's') => ({
	path,
	sessionId,
	at,
	title: `Conversation ${sessionId}`,
})
const host = (over: Partial<LibraryHost> = {}): LibraryHost => ({
	listedId: (_project, id) => id,
	removed: () => undefined,
	...over,
})
const early = '2026-09-01T10:00:00.000Z'
const late = '2026-09-02T10:00:00.000Z'

it('lists a file two projects report once, under the later conversation', () => {
	const view = libraryView(
		{
			folders: [
				{ folder: '/work/app', files: [file('/work/app/docs/a.md', early, 'first')] },
				{ folder: '/work/app/docs', files: [file('/work/app/docs/a.md', late, 'second')] },
			],
		},
		projects,
		host(),
	)
	expect(view.files).toMatchObject([{ name: 'a.md', sessionId: 'second', projectId: 'docs' }])
})

it('lets the folder that holds a file name it when two folders share a history', () => {
	const view = libraryView(
		{
			folders: [
				{ folder: '/work/app/docs', files: [file('/work/app/x.ts', late)] },
				{ folder: '/work/app', files: [file('/work/app/x.ts', late)] },
				{ folder: '/work/app/docs', files: [file('/work/app/x.ts', late)] },
			],
		},
		projects,
		host(),
	)
	expect(view.files).toMatchObject([{ projectId: 'app' }])
})

it('leaves out what a deleted conversation made and marks an archived one', () => {
	const view = libraryView(
		{
			folders: [
				{
					folder: '/work/app',
					files: [file('/work/app/deleted', late, 'd'), file('/work/app/kept', early, 'a')],
				},
			],
		},
		projects,
		host({
			listedId: (_project, id) => `screen-${id}`,
			removed: (id) => (id === 'screen-d' ? false : id === 'screen-a' ? true : undefined),
		}),
	)
	expect(view.files).toMatchObject([{ name: 'kept', sessionId: 'screen-a', archived: true }])
})

it('opens under the project the app has the conversation in, and names no chat folder', () => {
	const view = libraryView(
		{
			folders: [
				{
					folder: '/work/app',
					files: [file('/work/app/a', late, 'moved'), file('/work/app/b', early, 'own')],
				},
			],
		},
		projects,
		host({ owner: (id) => (id === 'moved' ? 'chat' : undefined) }),
	)
	expect(view.files[0]).toMatchObject({ projectId: 'chat' })
	expect(view.files[0]).not.toHaveProperty('projectName')
	expect(view.files[1]).toMatchObject({ projectId: 'app', projectName: 'app' })
})

it('puts the newest first, skips rows that are no file, and names what could not be read', () => {
	const view = libraryView(
		{
			folders: [
				{
					folder: '/work/app',
					files: [
						file('/work/app/old', early),
						{ path: '/work/app/no-session', at: late },
						{ path: '/work/app/no-time', sessionId: 's', at: 'soon' },
						file('/work/app/new', late),
					],
				},
				{ folder: '/elsewhere', files: [file('/elsewhere/x', late)] },
			],
			failed: ['/work/app/docs', '/elsewhere'],
		},
		projects,
		host(),
	)
	expect(view.files.map((item) => item.name)).toEqual(['new', 'old'])
	expect(view.failed).toEqual(['docs'])
})
