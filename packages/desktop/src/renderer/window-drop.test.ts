import { afterEach, expect, it, vi } from 'vitest'
import {
	DROP_NO_CONVERSATION,
	DROP_PROMPT,
	carriesFiles,
	dropBoxKey,
	dropKeyOnceMade,
	installWindowDrop,
	waitingDropsFor,
	windowDrop,
} from './window-drop.js'

type Listener = (event: Event) => void
function fakeWindow() {
	const listeners = new Map<string, Listener[]>()
	return {
		addEventListener: (name: string, handler: Listener) =>
			listeners.set(name, [...(listeners.get(name) ?? []), handler]),
		removeEventListener: (name: string, handler: Listener) =>
			listeners.set(
				name,
				(listeners.get(name) ?? []).filter((item) => item !== handler),
			),
		fire(name: string, event: object) {
			for (const handler of listeners.get(name) ?? []) handler(event as Event)
		},
	} as unknown as Pick<Window, 'addEventListener' | 'removeEventListener'> & {
		fire: (name: string, event: object) => void
	}
}
function drag(types: string[], files: File[] = [], relatedTarget: unknown = {}) {
	return {
		dataTransfer: { types, files, dropEffect: 'none' },
		clientX: 40,
		clientY: 60,
		relatedTarget,
		preventDefault: vi.fn(),
	}
}
let off: (() => void) | undefined
afterEach(() => {
	off?.()
	off = undefined
	vi.useRealTimers()
})

it('lights up only for file drags', () => {
	expect(carriesFiles(drag(['Files']).dataTransfer as unknown as DataTransfer)).toBe(true)
	expect(
		carriesFiles(drag(['text/plain', 'text/uri-list']).dataTransfer as unknown as DataTransfer),
	).toBe(false)
	const win = fakeWindow()
	off = installWindowDrop(win)
	win.fire('dragenter', drag(['text/plain']))
	expect(windowDrop.snapshot().active).toBe(false)
})

it('shows the prompt anywhere in the window and hands every dropped file to the composer', () => {
	const win = fakeWindow()
	off = installWindowDrop(win)
	const onFiles = vi.fn()
	const unregister = windowDrop.register({ onFiles })
	const files = ['a.png', 'b.png', 'c.png'].map((name) => new File(['x'], name))
	win.fire('dragenter', drag(['Files']))
	expect(windowDrop.snapshot()).toMatchObject({ active: true, message: DROP_PROMPT })
	const over = drag(['Files'])
	win.fire('dragover', over)
	expect(over.preventDefault).toHaveBeenCalled()
	expect(over.dataTransfer.dropEffect).toBe('copy')
	const drop = drag(['Files'], files)
	win.fire('drop', drop)
	expect(drop.preventDefault).toHaveBeenCalled()
	expect(onFiles).toHaveBeenCalledExactlyOnceWith(files)
	expect(windowDrop.snapshot().active).toBe(false)
	unregister()
})

it('goes away when the drag leaves the window or Escape is pressed', () => {
	const win = fakeWindow()
	off = installWindowDrop(win)
	win.fire('dragenter', drag(['Files']))
	win.fire('dragleave', drag(['Files'], [], null))
	expect(windowDrop.snapshot().active).toBe(false)
	// Crossing between child elements (leave with no related element, pointer inside) keeps it lit.
	win.fire('dragenter', drag(['Files']))
	win.fire('dragenter', drag(['Files']))
	win.fire('dragleave', drag(['Files'], [], null))
	expect(windowDrop.snapshot().active).toBe(true)
	win.fire('dragleave', { ...drag(['Files'], [], null), clientX: -1 })
	expect(windowDrop.snapshot().active).toBe(false)
	win.fire('dragenter', drag(['Files']))
	win.fire('keydown', { key: 'Escape' })
	expect(windowDrop.snapshot().active).toBe(false)
})

it('says plainly when files cannot be attached and never hands them over', () => {
	vi.useFakeTimers()
	const win = fakeWindow()
	off = installWindowDrop(win)
	win.fire('dragenter', drag(['Files']))
	expect(windowDrop.snapshot().message).toBe(DROP_NO_CONVERSATION)
	const onFiles = vi.fn()
	const unregister = windowDrop.register({
		blocked: 'Wait for the message to finish sending.',
		onFiles,
	})
	const drop = drag(['Files'], [new File(['x'], 'a.png')])
	win.fire('drop', drop)
	expect(drop.preventDefault).toHaveBeenCalled()
	expect(onFiles).not.toHaveBeenCalled()
	expect(windowDrop.snapshot().refusal).toBe('Wait for the message to finish sending.')
	vi.advanceTimersByTime(4000)
	expect(windowDrop.snapshot().refusal).toBeUndefined()
	unregister()
})

it('says how many files will be attached and where, and does not redraw when the pointer moves', () => {
	const win = fakeWindow()
	off = installWindowDrop(win)
	const area = { getBoundingClientRect: () => ({ left: 260, top: 0, width: 700, height: 600 }) }
	const unregister = windowDrop.register({
		onFiles: vi.fn(),
		area: () => area as unknown as Element,
	})
	const three = {
		...drag(['Files']),
		dataTransfer: {
			types: ['Files'],
			files: [],
			dropEffect: 'none',
			items: [{ kind: 'file' }, { kind: 'file' }, { kind: 'file' }],
		},
	}
	win.fire('dragenter', three)
	expect(windowDrop.snapshot()).toMatchObject({
		message: 'Drop 3 files to attach',
		refusing: false,
		area: { left: 260, top: 0, width: 700, height: 600 },
	})
	const before = windowDrop.snapshot()
	win.fire('dragover', { ...three, clientX: 300, clientY: 90 })
	expect(windowDrop.snapshot()).toBe(before)
	unregister()
})

it('shows the reason in the middle instead of the invitation, and leaves a pane that took the drop alone', () => {
	const win = fakeWindow()
	off = installWindowDrop(win)
	const unregister = windowDrop.register({
		blocked: 'Namzu is not connected yet.',
		onFiles: vi.fn(),
	})
	win.fire('dragenter', drag(['Files']))
	expect(windowDrop.snapshot()).toMatchObject({
		message: 'Namzu is not connected yet.',
		refusing: true,
	})
	win.fire('dragover', { ...drag(['Files']), defaultPrevented: true })
	expect(windowDrop.snapshot().active).toBe(false)
	unregister()
	const onFiles = vi.fn()
	const again = windowDrop.register({ onFiles })
	win.fire('drop', { ...drag(['Files'], [new File(['x'], 'a.txt')]), defaultPrevented: true })
	expect(onFiles).not.toHaveBeenCalled()
	again()
})

it('gives waiting files to their own conversation and says so when another took its place', () => {
	vi.useFakeTimers()
	const waiting = { sessionId: 'a', files: [{ name: 'notes.txt' } as File] }
	expect(waitingDropsFor(waiting, 'a')).toEqual(waiting.files)
	expect(windowDrop.snapshot().refusal).toBeUndefined()
	expect(waitingDropsFor(waiting, 'b')).toEqual([])
	expect(windowDrop.snapshot().refusal).toContain('weren’t added')
	vi.runAllTimers()
	vi.useRealTimers()
})

it("keeps files waiting on the home's box when another place is picked for it", () => {
	const one = 'project:one:workspace:w:g'
	const two = 'project:two:workspace:w:g'
	expect(dropBoxKey('', one)).toBe(dropBoxKey('', two))
	expect(dropBoxKey('', 'restored')).toBe(dropBoxKey('restored', 'restored'))
	expect(dropBoxKey('', 'restored')).not.toBe(dropBoxKey('another', 'another'))
})

it('takes files waiting on the home along to the conversation made from it, and to no other', () => {
	const home = dropBoxKey('', 'project:one:workspace:w:g')
	expect(dropKeyOnceMade(home, 'made', true)).toBe('made')
	expect(dropKeyOnceMade(home, 'opened', false)).toBe(home)
	expect(dropKeyOnceMade('earlier', 'made', true)).toBe('earlier')
})
