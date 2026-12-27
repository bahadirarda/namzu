import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
	bindTrustedProjectContext,
	refreshTrustedProjectContext,
	resolveTrustedProjectContext,
} from '../config/trusted-project-context.js'
import { folderArgument, folderContext } from './folder-switch.js'
import type { TuiContext } from './types.js'

/** What a session moved by `/cd` runs on, and what `/cd` takes for a folder. */

/** A launch in `/start` with everything a launch alone carries; other folders have `settings`. */
function launched(settings: Record<string, unknown> = {}): TuiContext {
	const loaded = (cwd: string) =>
		({
			cwd,
			initialConversationId: 'ses_launch',
			openResumePicker: true,
			folderNotice: 'old',
			skipPermissions: true,
			launchSettings: {
				provider: 'p',
				account: 'launch-account',
				model: 'm',
				message: 'typed at launch',
				name: 'n',
				permissionMode: 'bypass',
				verbose: true,
			},
			...settings,
		}) as unknown as TuiContext
	return bindTrustedProjectContext(loaded('/start'), loaded, loaded)
}

describe('the context of a folder moved to', () => {
	it('leaves behind what belonged to the launch, also when it is read again', () => {
		const next = folderContext(launched(), '/other')

		for (const context of [
			next,
			refreshTrustedProjectContext(next, '/other'),
			resolveTrustedProjectContext(next, '/third'),
		]) {
			expect(context.initialConversationId).toBeUndefined()
			expect(context.openResumePicker).toBeUndefined()
			expect(context.folderNotice).toBeUndefined()
			expect(context.skipPermissions).toBe(false)
			expect(context.launchSettings).toEqual({ verbose: true })
		}
		expect(next.cwd).toBe('/other')
	})

	it('starts in the carried mode and on the carried account', () => {
		const next = folderContext(launched(), '/other', { mode: 'plan', account: 'work' })

		expect(next.launchSettings).toMatchObject({ permissionMode: 'plan', account: 'work' })
		expect(next.permissionSource).toBe('launch-flag')
	})

	it.each([
		['bypass', { bypassAvailable: false }],
		['classify', { permissionSettings: { disableAutoMode: true } }],
	] as const)('does not carry %s into a folder that closes it', (mode, settings) => {
		const next = folderContext(launched(settings), '/other', { mode })

		expect(next.launchSettings?.permissionMode).toBeUndefined()
		expect(next.permissionSource).not.toBe('launch-flag')
	})

	it("starts in the folder's own default mode when none is carried", () => {
		const next = folderContext(launched({ permissionSettings: { defaultMode: 'plan' } }), '/other')

		expect(next.launchSettings?.permissionMode).toBe('plan')
		expect(next.permissionSource).toBe('config-default')
	})
})

describe('what was typed after /cd', () => {
	const home = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-cd-home-')))
	mkdirSync(join(home, 'my project'))
	writeFileSync(join(home, 'file'), '')

	it('reads nothing as home, expands ~, takes one pair of quotes and a relative path', () => {
		const inside = { cwd: join(home, 'my project') }

		expect(folderArgument('', '/elsewhere', home)).toEqual({ cwd: home })
		expect(folderArgument('~/my project', '/elsewhere', home)).toEqual(inside)
		expect(folderArgument(`"${inside.cwd}"`, '/elsewhere', home)).toEqual(inside)
		expect(folderArgument("'my project'", home, home)).toEqual(inside)
		expect(folderArgument('..', inside.cwd, home)).toEqual({ cwd: home })
	})

	it('refuses what is not a folder', () => {
		expect(folderArgument('file', home, home)).toEqual({
			error: `Not a folder: ${join(home, 'file')}`,
		})
		expect(folderArgument('gone', home, home)).toEqual({
			error: `No folder at ${join(home, 'gone')}.`,
		})
	})
})
