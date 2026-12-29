import { describe, expect, it } from 'vitest'
import type { ThreadState } from '../shared/projection.js'
import type { ConversationView } from '../shared/protocol.js'
import {
	archivableChats,
	canOpenProjectFolder,
	chatCountLabel,
	middleEllipsis,
	openFolderLabel,
	pinnedFirst,
	projectAttention,
	projectCardModel,
	projectChats,
	projectMenuEntries,
	projectMenuKeyFor,
} from './project-row-model.js'

const keys = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }

describe('labels', () => {
	it('names the file manager by platform', () => {
		expect(openFolderLabel('Win32')).toBe('Open in File Explorer')
		expect(openFolderLabel('MacIntel')).toBe('Reveal in Finder')
		expect(openFolderLabel('Linux x86_64')).toBe('Open in File Manager')
		expect(openFolderLabel('')).toBe('Open in File Manager')
	})
	// One word "conversation" (.changeset/one-word-conversation-desktop.md).
	it('counts conversations', () => {
		expect(chatCountLabel(0)).toBe('0 conversations')
		expect(chatCountLabel(1)).toBe('1 conversation')
		expect(chatCountLabel(7)).toBe('7 conversations')
	})
	it('keeps both ends of a long path', () => {
		const path = 'C:\\Users\\someone\\Documents\\Projects\\a-rather-long-project-name\\app'
		const short = middleEllipsis(path, 30)
		expect([...short]).toHaveLength(30)
		expect(short.startsWith('C:\\Users')).toBe(true)
		expect(short.endsWith('app')).toBe(true)
		expect(short).toContain('\u2026')
		expect(middleEllipsis('/work/app', 30)).toBe('/work/app')
	})
})

describe('projectCardModel', () => {
	it('is the name, the conversation count, the path and the pin', () => {
		expect(
			projectCardModel({ project: { name: 'App', path: '/work/app' }, chatCount: 7, pinned: true }),
		).toEqual({ name: 'App', chats: '7 conversations', path: '/work/app', pinned: true })
	})
})

describe('archivableChats', () => {
	const row = (id: string, projectId: string, palId?: string) =>
		({ id, projectId, ...(palId ? { palId } : {}) }) as ConversationView
	it('takes the project’s own conversations and never a Pal’s', () => {
		const rows = [row('a', 'p1'), row('b', 'p2'), row('c', 'p1', 'pal'), row('d', 'p1')]
		expect(archivableChats(rows, 'p1').map((item) => item.id)).toEqual(['a', 'd'])
	})
	it('leaves out a conversation nothing was sent in, which has nothing to archive', () => {
		const rows = [{ ...row('unsent', 'p1'), unsent: true as const }, row('a', 'p1')]
		expect(archivableChats(rows, 'p1').map((item) => item.id)).toEqual(['a'])
		// Its row is still one of the project's conversations.
		expect(projectChats(rows, 'p1').map((item) => item.id)).toEqual(['unsent', 'a'])
	})
	it('takes the project’s own chat only once something is in it', () => {
		const chat = { ...row('chat', 'p1'), overview: true as const, unsent: true as const }
		const rows = [chat, row('a', 'p1')]
		const ids = (list: ConversationView[], written?: (id: string) => boolean) =>
			archivableChats(list, 'p1', written).map((item) => item.id)
		expect(ids(rows)).toEqual(['a'])
		expect(ids(rows, (id) => id === 'chat')).toEqual(['chat', 'a'])
		expect(ids([{ ...chat, replied: true }])).toEqual(['chat'])
		expect(ids([{ ...chat, greeted: true }])).toEqual(['chat'])
		// Sent to and never answered: its log holds the message, so it can be archived.
		expect(ids([{ ...row('chat', 'p1'), overview: true as const }])).toEqual(['chat'])
	})
})

describe('pinnedFirst', () => {
	it('puts pinned projects first and keeps each group’s order', () => {
		const items = [{ path: '/a' }, { path: '/b' }, { path: '/c' }, { path: '/d' }]
		expect(pinnedFirst(items, new Set(['/c', '/b'])).map((item) => item.path)).toEqual([
			'/b',
			'/c',
			'/a',
			'/d',
		])
		expect(pinnedFirst(items, new Set())).toEqual(items)
	})
})

describe('projectMenuKeyFor', () => {
	it('answers P, E, O and A in either case and nothing else', () => {
		expect(projectMenuKeyFor({ key: 'p', ...keys })).toBe('pin')
		expect(projectMenuKeyFor({ key: 'E', ...keys })).toBe('edit')
		expect(projectMenuKeyFor({ key: 'o', ...keys })).toBe('open')
		expect(projectMenuKeyFor({ key: 'a', ...keys })).toBe('archive')
		expect(projectMenuKeyFor({ key: 'x', ...keys })).toBeUndefined()
		expect(projectMenuKeyFor({ key: 'p', ...keys, ctrlKey: true })).toBeUndefined()
		expect(projectMenuKeyFor({ key: 'Enter', ...keys })).toBeUndefined()
	})
})

describe('projectMenuEntries', () => {
	const all = {
		onPin: 1,
		onEdit: 1,
		onSettings: 1,
		onOpenFolder: 1,
		openFolderLabel: 'Open in File Explorer',
		onArchiveChats: 1,
		onArchived: 1,
		onRestart: 1,
	}
	it('lists Pin, Edit, Open, Archive conversations, then the rest, with Remove last and set apart', () => {
		const entries = projectMenuEntries(all)
		expect(entries.map((entry) => entry.label)).toEqual([
			'Pin',
			'Edit',
			'Open in File Explorer',
			'Archive conversations',
			'Archived conversations',
			'Restart engine',
			'Remove project…',
		])
		expect(entries.map((entry) => entry.key)).toEqual([
			'P',
			'E',
			'O',
			'A',
			undefined,
			undefined,
			undefined,
		])
		const last = entries[entries.length - 1]
		expect(last).toMatchObject({ id: 'remove', destructive: true, separated: true })
	})
	it('reads Unpin for a pinned project and marks Archive conversations unavailable with none', () => {
		const entries = projectMenuEntries({ ...all, pinned: true, archiveChatsDisabled: true })
		expect(entries[0]?.label).toBe('Unpin')
		expect(entries.find((entry) => entry.id === 'archive')?.disabled).toBe(true)
	})
	it('offers only what the row can do, and Remove alone has no rule above it', () => {
		expect(projectMenuEntries({}).map((entry) => entry.id)).toEqual(['remove'])
		expect(projectMenuEntries({}).at(0)?.separated).toBe(false)
	})
})

describe('what a project says about its conversations', () => {
	const view = (id: string) => ({ id, projectId: 'p' }) as ConversationView
	const waiting = (name = 'run_command') =>
		({
			running: true,
			permissions: [{ calls: [{ name }] }],
			queued: [],
		}) as unknown as ThreadState
	const running = { running: true, permissions: [], queued: [] } as unknown as ThreadState

	it('says nothing when no conversation needs anything', () => {
		expect(projectAttention([view('a')], {}, undefined)).toBeUndefined()
		expect(projectAttention([], {}, undefined)).toBeUndefined()
	})
	it('puts a waiting approval over running work and a new reply', () => {
		const result = projectAttention(
			[view('a'), view('b'), view('c')],
			{ a: running, b: waiting() },
			new Set(['c']),
		)
		expect(result).toMatchObject({ kind: 'waiting', count: 1 })
		expect(result?.label).toBe('A conversation is waiting for you')
	})
	it('counts approvals and questions together and says the count in the label', () => {
		const result = projectAttention(
			[view('a'), view('b')],
			{ a: waiting(), b: waiting('ask_user_question') },
			undefined,
		)
		expect(result).toMatchObject({ kind: 'waiting', count: 2 })
		expect(result?.label).toBe('2 conversations are waiting for you')
	})
	it('falls back to running, then a new reply', () => {
		expect(projectAttention([view('a')], { a: running }, undefined)?.kind).toBe('running')
		expect(projectAttention([view('a'), view('b')], {}, new Set(['a', 'b']))?.count).toBe(2)
	})
	it('shows nothing once the marks are turned off, like the rows', () => {
		expect(projectAttention([view('a')], { a: waiting() }, undefined, false)).toBeUndefined()
	})
	it('reaches the hover card in words', () => {
		const attention = projectAttention([view('a')], { a: waiting() }, undefined)
		const card = projectCardModel({
			project: { name: 'Docs', path: '/home/x/docs' },
			chatCount: 1,
			pinned: false,
			attention,
		})
		expect(card.attention).toBe('A conversation is waiting for you')
	})
})

describe('opening a project folder', () => {
	const project = { trusted: true, status: 'ready' as const }

	it('is offered only for a project that is trusted, up and still there', () => {
		expect(canOpenProjectFolder(project)).toBe(true)
		expect(canOpenProjectFolder({ ...project, trusted: false })).toBe(false)
		expect(canOpenProjectFolder({ ...project, status: 'connecting' })).toBe(false)
		expect(canOpenProjectFolder({ ...project, missing: true })).toBe(false)
	})
})
