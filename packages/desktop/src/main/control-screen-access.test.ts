import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { ControlScreenAccess } from './control-screen-access.js'

const mac = vi.hoisted(() => ({
	getPath: vi.fn(),
	getFileIcon: vi.fn(),
	openExternal: vi.fn(),
	showItemInFolder: vi.fn(),
	getMediaAccessStatus: vi.fn(),
}))
vi.mock('electron', () => ({ app: mac, shell: mac, systemPreferences: mac }))

const roots: string[] = []
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
	vi.resetAllMocks()
})
function setup(name = 'Electron') {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-screen-app-')))
	roots.push(root)
	const bundle = join(root, `${name}.app`)
	const folder = join(bundle, 'Contents', 'MacOS')
	mkdirSync(folder, { recursive: true })
	const exe = join(folder, name)
	writeFileSync(exe, '')
	mac.getPath.mockReturnValue(exe)
	const icon = { isEmpty: () => false }
	mac.getFileIcon.mockResolvedValue(icon)
	mac.getMediaAccessStatus.mockReturnValue('denied')
	return { access: new ControlScreenAccess(), bundle, icon, drag: vi.fn() }
}

it.each(['Electron', 'Namzu'])(
	'prepares only the running %s bundle and reports its name without a path',
	async (name) => {
		const { access, bundle, icon, drag } = setup(name)
		expect(access.blocked()).toBe(true)
		expect(await access.read()).toEqual({ appName: name, granted: false })
		expect(mac.getMediaAccessStatus).toHaveBeenCalledWith('screen')
		await access.act('drag', drag)
		expect(drag).toHaveBeenCalledExactlyOnceWith({ file: bundle, icon })
		await access.act('reveal', drag)
		expect(mac.showItemInFolder).toHaveBeenCalledExactlyOnceWith(bundle)
		mac.getMediaAccessStatus.mockReturnValue('granted')
		expect(access.blocked()).toBe(false)
		expect(await access.read()).toEqual({ appName: name, granted: true })
	},
)

it('keeps the initial native prompt available and opens only the fixed screen recording pane', async () => {
	const { access, drag } = setup()
	mac.getMediaAccessStatus.mockReturnValue('not-determined')
	expect(access.blocked()).toBe(false)
	await access.act('settings', drag)
	await expect(
		access.act({ action: 'settings', url: 'https://example.com' }, drag),
	).rejects.toThrow()
	expect(mac.openExternal).toHaveBeenCalledExactlyOnceWith(
		'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
	)
	expect(drag).not.toHaveBeenCalled()
})
it('will not drag or reveal a replaced application', async () => {
	const { access, bundle, drag } = setup()
	await access.read()
	renameSync(bundle, `${bundle}.moved`)
	mkdirSync(bundle)
	for (const action of ['drag', 'reveal']) await expect(access.act(action, drag)).rejects.toThrow()
	expect(mac.showItemInFolder).not.toHaveBeenCalled()
	expect(drag).not.toHaveBeenCalled()
})
it('keeps Finder available when an icon cannot be loaded', async () => {
	const { access, bundle, drag } = setup()
	mac.getFileIcon.mockRejectedValue(new Error('no icon'))
	expect(await access.read()).toEqual({ appName: 'Electron', granted: false })
	await expect(access.act('drag', drag)).rejects.toThrow()
	await access.act('reveal', drag)
	expect(mac.showItemInFolder).toHaveBeenCalledWith(bundle)
	expect(drag).not.toHaveBeenCalled()
})
