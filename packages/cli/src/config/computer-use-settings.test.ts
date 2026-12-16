import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { loadConfigWithProvenance } from './load.js'

/**
 * `computerUse` decides whether the screen can be driven at all, so the file it comes from
 * decides what stands: a repository cannot turn it on, and cannot take an app off the list.
 */

function layout(files: { user?: unknown; project?: unknown; local?: unknown; managed?: unknown }) {
	const root = mkdtempSync(join(tmpdir(), 'namzu-computer-use-settings-'))
	const home = join(root, 'home')
	const cwd = join(root, 'work')
	mkdirSync(join(home, '.namzu'), { recursive: true })
	mkdirSync(cwd, { recursive: true })
	if (files.user !== undefined)
		writeFileSync(join(home, '.namzu', 'config.yaml'), JSON.stringify(files.user), 'utf-8')
	if (files.project !== undefined)
		writeFileSync(join(cwd, 'namzu.config.json'), JSON.stringify(files.project), 'utf-8')
	if (files.local !== undefined)
		writeFileSync(join(cwd, 'namzu.config.local.json'), JSON.stringify(files.local), 'utf-8')
	const managedPath = join(root, 'managed.json')
	if (files.managed !== undefined)
		writeFileSync(managedPath, JSON.stringify(files.managed), 'utf-8')
	return { home, cwd, managedPath }
}

const load = (l: ReturnType<typeof layout>) =>
	loadConfigWithProvenance({ home: l.home, cwd: l.cwd, managedPath: l.managedPath, env: {} }).config

describe('computerUse.enabled', () => {
	it('is absent when no file says anything', () => {
		expect(load(layout({})).computerUse).toBeUndefined()
	})

	it('is honoured from the user file and the managed file', () => {
		expect(load(layout({ user: { computerUse: { enabled: true } } })).computerUse?.enabled).toBe(
			true,
		)
		expect(load(layout({ managed: { computerUse: { enabled: true } } })).computerUse?.enabled).toBe(
			true,
		)
	})

	it('cannot be turned on by a project file or a local one', () => {
		const config = load(
			layout({
				project: { computerUse: { enabled: true } },
				local: { computerUse: { enabled: true } },
			}),
		)
		expect(config.computerUse?.enabled).toBeUndefined()
	})

	it('can be closed by a project file over the user file', () => {
		const config = load(
			layout({
				user: { computerUse: { enabled: true } },
				project: { computerUse: { enabled: false } },
			}),
		)
		expect(config.computerUse?.enabled).toBe(false)
	})

	it('lets the administrator close it over the user value', () => {
		const config = load(
			layout({
				user: { computerUse: { enabled: true } },
				managed: { computerUse: { enabled: false } },
			}),
		)
		expect(config.computerUse?.enabled).toBe(false)
	})

	it('must be true or false, and the table may hold only its own keys', () => {
		expect(() => load(layout({ user: { computerUse: { enabled: 'yes' } } }))).toThrow(
			/enabled.*true or false/s,
		)
		expect(() => load(layout({ user: { computerUse: { sites: [] } } }))).toThrow(
			/not a computer use setting/,
		)
	})
})

describe('computerUse.deniedApps', () => {
	it('adds up across files and no file removes another file’s entry', () => {
		const config = load(
			layout({
				user: { computerUse: { enabled: true, deniedApps: ['Banking', 'Mail'] } },
				project: { computerUse: { deniedApps: ['mail', 'Chat'] } },
			}),
		)
		expect(config.computerUse?.deniedApps).toEqual(['Banking', 'Mail', 'Chat'])
	})

	it('is honoured from a project file, because it only closes a door', () => {
		expect(
			load(layout({ project: { computerUse: { deniedApps: ['Chat'] } } })).computerUse?.deniedApps,
		).toEqual(['Chat'])
	})

	it('must be a list of names', () => {
		expect(() => load(layout({ user: { computerUse: { deniedApps: 'Chat' } } }))).toThrow(
			/list of application names/,
		)
		expect(() => load(layout({ user: { computerUse: { deniedApps: [' '] } } }))).toThrow(
			/1 to 200 characters/,
		)
	})
})

describe('computerUse.browserWindows', () => {
	it('is absent unless a file says it, and reads look, ask and act', () => {
		expect(
			load(layout({ user: { computerUse: { enabled: true } } })).computerUse,
		).not.toHaveProperty('browserWindows')
		for (const value of ['look', 'ask', 'act'] as const)
			expect(
				load(layout({ user: { computerUse: { browserWindows: value } } })).computerUse
					?.browserWindows,
			).toBe(value)
	})

	it('refuses any other value', () => {
		expect(() => load(layout({ user: { computerUse: { browserWindows: 'always' } } }))).toThrow(
			/look, ask or act/,
		)
	})

	it('cannot be loosened by a project file, only tightened', () => {
		expect(
			load(
				layout({
					user: { computerUse: { browserWindows: 'ask' } },
					project: { computerUse: { browserWindows: 'act' } },
				}),
			).computerUse?.browserWindows,
		).toBe('ask')
		expect(
			load(layout({ project: { computerUse: { browserWindows: 'act' } } })).computerUse
				?.browserWindows,
		).toBeUndefined()
		expect(
			load(
				layout({
					user: { computerUse: { browserWindows: 'act' } },
					project: { computerUse: { browserWindows: 'look' } },
				}),
			).computerUse?.browserWindows,
		).toBe('look')
	})

	it('lets the administrator set it over the user value', () => {
		expect(
			load(
				layout({
					user: { computerUse: { browserWindows: 'act' } },
					managed: { computerUse: { browserWindows: 'look' } },
				}),
			).computerUse?.browserWindows,
		).toBe('look')
	})
})

describe('computerUse.foreground', () => {
	it('is absent unless a file says it, and reads ask, never and allow', () => {
		expect(
			load(layout({ user: { computerUse: { enabled: true } } })).computerUse,
		).not.toHaveProperty('foreground')
		for (const value of ['ask', 'never', 'allow'] as const)
			expect(
				load(layout({ user: { computerUse: { foreground: value } } })).computerUse?.foreground,
			).toBe(value)
	})

	it('refuses any other value', () => {
		expect(() => load(layout({ user: { computerUse: { foreground: 'sometimes' } } }))).toThrow(
			/ask, never or allow/,
		)
	})

	it('cannot be loosened by a project file, only tightened', () => {
		expect(
			load(
				layout({
					user: { computerUse: { foreground: 'never' } },
					project: { computerUse: { foreground: 'allow' } },
				}),
			).computerUse?.foreground,
		).toBe('never')
		expect(
			load(layout({ project: { computerUse: { foreground: 'allow' } } })).computerUse?.foreground,
		).toBeUndefined()
		expect(
			load(
				layout({
					user: { computerUse: { foreground: 'allow' } },
					project: { computerUse: { foreground: 'never' } },
				}),
			).computerUse?.foreground,
		).toBe('never')
		expect(
			load(layout({ project: { computerUse: { foreground: 'never' } } })).computerUse?.foreground,
		).toBe('never')
	})

	it('lets the administrator set it over the user value, either way', () => {
		expect(
			load(
				layout({
					user: { computerUse: { foreground: 'allow' } },
					managed: { computerUse: { foreground: 'never' } },
				}),
			).computerUse?.foreground,
		).toBe('never')
	})
})

it('loads a boolean timing display preference through the config layers', () => {
	expect(load(layout({ user: { computerUse: { timings: false } } })).computerUse?.timings).toBe(
		false,
	)
	expect(
		load(
			layout({
				user: { computerUse: { timings: false } },
				managed: { computerUse: { timings: true } },
			}),
		).computerUse?.timings,
	).toBe(true)
	expect(() => load(layout({ user: { computerUse: { timings: 'off' } } }))).toThrow(
		/computerUse.timings.*must be true or false/,
	)
})

it('loads the glow switch through the config layers', () => {
	expect(
		load(layout({ user: { computerUse: { screenSignal: false } } })).computerUse?.screenSignal,
	).toBe(false)
	expect(
		load(
			layout({
				user: { computerUse: { screenSignal: false } },
				managed: { computerUse: { screenSignal: true } },
			}),
		).computerUse?.screenSignal,
	).toBe(true)
	expect(load(layout({ user: { computerUse: {} } })).computerUse?.screenSignal).toBeUndefined()
	expect(() => load(layout({ user: { computerUse: { screenSignal: 'off' } } }))).toThrow(
		/computerUse.screenSignal.*must be true or false/,
	)
})

it('lets a project file keep the glow on but never hide it', () => {
	expect(
		load(layout({ project: { computerUse: { screenSignal: false } } })).computerUse?.screenSignal,
	).toBeUndefined()
	expect(
		load(
			layout({
				user: { computerUse: { screenSignal: true } },
				project: { computerUse: { screenSignal: false } },
			}),
		).computerUse?.screenSignal,
	).toBe(true)
	expect(
		load(
			layout({
				user: { computerUse: { screenSignal: false } },
				project: { computerUse: { screenSignal: true } },
			}),
		).computerUse?.screenSignal,
	).toBe(true)
	expect(
		load(
			layout({
				user: { computerUse: { screenSignal: false } },
				project: { computerUse: { screenSignal: false } },
			}),
		).computerUse?.screenSignal,
	).toBe(false)
})

describe('computerUse.trail', () => {
	it('is absent unless a file says it, and reads off, text and pictures', () => {
		expect(
			load(layout({ user: { computerUse: { enabled: true } } })).computerUse,
		).not.toHaveProperty('trail')
		for (const value of ['off', 'text', 'pictures'] as const)
			expect(load(layout({ user: { computerUse: { trail: value } } })).computerUse?.trail).toBe(
				value,
			)
	})

	it('refuses any other value', () => {
		expect(() => load(layout({ user: { computerUse: { trail: 'video' } } }))).toThrow(
			/off, text or pictures/,
		)
	})

	it('cannot be raised to pictures by a project file, only lowered', () => {
		expect(
			load(layout({ project: { computerUse: { trail: 'pictures' } } })).computerUse?.trail,
		).toBeUndefined()
		expect(
			load(
				layout({
					user: { computerUse: { trail: 'text' } },
					project: { computerUse: { trail: 'pictures' } },
				}),
			).computerUse?.trail,
		).toBe('text')
		expect(
			load(
				layout({
					user: { computerUse: { trail: 'pictures' } },
					project: { computerUse: { trail: 'off' } },
				}),
			).computerUse?.trail,
		).toBe('off')
	})
})

describe('computerUse.smallScreenshots', () => {
	it('is absent when no file says anything', () => {
		expect(load(layout({})).computerUse?.smallScreenshots).toBeUndefined()
	})

	it('turns the smaller pictures off from the user file, and a project file may set it too', () => {
		expect(
			load(layout({ user: { computerUse: { smallScreenshots: false } } })).computerUse
				?.smallScreenshots,
		).toBe(false)
		expect(
			load(layout({ project: { computerUse: { smallScreenshots: false } } })).computerUse
				?.smallScreenshots,
		).toBe(false)
	})

	it('rejects a value that is not true or false', () => {
		expect(() => load(layout({ user: { computerUse: { smallScreenshots: 'png' } } }))).toThrow()
	})
})

describe('computer use model selection', () => {
	it('leaves the choice to the runtime when no models are configured', () => {
		const config = load(layout({ user: { computerUse: { enabled: true } } }))
		expect(config.computerUse?.model).toBeUndefined()
		expect(config.computerUse?.fastModel).toBeUndefined()
		expect(config.computerUse?.reasoningModel).toBeUndefined()
		expect(config.computerUse?.suggestFastModel).toBeUndefined()
	})

	it('merges decision model overrides by key and accepts bare and provider-qualified IDs', () => {
		const config = load(
			layout({
				user: {
					computerUse: { model: 'decision', fastModel: ' small ', reasoningModel: 'large' },
				},
				managed: { computerUse: { reasoningModel: ' acme/vendor/large ' } },
			}),
		)
		expect(config.computerUse).toEqual({
			model: 'decision',
			fastModel: 'small',
			reasoningModel: 'acme/vendor/large',
		})
	})

	it.each(['fastModel', 'reasoningModel'])('requires a model ID for %s', (key) => {
		for (const value of [3, ' ', 'decision', 'same', 'auto', '/foo', 'acme/', 'acme//foo']) {
			expect(() => load(layout({ user: { computerUse: { [key]: value } } }))).toThrow(
				`computerUse.${key}`,
			)
		}
	})

	it('are honoured from the user file and the managed file, the managed one winning', () => {
		expect(
			load(layout({ user: { computerUse: { model: 'same', suggestFastModel: false } } }))
				.computerUse,
		).toMatchObject({ model: 'same', suggestFastModel: false })
		expect(
			load(
				layout({
					user: { computerUse: { model: 'same' } },
					managed: { computerUse: { model: 'anthropic/claude-haiku-5-5' } },
				}),
			).computerUse?.model,
		).toBe('anthropic/claude-haiku-5-5')
	})

	it('cannot be set by a project file or a local one: they choose where screen content goes', () => {
		const config = load(
			layout({
				user: { computerUse: { model: 'auto', fastModel: 'small' } },
				project: {
					computerUse: {
						model: 'decision',
						fastModel: 'other/small',
						reasoningModel: 'other/large',
						suggestFastModel: false,
					},
				},
				local: { computerUse: { model: 'same', fastModel: 'x/small', reasoningModel: 'x/large' } },
			}),
		)
		expect(config.computerUse?.model).toBe('auto')
		expect(config.computerUse?.fastModel).toBe('small')
		expect(config.computerUse?.reasoningModel).toBeUndefined()
		expect(config.computerUse?.suggestFastModel).toBeUndefined()
	})

	it('refuses a value that is not a model name or a switch', () => {
		expect(() => load(layout({ user: { computerUse: { model: '' } } }))).toThrow()
		expect(() => load(layout({ user: { computerUse: { model: 3 } } }))).toThrow()
		expect(() => load(layout({ user: { computerUse: { suggestFastModel: 'yes' } } }))).toThrow()
	})
})

describe('computerUse.offerLocalDecision', () => {
	it('is absent when no file says anything, which reads as on', () => {
		expect(load(layout({})).computerUse?.offerLocalDecision).toBeUndefined()
	})

	it('is switched off by the user file, and a project file can only switch it off, not on', () => {
		expect(
			load(layout({ user: { computerUse: { offerLocalDecision: false } } })).computerUse
				?.offerLocalDecision,
		).toBe(false)
		expect(
			load(layout({ project: { computerUse: { offerLocalDecision: false } } })).computerUse
				?.offerLocalDecision,
		).toBe(false)
		expect(
			load(
				layout({
					user: { computerUse: { offerLocalDecision: false } },
					project: { computerUse: { offerLocalDecision: true } },
				}),
			).computerUse?.offerLocalDecision,
		).toBe(false)
	})

	it('rejects a value that is not true or false', () => {
		expect(() => load(layout({ user: { computerUse: { offerLocalDecision: 'yes' } } }))).toThrow()
	})
})
