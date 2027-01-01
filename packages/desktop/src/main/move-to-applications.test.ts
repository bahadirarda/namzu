import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { type MoveHost, moveFiles, offerMoveToApplications } from './move-to-applications.js'

const DMG = '/Volumes/Namzu/Namzu.app/Contents/MacOS/Namzu'
const TRANSLOCATED = '/private/var/folders/x/T/AppTranslocation/A/d/Namzu.app/Contents/MacOS/Namzu'

function host(over: Partial<MoveHost> = {}) {
	return {
		platform: 'darwin' as NodeJS.Platform,
		packaged: true,
		executable: DMG,
		version: '1.2.0',
		inApplications: () => false,
		readOnly: vi.fn(() => true),
		installed: vi.fn<MoveHost['installed']>(() => undefined),
		declined: vi.fn(() => false),
		rememberDeclined: vi.fn(),
		ask: vi.fn(() => true),
		move: vi.fn<MoveHost['move']>(() => true),
		sayRunning: vi.fn(),
		sayFailed: vi.fn(),
		...over,
	}
}

describe('the move to Applications', () => {
	it('is offered to a copy on a read-only disk image and moves on yes', () => {
		const mac = host()
		expect(offerMoveToApplications(mac)).toBe(true)
		expect(mac.readOnly).toHaveBeenCalledWith('/Volumes/Namzu/Namzu.app')
		expect(mac.installed).toHaveBeenCalledWith('/Applications/Namzu.app')
		expect(mac.move).toHaveBeenCalledOnce()
	})

	it('is not offered anywhere else', () => {
		for (const over of [
			{ executable: '/Applications/Namzu.app/Contents/MacOS/Namzu' },
			{ executable: '/Users/a/Downloads/Namzu.app/Contents/MacOS/Namzu' },
			{ readOnly: () => false },
			{ inApplications: () => true },
			{ packaged: false },
			{ platform: 'win32' as NodeJS.Platform },
		]) {
			const mac = host(over)
			expect(offerMoveToApplications(mac)).toBe(false)
			expect(mac.ask).not.toHaveBeenCalled()
		}
	})

	it('keeps "Not now" for a translocated copy only', () => {
		const translocated = host({ executable: TRANSLOCATED, ask: vi.fn(() => false) })
		expect(offerMoveToApplications(translocated)).toBe(false)
		expect(translocated.rememberDeclined).toHaveBeenCalledOnce()
		const again = host({ executable: TRANSLOCATED, declined: vi.fn(() => true) })
		expect(offerMoveToApplications(again)).toBe(false)
		expect(again.ask).not.toHaveBeenCalled()
		const image = host({ ask: vi.fn(() => false), declined: vi.fn(() => true) })
		offerMoveToApplications(image)
		expect(image.ask).toHaveBeenCalledOnce()
		expect(image.rememberDeclined).not.toHaveBeenCalled()
	})

	it('does not offer to replace a newer or unreadable copy', () => {
		for (const there of ['1.3.0', null, 'nonsense']) {
			const mac = host({ installed: vi.fn(() => there) })
			expect(offerMoveToApplications(mac)).toBe(false)
			expect(mac.ask).not.toHaveBeenCalled()
		}
		const older = host({ installed: vi.fn(() => '1.1.0') })
		expect(offerMoveToApplications(older)).toBe(true)
	})

	it('says when the copy there is running or the move failed', () => {
		const running = host({
			move: vi.fn((inUse: () => void) => {
				inUse()
				return false
			}),
		})
		expect(offerMoveToApplications(running)).toBe(false)
		expect(running.sayRunning).toHaveBeenCalledOnce()
		const failed = host({
			move: vi.fn(() => {
				throw new Error('no')
			}),
		})
		expect(offerMoveToApplications(failed)).toBe(false)
		expect(failed.sayFailed).toHaveBeenCalledOnce()
		// Refused at the system's own password prompt: nothing to add.
		const refused = host({ move: vi.fn(() => false) })
		offerMoveToApplications(refused)
		expect(refused.sayRunning).not.toHaveBeenCalled()
		expect(refused.sayFailed).not.toHaveBeenCalled()
	})

	it('reads the version of the copy that is there and remembers a refusal', () => {
		const root = mkdtempSync(join(tmpdir(), 'namzu-move-'))
		try {
			const files = moveFiles(root)
			const app = join(root, 'Namzu.app')
			expect(files.installed(app)).toBeUndefined()
			mkdirSync(join(app, 'Contents'), { recursive: true })
			expect(files.installed(app)).toBeNull()
			writeFileSync(
				join(app, 'Contents', 'Info.plist'),
				'<key>CFBundleShortVersionString</key>\n\t<string>0.9.1</string>',
			)
			expect(files.installed(app)).toBe('0.9.1')
			expect(files.readOnly(app)).toBe(false)
			expect(files.declined()).toBe(false)
			files.rememberDeclined()
			expect(files.declined()).toBe(true)
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})
})
