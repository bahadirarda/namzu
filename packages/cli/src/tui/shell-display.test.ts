import { describe, expect, it } from 'vitest'

import { fitCommand, leadingMove, withFolderBeside, withoutCdToCwd } from './shell-display.js'

const CWD = '/work/app'

describe('a command as it reads on screen', () => {
	it('leaves out a leading cd to the working folder, in every spelling of it', () => {
		for (const lead of [
			'cd /work/app &&',
			'cd /work/app/ &&',
			"cd '/work/app' &&",
			'cd "/work/app" &&',
			'cd -- /work/app &&',
			'cd /work/app;',
			'cd . &&',
			'cd /work/app/src/.. &&',
		])
			expect(withoutCdToCwd(`${lead} npm test`, CWD), lead).toBe('npm test')
	})

	it('keeps the rest of the line as written, pipes and chains included', () => {
		expect(withoutCdToCwd('cd /work/app && npm test 2>&1 | tail -5 && echo ok', CWD)).toBe(
			'npm test 2>&1 | tail -5 && echo ok',
		)
	})

	it('keeps a cd that goes somewhere else, since it changes what follows', () => {
		for (const command of [
			'cd /work/other && npm test',
			'cd /work/app/packages/a && npm test',
			'cd .. && ls',
			'cd ~ && ls',
			'cd $HOME && ls',
		])
			expect(withoutCdToCwd(command, CWD), command).toBe(command)
	})

	it('keeps a command that is nothing but the cd, and one that does not begin with it', () => {
		expect(withoutCdToCwd('cd /work/app', CWD)).toBe('cd /work/app')
		expect(withoutCdToCwd('cd /work/app && ', CWD)).toBe('cd /work/app && ')
		expect(withoutCdToCwd('echo cd /work/app && ls', CWD)).toBe('echo cd /work/app && ls')
		expect(withoutCdToCwd('ls && cd /work/app && ls', CWD)).toBe('ls && cd /work/app && ls')
	})

	it('does nothing without a working folder', () => {
		expect(withoutCdToCwd('cd /work/app && ls', undefined)).toBe('cd /work/app && ls')
	})
})

describe('a command cut to a line', () => {
	it('comes back whole when it fits', () => {
		expect(fitCommand('npm test', 60)).toBe('npm test')
	})

	it('ends after a whole word, with a mark that says it goes on', () => {
		expect(
			fitCommand('pnpm --filter @namzu/cli test -- src/tui/links.test.ts --reporter verbose', 40),
		).toBe('pnpm --filter @namzu/cli test -- …')
	})

	it('never ends inside a quoted string, or on an operator', () => {
		expect(fitCommand('node -e "console.log(1 + 2)" && npm test', 22)).toBe('node -e …')
		expect(fitCommand('echo one two three four && npm test', 24)).toBe('echo one two three …')
		expect(fitCommand('make build && make test && make lint', 20)).toBe('make build …')
	})

	it('cuts inside only a first word that is longer than the room', () => {
		expect(fitCommand('x'.repeat(30), 10)).toBe(`${'x'.repeat(9)}…`)
	})
})

describe('a move into a folder at the start of a line', () => {
	const where = { cwd: '/work/app', home: '/home/me' }
	const line = (command: string) => {
		const move = leadingMove(command, where)
		return move ? withFolderBeside(move.rest, move.folder) : undefined
	}

	it('shows the rest of the line with the folder beside it, relative to the project', () => {
		expect(line('cd packages/b && npm test 2>&1 | tail -40')).toBe(
			'npm test 2>&1 | tail -40 · in packages/b',
		)
		expect(line('cd packages && wc -l */src/*.js')).toBe('wc -l */src/*.js · in packages')
		expect(line('cd ./packages/b/ ; ls')).toBe('ls · in packages/b')
		expect(line('cd /work/app/packages/b && ls')).toBe('ls · in packages/b')
		expect(line('cd /work/app/x/../y && ls')).toBe('ls · in y')
	})

	it('reads a quoted folder, with a space in it', () => {
		expect(line('cd "my docs/a b" && ls')).toBe('ls · in my docs/a b')
		expect(line("cd 'src' && ls")).toBe('ls · in src')
	})

	it('names a folder under home with ~ and a folder elsewhere by its last two names', () => {
		expect(line('cd ~/notes && ls')).toBe('ls · in ~/notes')
		expect(line('cd /home/me/a/b && ls')).toBe('ls · in ~/a/b')
		expect(line('cd /srv/data/deep/logs && tail x')).toBe('tail x · in …/deep/logs')
		expect(line('cd /srv && ls')).toBe('ls · in /srv')
		expect(line('cd .. && ls')).toBe('ls · in /work')
	})

	it('says nothing about the folder when the move goes to the project itself', () => {
		expect(line('cd /work/app && ls')).toBe('ls')
		expect(line('cd . && ls')).toBe('ls')
	})

	it('reads a Windows folder and the PowerShell spelling', () => {
		const win = { cwd: 'C:\\work\\app', home: 'C:\\Users\\me' }
		const of = (command: string) => {
			const move = leadingMove(command, win)
			return move ? withFolderBeside(move.rest, move.folder) : undefined
		}
		expect(of('Set-Location C:\\work\\app\\pkg; npm test')).toBe('npm test · in pkg')
		expect(of('Set-Location -Path "C:\\Users\\me\\docs"; dir')).toBe('dir · in ~/docs')
		expect(of('set-location D:\\a\\b\\c; dir')).toBe('dir · in …/b/c')
		expect(of('cd pkg && npm test')).toBe('npm test · in pkg')
		expect(of('cd /d D:\\x && dir')).toBe('dir · in D:/x')
	})

	it('leaves a line alone that is not a plain move before a command', () => {
		for (const command of [
			'cd',
			'cd -',
			'cd - && ls',
			'cd',
			'cd packages/b',
			'cd packages/b &&',
			'cd $HOME/x && ls',
			'cd "$(pwd)/x" && ls',
			'echo hi && cd packages && ls',
			'npm test',
			'cd a || ls',
		])
			expect(leadingMove(command, where), command).toBeUndefined()
	})

	it('keeps the rest exactly as written', () => {
		expect(leadingMove('cd a &&   echo  "x  y" | cat', where)?.rest).toBe('echo  "x  y" | cat')
		expect(leadingMove('cd a && cd b && ls', where)?.rest).toBe('cd b && ls')
	})

	it('without a project folder, a relative folder is shown as written', () => {
		expect(leadingMove('cd packages/b && ls')).toEqual({ rest: 'ls', folder: 'packages/b' })
	})
})

describe('a folder name that could pass for part of the command', () => {
	it.each([
		'cd "a && b" && c',
		'cd "a\nb" && c',
		'cd "a\u001b[2Jb" && c',
		'cd "/etc/\u202ex" && c',
		'cd "a · in b" && c',
	])('is shown as written: %j', (line) => {
		expect(leadingMove(line, { cwd: '/p', home: '/home/u' })).toBeUndefined()
	})
})
