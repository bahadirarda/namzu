import { beforeEach, expect, it, vi } from 'vitest'
import type { AttachmentInput, AttachmentView, DesktopApi } from '../shared/protocol.js'
import { FilesRefused, outsideText, useAttachments } from './use-attachments.js'

// Exercise the actual hook's read and mutation handlers, choosing exactly when
// the owner effect starts or cleans up. No DOM timing or live IPC is involved.
const hooks = vi.hoisted(() => ({
	refs: [] as { current: unknown }[],
	refIndex: 0,
	states: [] as unknown[],
	stateIndex: 0,
	callbacks: [] as { value: unknown; dependencies: readonly unknown[] }[],
	callbackIndex: 0,
	memos: [] as { value: unknown; dependencies: readonly unknown[] }[],
	memoIndex: 0,
	setups: [] as (() => undefined | (() => void))[],
	layoutSetups: [] as { setup: () => undefined | (() => void); dependencies: readonly unknown[] }[],
}))
vi.mock('react', async (original) => ({
	...(await original<typeof import('react')>()),
	useRef(initial: unknown) {
		const index = hooks.refIndex++
		hooks.refs[index] ??= { current: initial }
		return hooks.refs[index]
	},
	useState(initial: unknown) {
		const index = hooks.stateIndex++
		if (!(index in hooks.states)) hooks.states[index] = initial
		return [
			hooks.states[index],
			(value: unknown) => {
				hooks.states[index] = typeof value === 'function' ? value(hooks.states[index]) : value
			},
		]
	},
	useCallback(value: unknown, dependencies: readonly unknown[]) {
		const index = hooks.callbackIndex++
		const previous = hooks.callbacks[index]
		if (
			!previous ||
			dependencies.length !== previous.dependencies.length ||
			dependencies.some((dependency, position) => dependency !== previous.dependencies[position])
		)
			hooks.callbacks[index] = { value, dependencies }
		return hooks.callbacks[index]?.value
	},
	useMemo<T>(create: () => T, dependencies: readonly unknown[]): T {
		const index = hooks.memoIndex++
		const previous = hooks.memos[index]
		if (
			!previous ||
			dependencies.length !== previous.dependencies.length ||
			dependencies.some((dependency, position) => dependency !== previous.dependencies[position])
		)
			hooks.memos[index] = { value: create(), dependencies }
		return hooks.memos[index]?.value as T
	},
	useLayoutEffect(setup: () => undefined | (() => void), dependencies: readonly unknown[]) {
		hooks.layoutSetups.push({ setup, dependencies })
	},
	useEffect(setup: () => undefined | (() => void)) {
		hooks.setups.push(setup)
	},
}))

beforeEach(() => {
	hooks.refs = []
	hooks.refIndex = 0
	hooks.states = []
	hooks.stateIndex = 0
	hooks.callbacks = []
	hooks.callbackIndex = 0
	hooks.setups = []
	hooks.memos = []
	hooks.memoIndex = 0
	hooks.layoutSetups = []
})
function deferred<T>() {
	let resolve!: (value: T) => void
	let reject!: (error: unknown) => void
	const promise = new Promise<T>((yes, no) => {
		resolve = yes
		reject = no
	})
	return { promise, resolve, reject }
}
/** Lets every answer already given run to its end; no time is waited. */
const flushed = () => new Promise((done) => setImmediate(done))
/** Told as soon as `promise` ends, either way. */
function settledSpy(promise: Promise<unknown>) {
	const ended = vi.fn()
	void promise.then(ended, ended)
	return ended
}
function file(id: string): AttachmentView {
	return { id, name: `${id}.txt`, kind: 'text', size: 5, mediaType: 'text/plain' }
}
function fixture() {
	const attachments = vi.fn<DesktopApi['attachments']>()
	const pickAttachments = vi.fn<DesktopApi['pickAttachments']>()
	const addAttachments = vi
		.fn<DesktopApi['addAttachments']>()
		.mockImplementation(async (_owner, files) => files.map(({ name }) => file(name)))
	const report = vi.fn()
	const api = { attachments, pickAttachments, addAttachments } as unknown as DesktopApi
	let layouts: {
		dependencies: readonly unknown[]
		cleanup: undefined | (() => void)
	}[] = []
	const render = (owner = 'session', connected = true, bridge = api, commit = true) => {
		hooks.refIndex = 0
		hooks.stateIndex = 0
		hooks.callbackIndex = 0
		hooks.memoIndex = 0
		hooks.setups = []
		hooks.layoutSetups = []
		const result = useAttachments(owner, connected, report, bridge)
		if (commit)
			for (const [index, { setup, dependencies }] of hooks.layoutSetups.entries()) {
				const previous = layouts[index]
				if (
					!previous ||
					dependencies.some(
						(dependency, position) => dependency !== previous.dependencies[position],
					)
				) {
					previous?.cleanup?.()
					layouts[index] = { dependencies, cleanup: setup() }
				}
			}
		return result
	}
	const speculativeRender = (owner = 'session', bridge = api) => {
		const memos = hooks.memos.slice()
		const callbacks = hooks.callbacks.slice()
		const result = render(owner, true, bridge, false)
		hooks.memos = memos
		hooks.callbacks = callbacks
		return result
	}
	const startEligibilityEffect = () => hooks.setups[0]?.()
	const startLifetimeEffect = () => {
		const captured = layouts[1]
		return () => {
			captured?.cleanup?.()
			if (layouts[1] === captured) layouts = []
		}
	}
	const startEffect = () => {
		const leave = startLifetimeEffect()
		const cleanups = hooks.setups.map((setup) => setup())
		return () => {
			leave()
			for (const cleanup of cleanups) cleanup?.()
		}
	}
	return {
		attachments,
		pickAttachments,
		report,
		render,
		speculativeRender,
		startEffect,
		startEligibilityEffect,
		startLifetimeEffect,
	}
}

it('keeps the selected owner opening reload admitted while history or harness readiness pauses', async () => {
	const { attachments, report, render, startEligibilityEffect, startLifetimeEffect } = fixture()
	const read = deferred<AttachmentView[]>()
	attachments.mockReturnValue(read.promise)
	const opening = render()
	const reload = opening.reload('session')
	const pauseEligibility = startEligibilityEffect()
	const leaveOwner = startLifetimeEffect()
	await Promise.resolve()
	// A harness switch reopens this same owner while pending history disables
	// automatic attachment reads. It must keep the explicit setup read alive.
	pauseEligibility?.()
	render('session', false)
	startEligibilityEffect()
	read.resolve([file('saved')])
	await reload
	expect(render('session', false).files).toEqual([file('saved')])
	expect(report).not.toHaveBeenCalled()
	render('session', true)
	startEligibilityEffect()
	expect(attachments).toHaveBeenCalledExactlyOnceWith('session')
	expect(render().loaded).toBe(true)
	leaveOwner?.()
})

it('keeps a reload started while readiness is paused when that same owner becomes ready', async () => {
	const { attachments, report, render, startEligibilityEffect, startLifetimeEffect } = fixture()
	const read = deferred<AttachmentView[]>()
	attachments.mockReturnValue(read.promise)
	const opening = render('session', false)
	startEligibilityEffect()
	const leaveOwner = startLifetimeEffect()
	const reload = opening.reload('session')
	render('session', true)
	startEligibilityEffect()
	await Promise.resolve()
	read.resolve([file('fresh')])
	await reload
	expect(render().files).toEqual([file('fresh')])
	expect(attachments).toHaveBeenCalledExactlyOnceWith('session')
	expect(report).not.toHaveBeenCalled()
	leaveOwner?.()
})

// .changeset/overtaken-reads-are-silent.md: a read nobody wants ends quietly, an overtaken one follows.
it('ends a retired bridge read without a word and never shows its files', async () => {
	const { attachments, report, render, startEffect } = fixture()
	const previous = deferred<AttachmentView[]>()
	const current = deferred<AttachmentView[]>()
	attachments.mockReturnValue(previous.promise)
	const opening = render()
	const reload = opening.reload('session')
	const cleanup = startEffect()
	const nextAttachments = vi.fn<DesktopApi['attachments']>().mockReturnValue(current.promise)
	const nextBridge = { attachments: nextAttachments } as unknown as DesktopApi
	// Layout commits retire the bridge before the old passive observer cleans up.
	render('session', true, nextBridge)
	previous.resolve([file('retired')])
	await expect(reload).resolves.toBeUndefined()
	expect(render('session', true, nextBridge).files).toEqual([])
	const returning = render('session', true, nextBridge)
	const reloading = returning.reload('session')
	// The old bridge's delayed cleanup cannot retire a new bridge's same-owner read.
	cleanup?.()
	startEffect()
	current.resolve([file('current')])
	await reloading
	expect(render('session', true, nextBridge).files).toEqual([file('current')])
	expect(nextAttachments).toHaveBeenCalledExactlyOnceWith('session')
	expect(report).not.toHaveBeenCalled()
})

it('shares an explicit opening reload with the newly selected owner effect and admits files before it resolves', async () => {
	const { attachments, render, startEffect } = fixture()
	const read = deferred<AttachmentView[]>()
	attachments.mockReturnValue(read.promise)
	const opening = render()
	const reloading = opening.reload('session')
	startEffect()
	await Promise.resolve()
	expect(attachments).toHaveBeenCalledExactlyOnceWith('session')
	expect(render().loaded).toBe(false)
	read.resolve([file('saved')])
	await reloading
	expect(render().loaded).toBe(true)
	expect(render().files).toEqual([file('saved')])
	expect(opening.get('session')).toEqual([file('saved')])
})

it('shares an initial owner read with explicit reload, reports its failure, and permits a fresh retry', async () => {
	const { attachments, report, render, startEffect } = fixture()
	const read = deferred<AttachmentView[]>()
	const failure = new Error('Read refused')
	attachments.mockReturnValueOnce(read.promise).mockResolvedValueOnce([file('recovered')])
	const opening = render()
	startEffect()
	const reloading = opening.reload('session')
	const refused = expect(reloading).rejects.toBe(failure)
	read.reject(failure)
	await refused
	expect(attachments).toHaveBeenCalledExactlyOnceWith('session')
	expect(report).toHaveBeenCalledExactlyOnceWith(failure, 'session')
	expect(render().loaded).toBe(false)
	await opening.reload('session')
	expect(attachments).toHaveBeenCalledTimes(2)
	expect(render().files).toEqual([file('recovered')])
})

it('refreshes authoritative files on later explicit reloads while an admitted owner effect stays warm', async () => {
	const { attachments, render, startEffect } = fixture()
	attachments.mockResolvedValueOnce([file('before')]).mockResolvedValueOnce([file('after')])
	const opening = render()
	await opening.reload('session')
	startEffect()
	expect(attachments).toHaveBeenCalledOnce()
	await opening.reload('session')
	expect(attachments).toHaveBeenCalledTimes(2)
	expect(render().files).toEqual([file('after')])
})

it('lets a read overtaken by an admitted chooser result follow it, without replacing its files', async () => {
	const { attachments, pickAttachments, render, startEffect, report } = fixture()
	const read = deferred<AttachmentView[]>()
	const picked = deferred<AttachmentInput[]>()
	attachments.mockReturnValueOnce(read.promise).mockResolvedValue([file('authored')])
	pickAttachments.mockReturnValue(picked.promise)
	const opening = render()
	const picking = opening.pick()
	const reloading = opening.reload('session')
	startEffect()
	picked.resolve([{ name: 'authored', bytes: new Uint8Array([65]) }])
	await picking
	read.resolve([file('old')])
	await reloading
	expect(attachments).toHaveBeenCalledTimes(2)
	expect(render().files).toEqual([file('authored')])
	expect(report).not.toHaveBeenCalled()
})

it('starts a fresh read after a mutation begins, and the earlier one follows it', async () => {
	const { attachments, pickAttachments, render } = fixture()
	const before = deferred<AttachmentView[]>()
	const after = deferred<AttachmentView[]>()
	const picked = deferred<AttachmentInput[]>()
	attachments.mockReturnValueOnce(before.promise).mockReturnValueOnce(after.promise)
	pickAttachments.mockReturnValue(picked.promise)
	const opening = render()
	const previous = opening.reload('session')
	const ended = settledSpy(previous)
	const picking = opening.pick()
	const current = opening.reload('session')
	before.resolve([file('old')])
	await flushed()
	// The earlier answer is never shown, and its caller waits for the newer one.
	expect(render().files).toEqual([])
	expect(ended).not.toHaveBeenCalled()
	after.resolve([file('during')])
	await Promise.all([previous, current])
	expect(attachments).toHaveBeenCalledTimes(2)
	expect(render().files).toEqual([file('during')])
	picked.resolve([{ name: 'authored', bytes: new Uint8Array([65]) }])
	await picking
	expect(render().files).toEqual([file('authored')])
})

it('tells the caller of an overtaken read when the newer one fails', async () => {
	const { attachments, pickAttachments, render } = fixture()
	const before = deferred<AttachmentView[]>()
	const after = deferred<AttachmentView[]>()
	attachments.mockReturnValueOnce(before.promise).mockReturnValueOnce(after.promise)
	pickAttachments.mockReturnValue(new Promise(() => {}))
	const opening = render()
	const previous = expect(opening.reload('session')).rejects.toThrow('Newer read failed')
	void opening.pick()
	const current = expect(opening.reload('session')).rejects.toThrow('Newer read failed')
	before.resolve([file('old')])
	await flushed()
	after.reject(new Error('Newer read failed'))
	await Promise.all([previous, current])
})

it('requires a fresh read when a cleaned-up owner returns, and the old one follows it', async () => {
	const { attachments, report, render, startEffect } = fixture()
	const previous = deferred<AttachmentView[]>()
	const current = deferred<AttachmentView[]>()
	attachments.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
	const opening = render()
	const older = opening.reload('session')
	const ended = settledSpy(older)
	const cleanup = startEffect()
	cleanup?.()
	const returning = render()
	const reloading = returning.reload('session')
	startEffect()
	previous.resolve([file('old')])
	await flushed()
	expect(returning.get('session')).toEqual([])
	expect(ended).not.toHaveBeenCalled()
	current.resolve([file('current')])
	await Promise.all([older, reloading])
	expect(attachments).toHaveBeenCalledTimes(2)
	expect(render().files).toEqual([file('current')])
	expect(report).not.toHaveBeenCalled()
})

it('suppresses a departed owner failure before its passive observer cleanup', async () => {
	const f = fixture()
	const read = deferred<AttachmentView[]>()
	f.attachments.mockReturnValue(read.promise)
	const opening = f.render('previous')
	f.startEligibilityEffect()
	const refreshing = opening.reload('previous')
	const refused = expect(refreshing).rejects.toThrow('Previous owner read failed')
	await Promise.resolve()
	// Commit B without cleaning up A's passive effect: A cannot use the current
	// error handler merely because its eligibility cleanup has not run yet.
	f.render('current', false)
	read.reject(new Error('Previous owner read failed'))
	await refused
	expect(f.report).not.toHaveBeenCalled()
	expect(f.render('current', false).files).toEqual([])
})

it('fences a departed read when the same owner returns before old observer cleanup', async () => {
	const f = fixture()
	const previous = deferred<AttachmentView[]>()
	const current = deferred<AttachmentView[]>()
	f.attachments.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
	const opening = f.render()
	f.startEligibilityEffect()
	const older = opening.reload('session')
	const ended = settledSpy(older)
	await Promise.resolve()
	f.render('another-owner', false)
	const returning = f.render()
	f.startEligibilityEffect()
	const newer = returning.reload('session')
	previous.resolve([file('retired')])
	await flushed()
	expect(f.render().files).toEqual([])
	expect(ended).not.toHaveBeenCalled()
	expect(f.report).not.toHaveBeenCalled()
	current.resolve([file('current')])
	await Promise.all([older, newer])
	expect(f.render().files).toEqual([file('current')])
	expect(f.attachments).toHaveBeenCalledTimes(2)
})

it.each(['owner', 'api'] as const)(
	'keeps the committed read when a speculative %s render never commits',
	async (replacement) => {
		const f = fixture()
		const read = deferred<AttachmentView[]>()
		f.attachments.mockReturnValue(read.promise)
		const opening = f.render()
		f.startEligibilityEffect()
		const refreshing = opening.reload('session')
		await Promise.resolve()
		if (replacement === 'owner') f.speculativeRender('another-owner')
		else
			f.speculativeRender('session', {
				attachments: vi.fn().mockResolvedValue([file('another-bridge')]),
			} as unknown as DesktopApi)
		read.resolve([file('committed')])
		await refreshing
		expect(f.render().files).toEqual([file('committed')])
		expect(f.attachments).toHaveBeenCalledExactlyOnceWith('session')
		expect(f.report).not.toHaveBeenCalled()
	},
)

it('does not reuse a known same-owner snapshot across committed bridges', async () => {
	const f = fixture()
	f.attachments.mockResolvedValue([file('old-bridge')])
	await f.render().reload('session')
	expect(f.render().loaded).toBe(true)
	const nextAttachments = vi.fn<DesktopApi['attachments']>().mockResolvedValue([file('new-bridge')])
	const nextBridge = { attachments: nextAttachments } as unknown as DesktopApi
	const next = f.render('session', true, nextBridge)
	expect(next.files).toEqual([])
	expect(next.loaded).toBe(false)
	f.startEligibilityEffect()
	await next.reload('session')
	expect(f.render('session', true, nextBridge).files).toEqual([file('new-bridge')])
	expect(nextAttachments).toHaveBeenCalledExactlyOnceWith('session')
})

it('keeps an admitted chooser on its captured bridge without publishing into its replacement', async () => {
	const f = fixture()
	const picked = deferred<AttachmentInput[]>()
	f.pickAttachments.mockReturnValue(picked.promise)
	const picking = f.render().pick()
	const nextPick = vi.fn<DesktopApi['pickAttachments']>()
	const nextBridge = { attachments: vi.fn(), pickAttachments: nextPick } as unknown as DesktopApi
	f.render('session', false, nextBridge)
	picked.resolve([{ name: 'old-bridge', bytes: new Uint8Array([65]) }])
	await picking
	expect(f.pickAttachments).toHaveBeenCalledExactlyOnceWith('session')
	expect(nextPick).not.toHaveBeenCalled()
	const current = f.render('session', false, nextBridge)
	expect(current.files).toEqual([])
	expect(current.loaded).toBe(false)
	expect(current.busy).toBe(false)
	expect(f.report).not.toHaveBeenCalled()
})

it('keeps a list not yet read unread when a send takes files from it', async () => {
	const f = fixture()
	f.attachments.mockResolvedValue([file('held')])
	const draft = f.render('session', false)
	draft.consume('session', ['sent'])
	// An empty list here would hide the files main still holds.
	expect(f.render('session', false).loaded).toBe(false)
	await draft.reload('session')
	expect(f.render('session', false).files).toEqual([file('held')])
})

it('keeps a next-owner explicit reload through the previous owner layout cleanup', async () => {
	const f = fixture()
	const read = deferred<AttachmentView[]>()
	f.attachments.mockReturnValue(read.promise)
	const previous = f.render('previous', false)
	// Opening starts metadata before React commits the next visible owner.
	const refreshing = previous.reload('next')
	await Promise.resolve()
	const next = f.render('next')
	f.startEligibilityEffect()
	read.resolve([file('next-owner')])
	await refreshing
	expect(next.get('next')).toEqual([file('next-owner')])
	expect(f.render('next').files).toEqual([file('next-owner')])
	expect(f.attachments).toHaveBeenCalledExactlyOnceWith('next')
})

it('retains the chooser owner while another conversation is displayed', async () => {
	const f = fixture()
	const picked = deferred<AttachmentInput[]>()
	f.pickAttachments.mockReturnValue(picked.promise)
	const picking = f.render('previous').pick()
	f.render('current', false)
	picked.resolve([{ name: 'previous-owner', bytes: new Uint8Array([65]) }])
	await picking
	expect(f.pickAttachments).toHaveBeenCalledExactlyOnceWith('previous')
	expect(f.render('current', false).files).toEqual([])
	expect(f.render('previous', false).files).toEqual([file('previous-owner')])
})

it.each(['pick', 'drop'] as const)('resizes a 9 MB screenshot on %s', async (route) => {
	const bytes = new Uint8Array(9 * 1024 * 1024)
	bytes.set([137, 80, 78, 71, 13, 10, 26, 10])
	const screenshot = new File([bytes], 'screenshot.png', { type: 'image/png' })
	const addAttachments = vi.fn<DesktopApi['addAttachments']>().mockResolvedValue([])
	const bitmap = { width: 4000, height: 3000, close: vi.fn() }
	const drawImage = vi.fn()
	const encoded = new Uint8Array([255, 216, 255, 0])
	const canvas = {
		width: 0,
		height: 0,
		getContext: () => ({ drawImage, fillRect: vi.fn() }),
		toBlob: (done: (blob: Blob) => void, type: string) => done(new Blob([encoded], { type })),
	}
	vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap))
	vi.stubGlobal('document', { createElement: () => canvas })
	try {
		const pickAttachments = vi.fn().mockResolvedValue([{ name: screenshot.name, bytes }])
		const draft = fixture().render('session', false, {
			addAttachments,
			pickAttachments,
		} as unknown as DesktopApi)
		if (route === 'pick') await draft.pick()
		else await draft.add([screenshot])
		expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 2000, 1500)
		expect(addAttachments).toHaveBeenCalledExactlyOnceWith('session', [
			{ name: 'screenshot.jpg', bytes: encoded },
		])
		expect(bitmap.close).toHaveBeenCalledOnce()
	} finally {
		vi.unstubAllGlobals()
	}
})

it('names the 30 MB file limit before decoding or uploading an oversized file', async () => {
	const bytes = new Uint8Array(60 * 1024 * 1024)
	bytes.set([137, 80, 78, 71, 13, 10, 26, 10])
	const image = new File([bytes], 'ekran-📷-画面.png', { type: 'image/png' })
	const addAttachments = vi.fn<DesktopApi['addAttachments']>()
	const decode = vi.fn()
	vi.stubGlobal('createImageBitmap', decode)
	try {
		const f = fixture()
		const attachments = vi.fn().mockResolvedValue([])
		const draft = f.render('session', false, {
			addAttachments,
			attachments,
		} as unknown as DesktopApi)
		await draft.add([image])
		expect(f.report).toHaveBeenCalledWith(
			new Error('“ekran-📷-画面.png” is over the 30 MB limit. Choose a smaller file.'),
			'session',
		)
		expect(decode).not.toHaveBeenCalled()
		expect(addAttachments).not.toHaveBeenCalled()
	} finally {
		vi.unstubAllGlobals()
	}
})

it('adds the files that fit and names the ones left out, in one message', async () => {
	const f = fixture()
	const pdf = new File([new Uint8Array([37, 80, 68, 70, 45, 49])], 'report.pdf')
	const note = new File([new Uint8Array([104, 105])], 'note.txt')
	const huge = new File([new Uint8Array(1)], 'huge.png', { type: 'image/png' })
	Object.defineProperty(huge, 'size', { value: 60 * 1024 * 1024 })
	Object.defineProperty(huge, 'slice', {
		value: () => new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])]),
	})
	const draft = f.render('session', false)
	await draft.add([pdf, huge, note])
	expect(f.report).toHaveBeenCalledOnce()
	expect(String(f.report.mock.calls[0]?.[0]?.message)).toContain(
		'“huge.png” is over the 30 MB limit.',
	)
})
it('sends twenty pictures and twenty files at once and names the kind that ran over', async () => {
	const f = fixture()
	const png = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]
	const pictures = Array.from(
		{ length: 21 },
		(_, index) => new File([new Uint8Array(png)], `p${index}.png`, { type: 'image/png' }),
	)
	vi.stubGlobal(
		'createImageBitmap',
		vi.fn().mockResolvedValue({ width: 10, height: 10, close: vi.fn() }),
	)
	try {
		await f.render('session', false).add(pictures)
		expect(f.report.mock.calls[0]?.[0]?.message).toBe('Maximum of 20 images allowed.')
	} finally {
		vi.unstubAllGlobals()
	}
})
it('sends twenty files at once and names the ones past the twentieth', async () => {
	const f = fixture()
	const many = Array.from(
		{ length: 23 },
		(_, index) => new File([new Uint8Array([65])], `f${index}.txt`),
	)
	await f.render('session', false).add(many)
	expect(f.report.mock.calls[0]?.[0]?.message).toBe('Maximum of 20 file attachments per message.')
})

it('takes a second drop that arrives while the first is still being added, in order', async () => {
	const f = fixture()
	const first = deferred<AttachmentView[]>()
	const added: string[][] = []
	const addAttachments = vi
		.fn<DesktopApi['addAttachments']>()
		.mockImplementationOnce(async (_owner, files) => {
			added.push(files.map(({ name }) => name))
			return first.promise
		})
		.mockImplementation(async (_owner, files) => {
			added.push(files.map(({ name }) => name))
			return files.map(({ name }) => file(name))
		})
	const draft = f.render('session', true, {
		addAttachments,
		attachments: vi.fn().mockResolvedValue([]),
	} as unknown as DesktopApi)
	const one = new File(['a'], 'a.txt', { type: 'text/plain' })
	const two = new File(['b'], 'b.txt', { type: 'text/plain' })
	const firstDrop = draft.add([one])
	const secondDrop = draft.add([two])
	// Let the first add reach the bridge; the second must still be waiting behind it.
	await new Promise((done) => setImmediate(done))
	expect(draft.isBusy('session')).toBe(true)
	expect(added).toEqual([['a.txt']])
	first.resolve([file('a.txt')])
	await Promise.all([firstDrop, secondDrop])
	expect(added).toEqual([['a.txt'], ['b.txt']])
	expect(draft.isBusy('session')).toBe(false)
})

// The box says a refusal where the files were meant to go, so it is told whose they were.
it('reports refused files as a refusal about the draft they were added to', async () => {
	const f = fixture()
	const attachments = vi.fn().mockResolvedValue([])
	const draft = f.render('session', false, {
		addAttachments: vi.fn(),
		attachments,
	} as unknown as DesktopApi)
	await draft.addTo('elsewhere', [new File([], 'empty.txt') as never])
	expect(f.report).toHaveBeenCalledExactlyOnceWith(expect.any(FilesRefused), 'elsewhere')
})

it('keeps in a box the files a move did not name', async () => {
	const attachments = vi.fn<DesktopApi['attachments']>().mockResolvedValue([file('a'), file('b')])
	const moveAttachments = vi.fn<DesktopApi['moveAttachments']>().mockResolvedValue([file('b')])
	const api = { attachments, moveAttachments } as unknown as DesktopApi
	const { render } = fixture()
	await render('from', true, api).reload('from')
	await render('from', true, api).promote('from', 'to', undefined, ['b'])
	const after = render('from', true, api)
	expect(moveAttachments).toHaveBeenCalledExactlyOnceWith('from', 'to', undefined, ['b'])
	expect(after.get('from')).toEqual([file('a')])
	expect(after.get('to')).toEqual([file('b')])
})

it('says what to do about folders that were not attached, by whether there is a project', () => {
	expect(outsideText(['designs'], true)).toBe(
		'“designs” is a folder outside this project, so it wasn’t attached. Add it to the project to let Namzu read it.',
	)
	expect(outsideText(['designs', 'notes'], false)).toBe(
		'2 folders outside this conversation weren’t attached. Drop the files you need instead.',
	)
})
