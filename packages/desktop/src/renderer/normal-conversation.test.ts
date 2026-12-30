import { expect, it } from 'vitest'
import type { ProjectView } from '../shared/protocol.js'
import { normalConversationProject } from './normal-conversation.js'

const project = (id: string, patch: Partial<ProjectView> = {}): ProjectView => ({
	id,
	name: id,
	path: `/${id}`,
	trusted: true,
	status: 'ready',
	...patch,
})

it('leaves a Pal for the remembered normal project without inheriting its workspace', () => {
	const normal = project('normal')
	const other = project('other')
	const pal = project('pal', { palId: 'owned-pal' })
	expect(normalConversationProject([other, pal, normal], pal.id, normal.id)).toBe(normal)
	expect(normalConversationProject([pal], pal.id, pal.id)).toBeUndefined()
	expect(normalConversationProject([pal, normal], normal.id, other.id)).toBe(normal)
})

it('does not reuse an untrusted or unavailable folder for a global new chat', () => {
	const unavailable = project('unavailable', { status: 'error' })
	const untrusted = project('untrusted', { trusted: false })
	const chat = project('chat', { isChat: true })
	expect(normalConversationProject([unavailable, untrusted, chat], untrusted.id)).toBe(chat)
	expect(normalConversationProject([unavailable, untrusted], unavailable.id)).toBeUndefined()
})

it('gives each new chat its own folder instead of reusing the last chat folder', () => {
	const scratch = project('scratch', { isChat: true, scratch: true })
	const shared = project('shared', { isChat: true })
	const other = project('other')
	expect(normalConversationProject([other, scratch], scratch.id, other.id)).toBeUndefined()
	expect(normalConversationProject([other, scratch], 'none', scratch.id)).toBeUndefined()
	expect(normalConversationProject([scratch, other], 'none')).toBe(other)
	expect(normalConversationProject([scratch, shared], shared.id)).toBe(shared)
})

it('stays with the project in front while that project is still connecting', () => {
	const front = project('front', { status: 'connecting', trusted: false })
	const other = project('other')
	expect(normalConversationProject([other, front], front.id, other.id)).toBe(front)
	// A chat's own folder is no place to start another chat in, connecting or not.
	const chat = project('chat', { status: 'connecting', isChat: true, scratch: true })
	expect(normalConversationProject([other, chat], chat.id, other.id)).toBeUndefined()
	const pal = project('pal', { status: 'connecting', palId: 'pal-1' })
	expect(normalConversationProject([pal, other], pal.id, other.id)).toBe(other)
})
