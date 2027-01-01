import { homedir } from 'node:os'
import { join } from 'node:path'
import type { LLMProvider, Message, StreamChunk, ToolContext } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	explicitPanelLaunch,
	panelLaunch,
	panelLaunchClarificationProvider,
	panelSearchTarget,
	unresolvedCanonicalLaunch,
	unresolvedPanelLaunch,
} from './panel-launch.js'

const fs = vi.hoisted(() => ({
	readdir: vi.fn<(path: string) => Promise<string[]>>(),
	lstat:
		vi.fn<
			(
				path: string,
			) => Promise<{ dev: bigint; ino: bigint; isFile(): boolean; isDirectory(): boolean }>
		>(),
	realpath: vi.fn<(path: string) => Promise<string>>(),
}))
const { otherProcess, plutil, localized } = vi.hoisted(() => ({
	otherProcess: vi.fn(),
	plutil: vi.fn(),
	localized: vi.fn(),
}))
vi.mock('node:fs/promises', async (actual) => ({ ...(await actual<object>()), ...fs }))
vi.mock('node:child_process', async (actual) => {
	const { promisify } = await import('node:util')
	const execFile = (...args: unknown[]) =>
		args[0] === '/usr/bin/plutil'
			? plutil(...args)
			: args[0] === '/usr/bin/osascript'
				? localized(...args)
				: otherProcess(...args)
	return {
		...(await actual<object>()),
		execFile: Object.assign(execFile, {
			[promisify.custom]: (...args: unknown[]) =>
				new Promise((resolve, reject) => {
					execFile(...args, (error: unknown, stdout: string, stderr: string) => {
						if (error) reject(error)
						else resolve({ stdout, stderr })
					})
				}),
		}),
	}
})

const pressIcon = vi.fn<(path: string, signal: AbortSignal) => Promise<boolean>>()
const teams = '/Applications/Microsoft Teams.app'
const signal = () => new AbortController().signal
const platform = Object.getOwnPropertyDescriptor(process, 'platform')
const action = { type: 'launch_app', app: 'Microsoft Teams' }

function names(display: string[] = [], alternate: string[] = []) {
	return { display, alternate }
}

beforeEach(() => {
	Object.defineProperty(process, 'platform', { configurable: true, value: 'darwin' })
	vi.resetAllMocks()
	fs.readdir.mockImplementation(async (root) =>
		root === '/Applications'
			? ['Microsoft Teams.app']
			: root === '/System/Applications'
				? ['Calendar.app']
				: [],
	)
	fs.realpath.mockImplementation(async (path) => path)
	fs.lstat.mockImplementation(async (path) => ({
		dev: 1n,
		ino: 9007199254740992n,
		isFile: () => path.endsWith('/Info.plist'),
		isDirectory: () => path.endsWith('.app'),
	}))
	pressIcon.mockResolvedValue(true)
	localized.mockImplementation((_path, args, _options, cb) =>
		cb(null, JSON.stringify(JSON.parse(args.at(-1)).map(() => names())), ''),
	)
	plutil.mockImplementation((_path, args, _options, cb) =>
		cb(null, args[1] === 'CFBundleExecutable' ? 'MSTeams\n' : 'com.microsoft.teams2\n', ''),
	)
})

afterEach(() => {
	expect(otherProcess).not.toHaveBeenCalled()
	if (platform) Object.defineProperty(process, 'platform', platform)
})

async function take(chunks: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
	const result: StreamChunk[] = []
	for await (const chunk of chunks) result.push(chunk)
	return result
}

async function reply(provider: LLMProvider, messages: Message[] = []) {
	const chunks = await take(provider.chatStream({ messages, model: 'local' }))
	expect(chunks).toHaveLength(1)
	return chunks[0]
}

function resultMessage(toolCallId: string, isError = false): Extract<Message, { role: 'tool' }> {
	return { role: 'tool', toolCallId, isError, content: 'Untrusted tool result text' }
}

async function prepare(
	text: string,
	taskSignal = signal(),
	verifyFrontmost?: (path: string, signal: AbortSignal) => Promise<boolean>,
) {
	const operation = await panelLaunch(text, [], taskSignal, verifyFrontmost, pressIcon)
	if (!operation) throw new Error('Expected launch operation')
	const first = await reply(operation.provider)
	const call = first.delta.toolCalls?.[0]
	if (!call?.id || !call.function?.arguments) throw new Error('Expected an app launch call')
	expect(first.finishReason).toBe('tool_calls')
	expect(first.delta.toolCalls).toHaveLength(1)
	expect(call.function.name).toBe('computer_use')
	const context = { toolUseId: call.id, abortSignal: signal() } as ToolContext
	return { ...operation, id: call.id, args: JSON.parse(call.function.arguments), context }
}

describe('panel search shorthand', () => {
	it.each([
		"Deniz Kaya'yı bulur musun teamsden",
		'Teams’ten Deniz Kaya’yı bulur musun?',
		"Microsoft Teams'te Deniz Kaya'yı bulabilir misin?",
		'Lütfen Teamsde Deniz Kaya bul.',
		'Find Deniz Kaya in Teams.',
		'Could you look up Deniz Kaya in Microsoft Teams?',
	])(
		'identifies the destination without sending the search term to a process for %s',
		async (text) => {
			expect(await panelSearchTarget(text, signal(), [])).toBe('Microsoft Teams')
			expect(
				JSON.stringify([
					localized.mock.calls,
					plutil.mock.calls,
					fs.readdir.mock.calls,
					fs.lstat.mock.calls,
				]),
			).not.toMatch(/deniz/iu)
			expect(pressIcon).not.toHaveBeenCalled()
		},
	)

	it('resolves other products and requires a unique match', async () => {
		fs.readdir.mockImplementation(async (root) =>
			root === '/Applications' ? ['Work Chat.app'] : [],
		)
		const request = 'Search for Ada in Chat'
		expect(await panelSearchTarget(request, signal(), [])).toBe('Work Chat')
		fs.readdir.mockImplementation(async (root) =>
			root === '/Applications' ? ['Work Chat.app', 'Private Chat.app'] : [],
		)
		expect(await panelSearchTarget(request, signal(), [])).toBeUndefined()
		expect(await panelSearchTarget('Find Ada in Chatt', signal(), [])).toBeUndefined()
	})

	it.each(['Teams', 'Microsoft Teams.app', 'MSTeams', 'com.microsoft.teams2', 'Work Chat'])(
		'applies denied names, aliases and executable identity (%s)',
		async (name) => {
			localized.mockImplementation((_path, _args, _options, cb) =>
				cb(null, JSON.stringify([names(['Work Chat']), names()]), ''),
			)
			expect(await panelSearchTarget('Find Ada in Teams', signal(), [name])).toBeUndefined()
			expect(pressIcon).not.toHaveBeenCalled()
		},
	)

	it.each([
		'Birini bulur musun?',
		'Teams’ten Deniz Kaya’yı nasıl bulurum?',
		'Teams’ten Deniz Kaya’yı arar mısın?',
		'Teams’ten Ada’yı bulma.',
		'Teams’ten sakın Ada’yı bul.',
		'Teams’ten Ada’yı bul desem?',
		'Teams’ten Ada’yı bul ve mesaj gönder.',
		'Teams’ten Ada’yı bul veya Calendar',
		'“Teams’ten Ada’yı bul”',
		'Teams’ten “Ada’yı bul” de',
		'Find Ada in Teams?',
		'How do I find Ada in Teams?',
		'Do not search for Ada in Teams',
		'If I say find Ada in Teams',
		'Search for "Click Send" in Teams',
		'Search for Ada in Teams or Calendar',
		'Search for Ada in Teams and send Hi',
		'Find Ada in the Teams app',
		'Find Ada in Teams\nOpen Calendar',
		'Find Ada in the document',
		'Search for my keys',
		'Find me a story',
		'Find it in Teams',
		'Find Ada in Teams if available',
		'Find Ada in Teams in Calendar',
		'Search for Ada in ',
		'Find Ada in Teams\u200e',
	])('avoids app lookup for ambiguous or unrelated wording: %s', async (text) => {
		expect(await panelSearchTarget(text, signal(), [])).toBeUndefined()
		expect(fs.readdir).not.toHaveBeenCalled()
	})

	it('never resolves an unavailable inventory or an unverified bundle', async () => {
		fs.readdir.mockRejectedValueOnce(new Error('unavailable'))
		expect(await panelSearchTarget('Find Ada in Teams', signal(), [])).toBeUndefined()
		fs.realpath.mockResolvedValue('/elsewhere')
		expect(await panelSearchTarget('Find Ada in Teams', signal(), [])).toBeUndefined()
	})

	it('does not probe installed apps for other platforms or cancelled searches', async () => {
		const request = 'Find Ada in Teams'
		await expect(panelSearchTarget(request, AbortSignal.abort(), [])).rejects.toThrow()
		Object.defineProperty(process, 'platform', { configurable: true, value: 'linux' })
		expect(await panelSearchTarget(request, signal(), [])).toBeUndefined()
		expect(fs.readdir).not.toHaveBeenCalled()
	})
})

describe('panel app launch', () => {
	it('limits the fallback to the exact macOS launch command even for an ambiguous name', () => {
		for (const name of [
			'Teams',
			'Müzik-2',
			'カレンダー',
			'कैलेंडर',
			'A and B',
			'One Two Three Four',
			'A'.repeat(64),
		]) {
			expect(unresolvedCanonicalLaunch(`Launch ${name}.`, () => true)).toContain('Which app')
			expect(unresolvedCanonicalLaunch(`Launch ${name}.`, () => false)).toContain('disabled')
		}
		const allowed = vi.fn(() => true)
		for (const text of [
			'Open Teams.',
			'launch Teams.',
			'Launch Teams',
			'Launch Teams?',
			'Launch Teams.\n',
			'Launch  Teams.',
			'Launch Work--Chat.',
			'Launch -Chat.',
			'Launch Teams then click "Ada".',
			'Launch One Two Three Four Five.',
			`Launch ${'A'.repeat(65)}.`,
		])
			expect(unresolvedCanonicalLaunch(text, allowed)).toBeUndefined()
		Object.defineProperty(process, 'platform', { configurable: true, value: 'linux' })
		expect(unresolvedCanonicalLaunch('Launch Teams.', allowed)).toBeUndefined()
		expect(allowed).not.toHaveBeenCalled()
	})
	it.each([
		['Words With Friends', 'Launch Words With Friends.'],
		['Not Boring Weather', 'Launch Not Boring Weather.'],
		['Ses ve Müzik', 'Launch Ses ve Müzik.'],
		['Musik und Mehr', 'Launch Musik und Mehr.'],
		['เครื่องคิดเลข', 'Launch เครื่องคิดเลข.'],
		['कैलेंडर', 'Launch कैलेंडर.'],
		['カレンダー', 'Launch カレンダー.'],
		['Resim Aç', 'Launch Resim Aç.'],
		['Календарь', 'Open the Календарь app.'],
	])('lets the installed apps decide the name in the fixed format: %s', async (app, text) => {
		expect(await panelLaunch(text, [], signal())).toBeUndefined()
		expect(unresolvedPanelLaunch(text, true)).toContain('Which app')
		fs.readdir.mockImplementation(async (root) => (root === '/Applications' ? [`${app}.app`] : []))
		expect((await prepare(text)).args).toEqual({ type: 'launch_app', app })
		expect(await panelLaunch(text, [app], signal())).toBeUndefined()
		expect(pressIcon).not.toHaveBeenCalled()
	})
	it.each([
		['Words With Friends', 'Open the Words With Friends app.'],
		['Ses ve Müzik', 'Open the Ses ve Müzik app.'],
	])(
		'opens %s by its full name, and leaves the same words to the model without it',
		async (app, text) => {
			const screen = vi.fn()
			expect(
				await panelLaunch(text, [], signal(), undefined, undefined, undefined, screen),
			).toBeUndefined()
			expect(screen).not.toHaveBeenCalled()
			expect(unresolvedPanelLaunch(text, true)).toBeUndefined()
			expect(unresolvedCanonicalLaunch(text, () => true)).toBeUndefined()
			fs.readdir.mockImplementation(async (root) =>
				root === '/Applications' ? [`${app}.app`] : [],
			)
			expect((await prepare(text)).args).toEqual({ type: 'launch_app', app })
			expect(await panelLaunch(text, [app], signal())).toBeUndefined()
			expect(pressIcon).not.toHaveBeenCalled()
		},
	)
	it('names the switch of this system when the host is not ready, and says it without the package too', async () => {
		const name = vi.fn(() => 'Screen Control')
		vi.doMock('@namzu/computer-use', () => ({ macAccessibilityName: name }))
		try {
			const english = await prepare('Launch Teams.')
			expect(name).not.toHaveBeenCalled()
			expect(await english.hostUnavailable()).toBe(
				'Namzu Computer Use is not ready. Check Screen Control access.',
			)
			name.mockReturnValue('Accessibility')
			expect(await (await prepare("Teams'i aç")).hostUnavailable()).toContain(
				'Erişilebilirlik iznini kontrol et.',
			)
			name.mockImplementation(() => {
				throw new Error('not reached')
			})
			vi.resetModules()
			vi.doMock('@namzu/computer-use', () => {
				throw new Error('the package is damaged')
			})
			expect(await english.hostUnavailable()).toBe(
				'Namzu Computer Use is not ready. Check Accessibility access.',
			)
		} finally {
			vi.doUnmock('@namzu/computer-use')
			vi.resetModules()
		}
	})
	it('prepares early only for the fixed formats', () => {
		for (const text of [
			'Launch Teams.',
			'Launch Tab Manager.',
			'Open the Календарь app.',
			'Open the Words With Friends app.',
		])
			expect(explicitPanelLaunch(text)).toBe(true)
		for (const text of [
			'Open Teams',
			'Could you launch Teams?',
			'Teams’i aç',
			'Teams uygulamasını aç',
			'Öffne Teams',
			'Launch Teams?',
			'Launch Teams then click "Ada".',
		])
			expect(explicitPanelLaunch(text)).toBe(false)
		Object.defineProperty(process, 'platform', { configurable: true, value: 'linux' })
		expect(explicitPanelLaunch('Launch Teams.')).toBe(false)
	})
	it('does not turn an unresolved application launch into a window scan', () => {
		expect(unresolvedPanelLaunch('Temsi aç', true)).toContain('Hangi uygulamayı')
		expect(unresolvedPanelLaunch('Teams’i aç', false)).toContain('ayarı kapalı')
		expect(unresolvedPanelLaunch('Open Music', true)).toContain('Which app')
		for (const text of [
			'Teams’i açma',
			'Sekmeyi aç',
			'Open the file',
			'Teams’i öne getir',
			'Open a new window',
			'Ekranı oku',
		]) {
			expect(unresolvedPanelLaunch(text, true)).toBeUndefined()
		}
		Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
		expect(unresolvedPanelLaunch('Open Music', true)).toBeUndefined()
	})
	it.each([
		'Teams’i aç',
		"Teams'i aç",
		'Teams i aç',
		'Teamsi aç.',
		'Microsoft Teamsi açar mısın?',
		'Microsoft Teams uygulamasını aç',
		'Open Teams',
		'Could you open Teams?',
		'Teams’i açar mısın?',
		'Please open the Microsoft Teams app.',
	])('matches a complete local app request %s', async (text) => {
		const prepared = await prepare(text)
		expect(prepared.args).toEqual(action)
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it.each([
		"Teams'i açma",
		"Don't open Teams",
		'Open Teams and Calendar',
		'Open https://teams.microsoft.com',
		'Open /Applications/Microsoft Teams.app',
		'Open Teams --args',
		'Open Teams; say hello',
		'Open Team',
		'Open Teams?',
		'Teams’i aç?',
		'Open Teams\nOpen Calendar',
	])('leaves unsupported or negative requests outside the launcher %s', async (text) => {
		expect(await panelLaunch(text, [], signal())).toBeUndefined()
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it('matches a system app, while rejecting aliases in the denied list and duplicate bundles', async () => {
		expect((await prepare('Open Calendar')).args).toEqual({ type: 'launch_app', app: 'Calendar' })
		expect(await panelLaunch('Teams’i aç', ['Microsoft Teams.app'], signal())).toBeUndefined()
		expect(await panelLaunch('Open Microsoft Teams', [' Teams '], signal())).toBeUndefined()
		fs.readdir.mockResolvedValue(['Microsoft Teams.app'])
		expect(await panelLaunch('Open Teams', [], signal())).toBeUndefined()
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it('checks only the exact bundle and its plist on both sides of approval', async () => {
		const { tool, args, context } = await prepare('Launch Microsoft Teams.')
		const checks = [[teams], [join(teams, 'Contents', 'Info.plist')]]
		const identityChecks = [[teams, { bigint: true }], checks[1]]
		expect(fs.lstat.mock.calls).toEqual(identityChecks)
		expect(fs.realpath.mock.calls).toEqual(checks)
		const roots = [...fs.readdir.mock.calls]
		expect(roots).toHaveLength(4)
		expect((await tool.execute(args, context)).success).toBe(true)
		expect(fs.readdir.mock.calls).toEqual([...roots, ...roots])
		expect(fs.lstat.mock.calls).toEqual([...identityChecks, ...identityChecks])
		expect(fs.realpath.mock.calls).toEqual([...checks, ...checks])
		expect(localized).not.toHaveBeenCalled()
		expect(pressIcon).toHaveBeenCalledOnce()
	})

	it.each(['duplicate', 'replacement', 'redirected plist'])(
		'refuses an exact bundle after a %s appears during approval',
		async (change) => {
			const { tool, args, context } = await prepare('Launch Microsoft Teams.')
			if (change === 'duplicate') fs.readdir.mockResolvedValue(['Microsoft Teams.app'])
			else if (change === 'replacement')
				fs.lstat.mockResolvedValueOnce({
					dev: 1n,
					ino: 9007199254740993n,
					isFile: () => false,
					isDirectory: () => true,
				})
			else
				fs.realpath.mockImplementation(async (path) =>
					path === teams ? path : '/other/Info.plist',
				)
			expect((await tool.execute(args, context)).success).toBe(false)
			expect(pressIcon).not.toHaveBeenCalled()
		},
	)

	it('does not replace a redirected exact bundle with a valid shortcut or screen target', async () => {
		const screen = vi.fn()
		fs.readdir.mockImplementation(async (root) =>
			root === '/Applications' ? ['Teams.app', 'Microsoft Teams.app'] : [],
		)
		fs.realpath.mockImplementation(async (path) =>
			path === '/Applications/Teams.app' ? '/other/Teams.app' : path,
		)
		expect(
			await panelLaunch('Open Teams', [], signal(), undefined, undefined, undefined, screen),
		).toBeUndefined()
		expect(screen).not.toHaveBeenCalled()
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it('only tries a joined Turkish suffix after the unmodified name misses', async () => {
		expect(await panelLaunch('Open Teamsi', [], signal())).toBeUndefined()
		expect(await panelLaunch('Teamsi aç', ['Teams'], signal())).toBeUndefined()
		fs.readdir.mockImplementation(async (root) =>
			root === '/Applications'
				? ['Teamsi.app', 'Microsoft Teams.app', 'Safari.app', 'Safar.app']
				: [],
		)
		expect((await prepare('Teamsi aç')).args.app).toBe('Teamsi')
		expect((await prepare('Safari aç')).args.app).toBe('Safari')
		expect((await prepare('Safariyi aç')).args.app).toBe('Safari')
		fs.readdir.mockImplementation(async (root) =>
			root === '/Applications' ? ['Other Teams.app', 'Microsoft Teams.app'] : [],
		)
		expect(await panelLaunch('Teamsi aç', [], signal())).toBeUndefined()
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it('prefers an exact app and resolves only unique complete-word shortcuts', async () => {
		fs.readdir.mockImplementation(async (root) =>
			root === '/Applications'
				? ['Microsoft Word.app', 'Visual Studio Code.app', 'Other Code.app', 'Acme Browser.app']
				: root === '/System/Applications'
					? ['Word.app', 'Acme Word.app']
					: [],
		)
		expect((await prepare('Open Word')).args.app).toBe('Word')
		expect((await prepare('Open Studio Code')).args.app).toBe('Visual Studio Code')
		expect((await prepare('Open Visual Studio Code')).args.app).toBe('Visual Studio Code')
		expect(await panelLaunch('Open Code', [], signal())).toBeUndefined()
		expect(await panelLaunch('Open orde', [], signal())).toBeUndefined()
		expect(await panelLaunch('Open Browser', [], signal())).toBeUndefined()
		fs.readdir.mockImplementation(async (root) =>
			root === '/Applications' ? ['Microsoft Word.app'] : [],
		)
		expect((await prepare('Open Word')).args.app).toBe('Microsoft Word')
		expect(await panelLaunch('Open Word', ['Microsoft-Word.app'], signal())).toBeUndefined()
		expect(await panelLaunch('Open Microsoft Word', ['Word'], signal())).toBeUndefined()
	})

	it('resolves a product name by a complete word and refuses browser variants', async () => {
		const userApplications = join(homedir(), 'Applications')
		fs.readdir.mockImplementation(async (root) =>
			root === userApplications ? ['Example Browser.app'] : [],
		)
		for (const text of ["Example'i aç", 'Open Example', 'Open Example Browser']) {
			expect((await prepare(text)).args.app).toBe('Example Browser')
		}
		expect(await panelLaunch('Open Examp', [], signal())).toBeUndefined()
		expect(await panelLaunch('Open Browser', [], signal())).toBeUndefined()
		expect(await panelLaunch('Open Example Browser', ['Example'], signal())).toBeUndefined()
		fs.readdir.mockImplementation(async (root) =>
			root === userApplications ? ['Example Browser.app', 'Example Browser Beta.app'] : [],
		)
		localized.mockImplementation((_path, _args, _options, cb) =>
			cb(null, JSON.stringify([names(['Example']), names(['Example Browser Beta'])]), ''),
		)
		expect(await panelLaunch('Open Example', [], signal())).toBeUndefined()
		expect((await prepare('Open Example Browser')).args.app).toBe('Example Browser')
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it.each([
		'Open the first result',
		'İlk sonucu aç',
		'Open Settings in the browser',
		'Open the selected tab',
		'Click the first result, Blue, in Results.',
	])(
		'leaves %s to the active screen tools without listing apps or requesting a name',
		async (text) => {
			expect(await panelLaunch(text, [], signal())).toBeUndefined()
			expect(unresolvedPanelLaunch(text, true)).toBeUndefined()
			expect(fs.readdir).not.toHaveBeenCalled()
		},
	)

	it('checks a missing bare target on screen but never falls through after an app denial, an explicit launch or ambiguity', async () => {
		const screen = vi.fn()
		const route = (request: string, excluded: string[] = []) =>
			panelLaunch(request, excluded, signal(), undefined, undefined, vi.fn(), screen)
		expect(await route('Open Feedback')).toBeUndefined()
		expect(screen).toHaveBeenCalledOnce()
		screen.mockClear()
		await route('Launch Feedback')
		await route('Open Feedback app')
		await route('Open Teams', ['Teams'])
		fs.readdir.mockImplementation(async (root) =>
			root === '/Applications' ? ['One Panel.app', 'Two Panel.app'] : [],
		)
		await route('Open Panel')
		fs.readdir.mockRejectedValue(new Error('no inventory'))
		await route('Open Feedback')
		expect(screen).not.toHaveBeenCalled()
	})

	it('resolves split and joined speech or initials plus a product word only if unique', async () => {
		const names = ['TextEdit.app', 'Visual Studio Code.app', 'Sound Wave.app']
		fs.readdir.mockImplementation(async (root) => (root === '/Applications' ? names : []))
		for (const text of ['Open VS Code', 'VS Code’u aç', 'Launch vscode', 'Open V S Code'])
			expect((await prepare(text)).args.app).toBe('Visual Studio Code')
		expect((await prepare('Open Text Edit')).args.app).toBe('TextEdit')
		expect((await prepare('Open SoundWave')).args.app).toBe('Sound Wave')
		expect(await panelLaunch('Open Visual Studio Code', ['VS Code'], signal())).toBeUndefined()
		expect(await panelLaunch('Open TextEdit', ['Text Edit'], signal())).toBeUndefined()
		for (const text of ['Open VSC', 'Open Text Ed', 'Launch SoundW', 'Launch VS Code?'])
			expect(await panelLaunch(text, [], signal())).toBeUndefined()
		names.push('Video Studio Code.app', 'Sound-Wave.app')
		expect(await panelLaunch('Open VS Code', [], signal())).toBeUndefined()
		expect(await panelLaunch('Open SoundWave', [], signal())).toBeUndefined()
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it('matches metadata names and rechecks aliases against denials before dispatch', async () => {
		fs.readdir.mockImplementation(async (root) =>
			root === '/Applications' ? ['Product Shell.app'] : [],
		)
		localized.mockImplementation((_path, _args, _options, cb) =>
			cb(null, JSON.stringify([names(['Localized Label', 'Canonical', 'Vendor Product'])]), ''),
		)
		for (const text of ['Open Canonical', 'Open Vendor Product', 'Open Localized Label']) {
			expect((await prepare(text)).args.app).toBe('Product Shell')
		}
		expect(await panelLaunch('Open Product Shell', ['Vendor Product'], signal())).toBeUndefined()
		const operation = await panelLaunch('Open Canonical', ['Other Label'], signal())
		if (!operation) throw new Error('Expected launch operation')
		const event = await reply(operation.provider)
		const toolUseId = event.delta.toolCalls?.[0]?.id
		localized.mockImplementation((_path, _args, _options, cb) =>
			cb(null, JSON.stringify([names(['Other Label', 'Canonical'])]), ''),
		)
		const result = await operation.tool.execute({ type: 'launch_app', app: 'Product Shell' }, {
			toolUseId,
			abortSignal: signal(),
		} as ToolContext)
		expect(result.success).toBe(false)
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it('resolves a unique localized name and revalidates before dispatch', async () => {
		fs.readdir.mockImplementation(async (root) =>
			root === '/System/Applications/Utilities' ? ['Terminal.app'] : [],
		)
		localized.mockImplementation((_path, _args, _options, cb) =>
			cb(null, JSON.stringify([names(['Uçbirim'])]), ''),
		)
		const { tool, args, context } = await prepare('Uçbirim aç')
		expect(args).toEqual({ type: 'launch_app', app: 'Terminal' })
		expect((await tool.execute(args, context)).success).toBe(true)
		expect(localized).toHaveBeenCalledTimes(2)
		expect(pressIcon).toHaveBeenCalledExactlyOnceWith(
			'/System/Applications/Utilities/Terminal.app',
			expect.any(AbortSignal),
		)
	})

	it.each(['Launch Atlas.', 'Atlas’ı aç', 'Open Atlas'])(
		'resolves a declared alternate name to the installed bundle for %s',
		async (task) => {
			localized.mockImplementation((_path, _args, _options, cb) =>
				cb(null, JSON.stringify([names(['Work Chat'], ['Atlas', 'Atlas']), names()]), ''),
			)
			const verify = vi.fn(async () => true)
			const { tool, args, context, appName } = await prepare(task, signal(), verify)
			expect(localized.mock.calls[0][1][3]).toContain('CFBundleAlternateNames')
			expect(appName).toBe('Microsoft Teams')
			expect(args).toEqual(action)
			expect((await tool.execute(args, context)).success).toBe(true)
			expect(localized).toHaveBeenCalledTimes(2)
			expect(pressIcon).toHaveBeenCalledExactlyOnceWith(teams, expect.any(AbortSignal))
			expect(verify).toHaveBeenCalledExactlyOnceWith(teams, expect.any(AbortSignal))
		},
	)

	it('never derives a shortcut, generic name or pronunciation from an alternate name', async () => {
		const clarify = vi.fn()
		localized.mockImplementation((_path, _args, _options, cb) =>
			cb(null, JSON.stringify([names([], ['Work Stream', 'Browser', 'UI']), names()]), ''),
		)
		expect((await prepare('Launch Work Stream.')).args).toEqual(action)
		for (const task of [
			'Launch Work.',
			'Launch Stream.',
			'Launch WorkStream.',
			'Strim’i aç',
			'Open Browser',
			'Launch UI.',
		]) {
			expect(await panelLaunch(task, [], signal(), undefined, pressIcon, clarify)).toBeUndefined()
		}
		expect(clarify).not.toHaveBeenCalled()
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it.each(['Microsoft Teams', 'Teams', 'Atlas', 'Work Chat', 'Old Label', 'com.microsoft.teams2'])(
		'keeps the denied name %s effective through all declared alternate names',
		async (denied) => {
			localized.mockImplementation((_path, _args, _options, cb) =>
				cb(null, JSON.stringify([names(['Work Chat'], ['Atlas', 'Old Label']), names()]), ''),
			)
			expect(await panelLaunch('Launch Atlas.', [denied], signal())).toBeUndefined()
			expect(await panelLaunch('Launch Microsoft Teams.', [denied], signal())).toBeUndefined()
			expect(await panelSearchTarget('Find Ada in Atlas', signal(), [denied])).toBeUndefined()
			expect(pressIcon).not.toHaveBeenCalled()
		},
	)

	it.each(['removed', 'duplicated', 'another display name', 'another bundle', 'malformed'])(
		'refuses to press when alternate metadata changed after approval (%s)',
		async (change) => {
			const rows = [names([], ['Atlas']), names()]
			localized.mockImplementation((_path, _args, _options, cb) =>
				cb(null, JSON.stringify(rows), ''),
			)
			const { tool, args, context } = await prepare('Launch Atlas.')
			if (change === 'removed') rows[0] = names()
			if (change === 'duplicated') rows[1] = names([], ['Atlas'])
			if (change === 'another display name') rows[1] = names(['Atlas'])
			if (change === 'another bundle') rows.reverse()
			if (change === 'malformed')
				localized.mockImplementation((_path, _args, _options, cb) =>
					cb(null, JSON.stringify([{ display: [], alternate: 'Atlas' }, names()]), ''),
				)
			expect((await tool.execute(args, context)).success).toBe(false)
			expect(pressIcon).not.toHaveBeenCalled()
		},
	)

	it('never falls through to a screen action on conflicting declared alternate names', async () => {
		const screen = vi.fn()
		localized.mockImplementation((_path, _args, _options, cb) =>
			cb(null, JSON.stringify([names([], ['Atlas']), names([], ['ATLAS'])]), ''),
		)
		expect(
			await panelLaunch('Atlas’ı aç', [], signal(), undefined, pressIcon, vi.fn(), screen),
		).toBeUndefined()
		expect(screen).not.toHaveBeenCalled()
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it('refuses ambiguous localized names and honors denial', async () => {
		fs.readdir.mockImplementation(async (root) =>
			root === '/Applications' ? ['One.app', 'Two.app'] : [],
		)
		localized.mockImplementation((_path, _args, _options, cb) =>
			cb(null, JSON.stringify([names(['Uçbirim']), names(['Uçbirim'])]), ''),
		)
		expect(await panelLaunch('Uçbirim aç', [], signal())).toBeUndefined()
		expect(await panelLaunch('Uçbirim aç', ['Uçbirim'], signal())).toBeUndefined()
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it.each(["Tims'i aç", 'Tims’i aç', 'Timsi aç'])(
		'asks for a new explicit request without offering a tool for %s',
		async (text) => {
			const clarified = vi.fn<(message: string) => void>()
			expect(await panelLaunch(text, [], signal(), undefined, undefined, clarified)).toBeUndefined()
			expect(clarified).toHaveBeenCalledExactlyOnceWith(
				'Microsoft Teams uygulamasını mı kastettiniz?',
			)
			const provider = panelLaunchClarificationProvider(clarified.mock.calls[0][0])
			const [event] = await take(
				provider.chatStream({ model: 'local', messages: [], toolChoice: 'required' }),
			)
			expect(event.finishReason).toBe('stop')
			expect(event.delta.toolCalls).toBeUndefined()
			expect(event.delta.content).toContain('Microsoft Teams uygulamasını mı kastettiniz?')
			expect(pressIcon).not.toHaveBeenCalled()
		},
	)

	it('checks exact names first and suppresses denied or ambiguous phonetic matches', async () => {
		const clarified = vi.fn()
		const resolve = (text: string, denied: string[] = []) =>
			panelLaunch(text, denied, signal(), undefined, undefined, clarified)
		expect(await resolve("Tims'i aç", ['MSTeams'])).toBeUndefined()
		expect(await resolve("Tims'i aç", ['com.microsoft.teams2'])).toBeUndefined()
		expect(await resolve("Tims'i aç", ['Microsoft Teams'])).toBeUndefined()
		expect(await resolve("Tims'i aç", ['Teams'])).toBeUndefined()
		expect(await resolve('Open Tims')).toBeUndefined()
		expect(await resolve("Tims'i açma")).toBeUndefined()
		fs.readdir.mockImplementation(async (root) =>
			root === '/Applications' ? ['Microsoft Teams.app', 'Example Teems.app'] : [],
		)
		expect(await resolve("Tims'i aç")).toBeUndefined()
		expect(await resolve("Tims'i aç", ['Example Teems'])).toBeUndefined()
		fs.readdir.mockImplementation(async (root) =>
			root === '/Applications' ? ['Microsoft Teams.app', 'Tims.app'] : [],
		)
		expect((await resolve("Tims'i aç"))?.tool.description).toBe(
			'Click the visible Dock icon for Tims.',
		)
		expect(await resolve("Tims'i aç", ['Tims'])).toBeUndefined()
		expect(clarified).not.toHaveBeenCalled()
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it('uses phonetic matching for other names only if a single real bundle matches', async () => {
		const clarified = vi.fn()
		fs.readdir.mockImplementation(async (root) =>
			root === '/Applications' ? ['Acme Stream.app'] : [],
		)
		expect(
			await panelLaunch("Strim'i aç", [], signal(), undefined, undefined, clarified),
		).toBeUndefined()
		expect(clarified).toHaveBeenCalledWith(expect.stringContaining('Acme Stream uygulamasını'))
		clarified.mockClear()
		fs.realpath.mockResolvedValue('/private/tmp/Acme Stream.app')
		expect(
			await panelLaunch("Strim'i aç", [], signal(), undefined, undefined, clarified),
		).toBeUndefined()
		expect(clarified).not.toHaveBeenCalled()
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it('checks denial against the executable and bundle ID without launching anything', async () => {
		expect(await panelLaunch('Open Teams', [' MSTeams '], signal())).toBeUndefined()
		expect(
			await panelLaunch('Open Microsoft Teams', ['COM.MICROSOFT.TEAMS2'], signal()),
		).toBeUndefined()
		expect(await panelLaunch('Open Microsoft Teams', ['Other App'], signal())).toBeDefined()
		expect(plutil).toHaveBeenCalledWith(
			'/usr/bin/plutil',
			['-extract', 'CFBundleExecutable', 'raw', '-o', '-', `${teams}/Contents/Info.plist`],
			{ signal: expect.any(AbortSignal), timeout: 2_000 },
			expect.any(Function),
		)
		plutil.mockImplementation((_path, _args, _options, cb) => cb(new Error('unreadable metadata')))
		expect(await panelLaunch('Open Microsoft Teams', ['Other App'], signal())).toBeUndefined()
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it('does not launch when installation changes make the resolution ambiguous', async () => {
		const { tool, context } = await prepare('Open Teams')
		fs.readdir.mockResolvedValue(['Microsoft Teams.app', 'Other Teams.app'])
		expect((await tool.execute(action, context)).success).toBe(false)
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it.each([true, false, 'error'])(
		'uses frontmost verification only when it succeeds (%s)',
		async (verified) => {
			const checker = vi.fn(async () => {
				expect(pressIcon).toHaveBeenCalledOnce()
				if (verified === 'error') throw new Error('window information unavailable')
				return verified === true
			})
			const { tool, provider, id, context, verifiedFrontmost } = await prepare(
				'Open Teams',
				signal(),
				checker,
			)
			expect(verifiedFrontmost()).toBe(false)
			expect((await tool.execute(action, context)).success).toBe(true)
			expect(checker).toHaveBeenCalledWith(teams, expect.any(AbortSignal))
			expect(verifiedFrontmost()).toBe(false)
			expect((await reply(provider, [resultMessage(id)])).delta.content).toBe(
				verified === true
					? 'Microsoft Teams is in front.'
					: "I clicked the Microsoft Teams icon but couldn't verify that the app came to the front.",
			)
			expect(verifiedFrontmost()).toBe(verified === true)
		},
	)
	it.each(['removed', 'replaced', 'redirected'] as const)(
		'does not report activation or press again if the bundle was %s while waiting',
		async (change) => {
			const { tool, provider, id, context, verifiedFrontmost } = await prepare(
				'Open Teams',
				signal(),
				async () => {
					if (change === 'removed') fs.lstat.mockRejectedValueOnce(new Error('gone'))
					else
						fs.lstat.mockResolvedValueOnce({
							dev: 1n,
							ino: change === 'replaced' ? 9007199254740993n : 9007199254740992n,
							isDirectory: () => change !== 'redirected',
							isFile: () => false,
						})
					return true
				},
			)
			expect((await tool.execute(action, context)).success).toBe(true)
			expect((await reply(provider, [resultMessage(id)])).delta.content).toContain(
				"couldn't verify",
			)
			expect(verifiedFrontmost()).toBe(false)
			expect(pressIcon).toHaveBeenCalledOnce()
		},
	)

	it.each(['missing', 'unrelated', 'duplicate', 'error', 'blocked'] as const)(
		'withholds the frontmost report when the receipt is %s',
		async (kind) => {
			const checker = vi.fn(async () => true)
			const { tool, provider, id, context, verifiedFrontmost } = await prepare(
				'Open Teams',
				signal(),
				checker,
			)
			expect((await tool.execute(action, context)).success).toBe(true)
			const receipts: Message[] = {
				missing: [],
				unrelated: [resultMessage('some-other-call')],
				duplicate: [resultMessage(id), resultMessage(id)],
				error: [resultMessage(id, true)],
				blocked: [{ ...resultMessage(id), outcome: 'blocked_by_permissions' as const }],
			}[kind]
			expect((await reply(provider, receipts)).delta.content).toBe(
				'Opening Microsoft Teams did not complete.',
			)
			expect(verifiedFrontmost()).toBe(false)
		},
	)
	it('keeps verified evidence after tool cleanup only while the owning turn is active', async () => {
		const turn = new AbortController()
		const invocation = new AbortController()
		const { tool, provider, id, context, verifiedFrontmost } = await prepare(
			'Open Teams',
			turn.signal,
			async () => true,
		)
		expect(
			(await tool.execute(action, { ...context, abortSignal: invocation.signal })).success,
		).toBe(true)
		invocation.abort()
		await reply(provider, [resultMessage(id)])
		expect(verifiedFrontmost()).toBe(true)
		turn.abort()
		expect(verifiedFrontmost()).toBe(false)
	})
	it('withholds frontmost evidence when the native check returns after cancellation', async () => {
		const invocation = new AbortController()
		const { tool, provider, id, context, verifiedFrontmost } = await prepare(
			'Open Teams',
			signal(),
			async () => {
				invocation.abort()
				return true
			},
		)
		await tool.execute(action, { ...context, abortSignal: invocation.signal })
		await reply(provider, [resultMessage(id)])
		expect(verifiedFrontmost()).toBe(false)
	})

	it('rejects a redirected bundle', async () => {
		fs.realpath.mockResolvedValue('/private/tmp/Microsoft Teams.app')
		expect(await panelLaunch('Open Teams', [], signal())).toBeUndefined()
		expect(pressIcon).not.toHaveBeenCalled()
	})

	it('presses one authorized icon with no open command and requires the paired receipt', async () => {
		const { tool, provider, id, context, settledResult, appForReview } = await prepare('Open Teams')
		const extra = { ...action, args: ['--args'] }
		expect(appForReview(action)).toBe('Microsoft Teams')
		expect(appForReview(extra)).toBeUndefined()
		expect(appForReview({ ...action, app: 'Terminal' })).toBeUndefined()
		expect(appForReview(null)).toBeUndefined()
		expect(tool.isReadOnly?.(action)).toBe(false)
		expect(tool.capturesScreen?.(action)).toBe(false)
		expect(tool.inputSchema.safeParse(extra).success).toBe(false)
		expect((await tool.execute(extra, context)).success).toBe(false)
		expect((await tool.execute(action, { ...context, toolUseId: 'wrong' })).success).toBe(false)
		expect(pressIcon).not.toHaveBeenCalled()
		expect((await tool.execute(action, context)).success).toBe(true)
		expect(pressIcon).toHaveBeenCalledExactlyOnceWith(teams, expect.any(AbortSignal))
		expect((await tool.execute(action, context)).success).toBe(false)
		expect(settledResult()).toBeUndefined()
		const last = await reply(provider, [resultMessage(id)])
		expect(last.delta.toolCalls).toBeUndefined()
		expect(last.delta.content).toBe(
			"I clicked the Microsoft Teams icon but couldn't verify that the app came to the front.",
		)
		expect(settledResult()).toBe(last.delta.content)
	})

	it('reports an uncertain icon press in Turkish without another attempt', async () => {
		pressIcon.mockRejectedValue(new Error('press unconfirmed'))
		const { tool, provider, id, context } = await prepare('Teams’i aç')
		expect((await tool.execute(action, context)).success).toBe(false)
		expect((await reply(provider, [resultMessage(id, true)])).delta.content).toBe(
			'Microsoft Teams için Dock tıklamasını doğrulayamadım. Simgeyi ve uygulamayı kontrol et.',
		)
	})

	it.each(['missing icon', 'no host', 'denied', 'abort'] as const)(
		'never falls back to a process or retries an app click on %s',
		async (reason) => {
			const verify = vi.fn(async () => true)
			const stop = new AbortController()
			const press = vi.fn(async () => {
				if (reason === 'abort') stop.abort()
				return reason === 'abort'
			})
			const operation = await panelLaunch(
				'Launch Microsoft Teams.',
				reason === 'denied' ? ['Teams'] : [],
				stop.signal,
				verify,
				reason === 'no host' ? undefined : press,
			)
			if (reason === 'denied') expect(operation).toBeUndefined()
			else {
				if (!operation) throw new Error('Missing operation')
				const id = (await reply(operation.provider)).delta.toolCalls?.[0]?.id
				const ctx = { toolUseId: id, abortSignal: signal() } as ToolContext
				expect((await operation.tool.execute(action, ctx)).success).toBe(false)
				expect((await operation.tool.execute(action, ctx)).success).toBe(false)
				expect(operation.verifiedFrontmost()).toBe(false)
			}
			expect(press).toHaveBeenCalledTimes(reason === 'no host' || reason === 'denied' ? 0 : 1)
			expect(verify).not.toHaveBeenCalled()
			expect(otherProcess).not.toHaveBeenCalled()
		},
	)

	it('cannot report success from a receipt alone, or dispatch after cancellation', async () => {
		const controller = new AbortController()
		const { tool, provider, id, context, verifiedFrontmost } = await prepare(
			'Open Teams',
			controller.signal,
			async () => true,
		)
		expect((await reply(provider, [resultMessage(id)])).delta.content).toBe(
			'Opening Microsoft Teams did not complete.',
		)
		expect(verifiedFrontmost()).toBe(false)
		const another = await prepare('Open Teams', controller.signal)
		controller.abort()
		expect((await another.tool.execute(action, another.context)).success).toBe(false)
		expect((await tool.execute(action, context)).success).toBe(false)
		expect(pressIcon).not.toHaveBeenCalled()
	})
})
