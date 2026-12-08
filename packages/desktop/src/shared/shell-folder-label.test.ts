import { describe, expect, it } from 'vitest'
import { leadingMove, withFolderBeside } from './shell-folder-label.js'

const where = { cwd: '/work/app', home: '/home/me' }
const line = (command: string, at: { cwd?: string; home?: string } = where) => {
	const move = leadingMove(command, at)
	return move ? withFolderBeside(move.rest, move.folder) : undefined
}

describe('a move into a folder at the start of a line', () => {
	it('shows the rest of the line with the folder beside it', () => {
		expect(line('cd packages/b && npm test 2>&1 | tail -40')).toBe(
			'npm test 2>&1 | tail -40 · in packages/b',
		)
		expect(line('cd packages && wc -l */src/*.js')).toBe('wc -l */src/*.js · in packages')
		expect(line('cd ./packages/b/ ; ls')).toBe('ls · in packages/b')
		expect(line('cd /work/app/packages/b && ls')).toBe('ls · in packages/b')
	})

	it('reads a quoted folder', () => {
		expect(line('cd "my docs/a b" && ls')).toBe('ls · in my docs/a b')
		expect(line("cd 'src' && ls")).toBe('ls · in src')
	})

	it('names a folder under home with ~ and a folder elsewhere by its last two names', () => {
		expect(line('cd ~/notes && ls')).toBe('ls · in ~/notes')
		expect(line('cd /home/me/a/b && ls')).toBe('ls · in ~/a/b')
		expect(line('cd /srv/data/deep/logs && tail x')).toBe('tail x · in …/deep/logs')
		expect(line('cd /srv && ls')).toBe('ls · in /srv')
	})

	it('with no project folder known, shows a relative folder as written and a far one shortened', () => {
		expect(line('cd packages/b && ls', {})).toBe('ls · in packages/b')
		expect(line('cd /srv/data/deep/logs && ls', {})).toBe('ls · in …/deep/logs')
		expect(line('cd ~/notes && ls', {})).toBe('ls · in ~/notes')
	})

	it('says nothing about the folder when the move goes to the project itself', () => {
		expect(line('cd /work/app && ls')).toBe('ls')
	})

	it('reads a Windows folder and the PowerShell spelling', () => {
		const win = { cwd: 'C:\\work\\app', home: 'C:\\Users\\me' }
		expect(line('Set-Location C:\\work\\app\\pkg; npm test', win)).toBe('npm test · in pkg')
		expect(line('Set-Location -Path "C:\\Users\\me\\docs"; dir', win)).toBe('dir · in ~/docs')
		expect(line('set-location D:\\a\\b\\c; dir', win)).toBe('dir · in …/b/c')
		expect(line('cd /d D:\\x && dir', win)).toBe('dir · in D:/x')
	})

	it('leaves a line alone that is not a plain move before a command', () => {
		for (const command of [
			'cd',
			'cd -',
			'cd - && ls',
			'cd packages/b',
			'cd packages/b &&',
			'cd $HOME/x && ls',
			'echo hi && cd packages && ls',
			'npm test',
		])
			expect(leadingMove(command, where), command).toBeUndefined()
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
