import { describe, expect, it } from 'vitest'
import { parseScheduleLaunch, scheduleDaemonCommand } from './schedule-launcher.js'

const exe = 'C:\\Program Files\\Namzu\\Namzu.exe'

describe('schedule launcher switch', () => {
	it('is not a launch without the switch', () => {
		expect(parseScheduleLaunch([exe])).toEqual({ kind: 'none' })
		expect(parseScheduleLaunch([exe, '--home', 'C:\\x'])).toEqual({ kind: 'none' })
	})

	it('reads the home and the CLI entry, spaces and Turkish letters kept', () => {
		const home = 'C:\\Users\\Işıl Çelik\\.namzu'
		const cli = 'C:\\Program Files\\Namzu\\resources\\cli\\dist\\bin.js'
		expect(parseScheduleLaunch([exe, '--schedule-daemon', '--cli', cli, '--home', home])).toEqual({
			kind: 'daemon',
			home,
			cli,
		})
		expect(parseScheduleLaunch([exe, `--home=${home}`, '--schedule-daemon'])).toEqual({
			kind: 'daemon',
			home,
		})
	})

	it('refuses a launch without a home or with a dangling value', () => {
		expect(parseScheduleLaunch([exe, '--schedule-daemon']).kind).toBe('invalid')
		expect(parseScheduleLaunch([exe, '--schedule-daemon', '--home']).kind).toBe('invalid')
		expect(parseScheduleLaunch([exe, '--schedule-daemon', '--home', 'C:\\h', '--cli']).kind).toBe(
			'invalid',
		)
	})

	it('refuses a CLI entry that is not an absolute bin.js and a relative home', () => {
		const home = 'C:\\Users\\x\\.namzu'
		for (const cli of ['C:\\tmp\\evil.js', 'bin.js', '..\\bin.js', 'C:\\a\\bin.js.exe'])
			expect(
				parseScheduleLaunch([exe, '--schedule-daemon', '--cli', cli, '--home', home]).kind,
			).toBe('invalid')
		expect(parseScheduleLaunch([exe, '--schedule-daemon', '--home', 'rel']).kind).toBe('invalid')
	})

	it('runs the app itself as Node on the CLI entry, with no shell', () => {
		const command = scheduleDaemonCommand(exe, 'bin.js', 'h', { PATH: 'p' })
		expect(command.program).toBe(exe)
		expect(command.args).toEqual(['bin.js', 'schedule', 'service', 'daemon', '--home', 'h'])
		expect(command.env).toEqual({ PATH: 'p', ELECTRON_RUN_AS_NODE: '1' })
		expect(JSON.stringify(command)).not.toMatch(/powershell|EncodedCommand/i)
	})
})
