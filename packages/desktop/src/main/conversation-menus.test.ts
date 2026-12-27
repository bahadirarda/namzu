import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MenuConversations } from '../shared/menu-conversations.js'
import type { StopMenuItem } from './computer-stop-menu.js'
import {
	ConversationMenus,
	MENU_MORE_ROWS,
	MENU_SECTION_ROWS,
	MENU_SETTLE_MS,
	conversationMenuItems,
} from './conversation-menus.js'

const none: MenuConversations = { waiting: [], running: [], unread: [], pinned: [], recent: [] }
const rows = (prefix: string, count: number) =>
	Array.from({ length: count }, (_, at) => ({ id: `${prefix}${at}`, title: `${prefix} ${at}` }))
const flat = (items: StopMenuItem[]): StopMenuItem[] =>
	items.flatMap((item) => [item, ...flat(item.submenu ?? [])])

describe('the conversations in the tray and Dock menus', () => {
	it('opens the conversation of the row chosen, under "More" too', () => {
		const open = vi.fn()
		const items = conversationMenuItems(
			{
				...none,
				waiting: rows('w', MENU_SECTION_ROWS + 2),
				recent: rows('r', MENU_SECTION_ROWS + MENU_MORE_ROWS + 3),
			},
			'darwin',
			open,
		)
		const clickable = flat(items).filter((item) => item.click)
		for (const item of clickable) item.click?.()
		expect(open.mock.calls.map((call) => call[0])).toEqual([
			...rows('w', MENU_SECTION_ROWS).map((row) => row.id),
			...rows('r', MENU_SECTION_ROWS).map((row) => row.id),
			// Everything that waits is listed to the end; the recent ones are cut.
			...rows('w', MENU_SECTION_ROWS + 2)
				.slice(MENU_SECTION_ROWS)
				.map((row) => row.id),
			...rows('r', MENU_SECTION_ROWS + MENU_MORE_ROWS)
				.slice(MENU_SECTION_ROWS)
				.map((row) => row.id),
		])
		expect(clickable.map((item) => item.label?.replace(' ', ''))).toEqual(
			open.mock.calls.map((call) => call[0]),
		)
	})

	it('heads each section that has rows and cuts a long name to one line', () => {
		const items = conversationMenuItems(
			{
				...none,
				running: [{ id: 'a', title: `Fix\n  & ship ${'x'.repeat(80)}` }],
				pinned: rows('p', 1),
			},
			'win32',
			vi.fn(),
		)
		expect(items.map((item) => [item.label, item.enabled, item.type])).toEqual([
			['Running', false, undefined],
			[`Fix && ship ${'x'.repeat(48)}…`, undefined, undefined],
			[undefined, undefined, 'separator'],
			['Pinned', false, undefined],
			['p 0', undefined, undefined],
		])
		expect(conversationMenuItems(none, 'darwin', vi.fn())).toEqual([])
	})
})

describe('when the menus are made again', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())

	it('is once for a burst of changes, and not for a change that reads the same', () => {
		let lists: MenuConversations = none
		const apply = vi.fn()
		const open = vi.fn()
		const menus = new ConversationMenus({
			platform: 'darwin',
			read: () => lists,
			open,
			apply,
			onError: vi.fn(),
		})
		const change = () => {
			menus.changed()
			vi.advanceTimersByTime(MENU_SETTLE_MS)
		}
		change()
		expect(apply).not.toHaveBeenCalled()
		lists = { ...none, recent: rows('r', 1) }
		for (let at = 0; at < 5; at += 1) menus.changed()
		change()
		change()
		expect(apply).toHaveBeenCalledOnce()
		// The same words on another conversation: the row must open the new one.
		lists = { ...none, recent: [{ id: 'other', title: 'r 0' }] }
		change()
		expect(apply).toHaveBeenCalledTimes(2)
		apply.mock.calls[1]?.[0][1].click()
		expect(open).toHaveBeenCalledExactlyOnceWith('other')
		// The last one gone: the rows are taken away.
		lists = none
		change()
		expect(apply).toHaveBeenLastCalledWith([])
	})
})
