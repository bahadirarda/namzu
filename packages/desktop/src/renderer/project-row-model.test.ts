import { describe, expect, it } from 'vitest'
import type { ConversationView } from '../shared/protocol.js'
import {
	archivableChats,
	chatCountLabel,
	middleEllipsis,
	openFolderLabel,
	pinnedFirst,
	projectCardModel,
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
	it('counts chats', () => {
		expect(chatCountLabel(0)).toBe('0 chats')
		expect(chatCountLabel(1)).toBe('1 chat')
		expect(chatCountLabel(7)).toBe('7 chats')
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
	it('is the name, the chat count, the path and the pin', () => {
		expect(
			projectCardModel({ project: { name: 'App', path: '/work/app' }, chatCount: 7, pinned: true }),
		).toEqual({ name: 'App', chats: '7 chats', path: '/work/app', pinned: true })
	})
})

describe('archivableChats', () => {
	const row = (id: string, projectId: string, palId?: string) =>
		({ id, projectId, ...(palId ? { palId } : {}) }) as ConversationView
	it('takes the project’s own conversations and never a Pal’s', () => {
		const rows = [row('a', 'p1'), row('b', 'p2'), row('c', 'p1', 'pal'), row('d', 'p1')]
		expect(archivableChats(rows, 'p1').map((item) => item.id)).toEqual(['a', 'd'])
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
	it('lists Pin, Edit, Project settings, Open, Archive chats, then the rest, with Remove last and set apart', () => {
		const entries = projectMenuEntries(all)
		expect(entries.map((entry) => entry.label)).toEqual([
			'Pin',
			'Edit',
			'Project settings',
			'Open in File Explorer',
			'Archive chats',
			'Archived conversations',
			'Restart engine',
			'Remove project…',
		])
		expect(entries.map((entry) => entry.key)).toEqual([
			'P',
			'E',
			undefined,
			'O',
			'A',
			undefined,
			undefined,
			undefined,
		])
		const last = entries[entries.length - 1]
		expect(last).toMatchObject({ id: 'remove', destructive: true, separated: true })
	})
	it('reads Unpin for a pinned project and marks Archive chats unavailable with no chats', () => {
		const entries = projectMenuEntries({ ...all, pinned: true, archiveChatsDisabled: true })
		expect(entries[0]?.label).toBe('Unpin')
		expect(entries.find((entry) => entry.id === 'archive')?.disabled).toBe(true)
	})
	it('offers only what the row can do, and Remove alone has no rule above it', () => {
		expect(projectMenuEntries({}).map((entry) => entry.id)).toEqual(['remove'])
		expect(projectMenuEntries({}).at(0)?.separated).toBe(false)
	})
})
