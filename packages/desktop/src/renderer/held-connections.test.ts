import { expect, it } from 'vitest'
import { HeldConnections } from './held-connections.js'

const project = (connection: number | undefined, extra = {}) => ({
	id: 'project',
	status: 'ready' as const,
	trusted: true,
	...(connection === undefined ? {} : { connection }),
	...extra,
})

it('takes the event of a connection the list told of for the one it is', () => {
	const held = new HeldConnections()
	held.listed([project(4)])
	expect(held.told(project(4))).toBe(true)
	// A change of name, which says "ready" again, is not a new connection either.
	expect(held.told(project(4))).toBe(true)
})

it('takes the event for a new connection when the list came before the engine did', () => {
	const held = new HeldConnections()
	held.listed([project(undefined, { status: 'connecting', trusted: false })])
	expect(held.told(project(1))).toBe(false)
	expect(held.told(project(1))).toBe(true)
	held.listed([project(1)])
	expect(held.told(project(1))).toBe(true)
})

it('takes every start, wake, loss and trust for a new connection', () => {
	const held = new HeldConnections()
	held.listed([project(1)])
	expect(held.told(project(2))).toBe(false)
	expect(held.told(project(2, { status: 'error' }))).toBe(false)
	// Lost and heard of again, even were the number the same.
	expect(held.told(project(2))).toBe(false)
	expect(held.told(project(2, { trusted: false }))).toBe(false)
	expect(held.told(project(2))).toBe(false)
	expect(held.told(project(2))).toBe(true)
})

it('does not let a list that is ahead of its events hide a new connection', () => {
	const held = new HeldConnections()
	held.listed([project(1)])
	// The engine was lost and started again, and the list was read before either event arrived.
	held.listed([project(2)])
	expect(held.told(project(1, { status: 'error' }))).toBe(false)
	held.listed([project(2)])
	expect(held.told(project(2))).toBe(false)
})

it('takes a project with no number, which has started no engine, for a new one each time', () => {
	const held = new HeldConnections()
	held.listed([project(undefined)])
	expect(held.told(project(undefined))).toBe(false)
	expect(held.told(project(undefined))).toBe(false)
	expect(held.told(project(3))).toBe(false)
})

it('keeps each project’s connection apart', () => {
	const held = new HeldConnections()
	held.listed([project(1), project(2, { id: 'other' })])
	expect(held.told(project(3))).toBe(false)
	expect(held.told(project(2, { id: 'other' }))).toBe(true)
})
