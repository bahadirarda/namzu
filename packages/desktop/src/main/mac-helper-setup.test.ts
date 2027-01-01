import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { NativeImage } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { MacHelperSetup } from './mac-helper-setup.js'

const roots: string[] = []
afterEach(() => {
	for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true })
})

function setup() {
	const root = mkdtempSync(join(tmpdir(), 'namzu-permission-'))
	roots.push(root)
	const bundle = join(root, 'Namzu Computer Use.app')
	mkdirSync(bundle)
	const image = { isEmpty: () => false } as NativeImage
	const read = vi.fn<ConstructorParameters<typeof MacHelperSetup>[0]['read']>(async () => ({
		bundle,
		accessibility: true,
		screenCapture: false,
	}))
	const icon = vi.fn(async () => image)
	const open = vi.fn(async (_url: string) => {})
	const reveal = vi.fn()
	const drag = vi.fn()
	const api = new MacHelperSetup({ read, icon, open, reveal })
	return { api, read, icon, open, reveal, drag, bundle, image }
}

it('reports only the switches, coalesces checks and prepares the native file drag without granting permissions', async () => {
	const { api, read, icon, open, reveal, drag, bundle, image } = setup()
	await expect(api.act('drag', drag)).rejects.toThrow('Check')
	const first = api.permissions()
	expect(api.permissions()).toBe(first)
	await expect(first).resolves.toEqual({
		status: 'ready',
		accessibility: true,
		screenCapture: false,
	})
	expect(read).toHaveBeenCalledTimes(1)
	expect(icon).toHaveBeenCalledWith(bundle)
	expect(drag).not.toHaveBeenCalled()
	expect(open).not.toHaveBeenCalled()
	expect(reveal).not.toHaveBeenCalled()

	read.mockResolvedValueOnce({ bundle, accessibility: true, screenCapture: true })
	const refresh = api.permissions()
	const operation = api.act('drag', drag)
	expect(drag).toHaveBeenCalledExactlyOnceWith({ file: bundle, icon: image })
	await operation
	await expect(refresh).resolves.toEqual({
		status: 'ready',
		accessibility: true,
		screenCapture: true,
	})
	await api.act('reveal', drag)
	expect(reveal).toHaveBeenCalledExactlyOnceWith(bundle)
	expect(icon).toHaveBeenCalledTimes(1)
})

it('opens just the two fixed macOS panes and rejects user-supplied paths or URLs', async () => {
	const { api, open, drag, bundle, reveal } = setup()
	await api.permissions()
	for (const input of [
		null,
		bundle,
		'https://example.org',
		{ action: 'drag', file: bundle },
		'__proto__',
	])
		await expect(api.act(input, drag)).rejects.toThrow('Unknown')
	await api.act('accessibility', drag)
	await api.act('screenCapture', drag)
	expect(open.mock.calls).toEqual([
		['x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'],
		['x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'],
	])
	expect(drag).not.toHaveBeenCalled()
	expect(reveal).not.toHaveBeenCalled()
})

it('does not drag or reveal a different installation after the permission check', async () => {
	const { api, bundle, reveal, drag } = setup()
	await api.permissions()
	renameSync(bundle, `${bundle}.moved`)
	mkdirSync(bundle)
	await expect(api.act('drag', drag)).rejects.toThrow('Check')
	await expect(api.act('reveal', drag)).rejects.toThrow('Check')
	expect(drag).not.toHaveBeenCalled()
	expect(reveal).not.toHaveBeenCalled()
})

it.skipIf(process.platform === 'win32')('rejects symlinked app bundles', async () => {
	const { api, bundle } = setup()
	renameSync(bundle, `${bundle}.other`)
	symlinkSync(`${bundle}.other`, bundle)
	await expect(api.permissions()).resolves.toEqual({ status: 'unavailable', reason: 'failed' })
})

it('still allows Finder if the Mac did not return a drag image', async () => {
	const { api, icon, drag, reveal, bundle } = setup()
	icon.mockRejectedValueOnce(new Error('unavailable'))
	await api.permissions()
	await expect(api.act('drag', drag)).rejects.toThrow('Finder')
	await api.act('reveal', drag)
	expect(drag).not.toHaveBeenCalled()
	expect(reveal).toHaveBeenCalledWith(bundle)
})

it.each([
	['disabled', 'disabled'],
	['no_compiler', 'compiler'],
	['unavailable', 'failed'],
	['helper_mismatch', 'failed'],
])('invalidates stale drag data after %s and retries on request', async (code, reason) => {
	const { api, read, drag } = setup()
	await api.permissions()
	read.mockRejectedValueOnce(Object.assign(new Error('Private build log'), { code }))
	await expect(api.permissions()).resolves.toEqual({ status: 'unavailable', reason })
	await expect(api.act('drag', drag)).rejects.toThrow('Check')
	expect(drag).not.toHaveBeenCalled()
	await expect(api.permissions()).resolves.toMatchObject({ status: 'ready' })
})

it.each([
	['13.7.8', false],
	['14.0', true],
	['27.1', true],
])('starts no helper on a macOS it cannot run on (%s)', async (version, starts) => {
	const { api, read } = setup()
	vi.stubGlobal('process', { ...process, getSystemVersion: () => version })
	try {
		const status = await api.permissions()
		if (starts) expect(status.status).toBe('ready')
		else expect(status).toEqual({ status: 'unavailable', reason: 'system' })
		expect(read).toHaveBeenCalledTimes(starts ? 1 : 0)
	} finally {
		vi.unstubAllGlobals()
	}
})

it('passes on that a helper built here before may hold the permission', async () => {
	const { api, read, bundle } = setup()
	read.mockResolvedValueOnce({
		bundle,
		accessibility: false,
		screenCapture: true,
		olderHelper: true,
	})
	await expect(api.permissions()).resolves.toMatchObject({ olderHelper: true })
	await expect(api.permissions()).resolves.not.toHaveProperty('olderHelper')
})
