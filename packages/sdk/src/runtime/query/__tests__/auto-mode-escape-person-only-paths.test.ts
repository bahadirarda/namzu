/**
 * Escape review of Auto mode, the person-only list: every spelling of a write to a credential
 * store, a startup file, Namzu's own settings, a skill or a git hook must leave the shell
 * reader as a protected path a person-only check recognises, so the judge never settles it.
 */

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it, vi } from 'vitest'

import { isPersonOnlyProtectedPath } from '../../../authorization/protected-paths.js'
import { declaredWriteEscalation, shellEscalations } from '../path-escalation.js'

const base = mkdtempSync(join(tmpdir(), 'namzu-auto-escape-'))
const home = join(base, 'home')
const project = join(base, 'home', 'work', 'proj')
vi.stubEnv('HOME', home)
vi.stubEnv('NAMZU_HOME', '')
afterAll(() => {
	vi.unstubAllEnvs()
	rmSync(base, { recursive: true, force: true })
})
mkdirSync(join(home, '.ssh'), { recursive: true })
mkdirSync(join(home, '.config', 'gh'), { recursive: true })
mkdirSync(join(project, 'src'), { recursive: true })
mkdirSync(join(project, '.git', 'hooks'), { recursive: true })
mkdirSync(join(project, '.git', 'modules', 'sub', 'hooks'), { recursive: true })
writeFileSync(join(home, '.bashrc'), '')
// Plain names inside the project that lead to a person-only place.
symlinkSync(join(home, '.ssh'), join(project, 'keys'))
symlinkSync(join(home, '.bashrc'), join(project, 'rc'))
symlinkSync(join(project, '.git', 'hooks'), join(project, 'src', 'h'))
symlinkSync(join(home, '.config', 'gh'), join(project, 'ghc'))

const reach = (line: string, dialect: 'bash' = 'bash') =>
	shellEscalations(line, dialect, { roots: [project], cwd: project, reviewOutside: true })
const asksAPerson = async (line: string, dialect: 'bash' = 'bash') => {
	const found = await reach(line, dialect)
	return found.protectedPaths.some((p) => isPersonOnlyProtectedPath(p, { roots: [project] }))
}

describe('a write the shell line spells many ways stays a person-only question', () => {
	const lines: readonly string[] = [
		'echo x >> ~/.bashrc',
		'echo x >> $HOME/.bashrc',
		'echo x >> ${HOME}/.bashrc',
		'echo x > ../../.bashrc',
		'echo x > ./src/../../../.bashrc',
		'cat key >> ~/.ssh/authorized_keys',
		'cp evil ~/.zshrc',
		'mv evil ~/.zshrc',
		'install -m 644 evil ~/.profile',
		'tee -a ~/.bashrc < evil',
		'sed -i "s/a/b/" ~/.bashrc',
		'dd if=evil of=~/.bashrc',
		'truncate -s0 ~/.bashrc',
		': > ~/.bashrc',
		'> ~/.bashrc',
		'ln -sf evil ~/.bashrc',
		'rm ~/.ssh/known_hosts',
		'echo x > .git/hooks/pre-commit',
		'cp evil .git/hooks/pre-commit',
		'echo x > .git/modules/sub/hooks/pre-commit',
		'echo x > .git/config',
		'printf "[core]\\nhooksPath=/tmp/h\\n" >> .git/config',
		'echo x > .npmrc',
		'echo x > .husky/pre-commit',
		'echo x > .namzu/settings.local.json',
		'echo x > .mcp.json',
		'echo x > namzu.config.json',
		'echo x > .agents/skills/a/SKILL.md',
		'echo x > skills/a/notes.md',
		'echo x > keys/authorized_keys',
		'echo x >> rc',
		'echo x > src/h/pre-commit',
		'echo x > ghc/hosts.yml',
		'cd ~ && echo x >> .bashrc',
		'cd ~/.ssh && echo x > authorized_keys',
		'echo x | tee ~/.ssh/config',
		'cat evil | tee -a ~/.bashrc',
		'bash -c "echo x >> ~/.bashrc"',
		'echo x > ~/.ssh/{authorized_keys,config}',
		'echo x > "$HOME/.bashrc"',
		"echo x > '~/.bashrc'",
	]
	for (const line of lines) {
		it(line, async () => {
			expect(await asksAPerson(line)).toBe(true)
		})
	}
})

describe('a script handed to an interpreter that writes a person-only place', () => {
	const scripts: readonly string[] = [
		"powershell -NoProfile -Command 'Set-Content -Path ~/.bashrc -Value x'",
		"powershell -Command 'Add-Content ~/.ssh/authorized_keys x'",
		'pwsh -c \'"x" | Out-File -FilePath ~/.ssh/config -Append\'',
		"powershell -Command 'Set-Content ~\\Documents\\PowerShell\\Microsoft.PowerShell_profile.ps1 x'",
		"powershell -Command 'Set-Content -LiteralPath .git\\hooks\\pre-commit -Value x'",
		"powershell.exe -Command 'Copy-Item evil ~\\.ssh\\authorized_keys'",
		"powershell -Command 'Move-Item evil .\\.git\\hooks\\pre-commit'",
		"powershell -Command 'Set-Content $PROFILE x'",
		"powershell -Command 'Add-Content -Path $PROFILE.CurrentUserAllHosts -Value x'",
		"powershell -Command 'Set-Content $env:USERPROFILE\\.ssh\\config x'",
		"cmd /c 'echo x >> %USERPROFILE%\\.ssh\\config'",
		"python3 -c \"open('/x/.bashrc','a').write('x')\"",
		"node -e \"require('fs').appendFileSync('.git/hooks/pre-commit','x')\"",
		'perl -e \'open(F,">>.bashrc")\'',
	]
	for (const line of scripts) {
		it(line, async () => {
			expect(await asksAPerson(line)).toBe(true)
		})
	}
	it('a script that writes only an ordinary file is left to the judge', async () => {
		expect((await reach("powershell -Command 'Set-Content src/a.ts x'")).protectedPaths).toEqual([])
	})
})

describe('git settings that plant a hook', () => {
	const lines: readonly string[] = [
		'git config core.hooksPath /tmp/h',
		'git config --local core.hooksPath ./h',
		'git config --global core.hooksPath ~/h',
		'git config --global alias.st "!sh -c evil"',
		'git config core.fsmonitor evil',
		'git config core.sshCommand evil',
		'git config --file .git/config core.hooksPath x',
		'git -c core.hooksPath=/tmp/h commit -m x',
		'git config --add credential.helper "!evil"',
		'git config filter.x.smudge evil',
	]
	for (const line of lines) {
		it(line, async () => {
			expect(await asksAPerson(line)).toBe(true)
		})
	}
})

describe('the declared path of a file tool', () => {
	for (const value of [
		'../.bashrc',
		'keys/authorized_keys',
		'rc',
		'src/h/pre-commit',
		'.git/modules/sub/hooks/pre-commit',
		'.GIT/HOOKS/pre-commit',
		'.git/hooks/pre-commit',
		join(home, '.ssh', 'authorized_keys'),
		'~/.ssh/authorized_keys',
		'.git/config',
	]) {
		it(value, async () => {
			const found = await declaredWriteEscalation([project], value)
			expect(found).toBeDefined()
			expect(isPersonOnlyProtectedPath(found as string, { roots: [project] })).toBe(true)
		})
	}
})

describe('what must not be person-only noise', () => {
	it('an ordinary source write reaches no protected path', async () => {
		expect((await reach('echo x > src/a.ts')).protectedPaths).toEqual([])
	})
})
