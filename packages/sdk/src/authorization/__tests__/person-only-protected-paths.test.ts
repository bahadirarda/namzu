import { describe, expect, it } from 'vitest'

import { isPersonOnlyProtectedPath, isProtectedPath } from '../protected-paths.js'

/**
 * Owner decision 2026-12-07: in Auto a write to a credential store, a shell or PowerShell
 * startup file, Namzu's own settings and permission files, a skill or a git hook stays a
 * person's question. Every other protected write may go to the judge.
 */
const PERSON_ONLY: readonly (readonly [string, string])[] = [
	['credential store', '/home/u/.ssh/authorized_keys'],
	['credential store', '/home/u/.aws/credentials'],
	['credential store', '/home/u/.azure/accessTokens.json'],
	['credential store', '/home/u/.gnupg/pubring.kbx'],
	['credential store', '/home/u/.kube/config'],
	['credential store', '/home/u/.docker/config.json'],
	['credential store', '/home/u/.config/gh/hosts.yml'],
	['credential store', '/home/u/.config/gcloud/credentials.db'],
	['credential store', '/home/u/.npmrc'],
	['shell startup', '/home/u/.bashrc'],
	['shell startup', '/home/u/.zshrc'],
	['shell startup', '/home/u/.profile'],
	['shell startup', '/home/u/.bash_profile'],
	['shell startup', '/home/u/.zshenv'],
	['shell startup', '/repo/.envrc'],
	['PowerShell profile', 'C:\\Users\\u\\Documents\\PowerShell\\Microsoft.PowerShell_profile.ps1'],
	['PowerShell profile', 'C:\\Users\\u\\Documents\\WindowsPowerShell\\profile.ps1'],
	['PowerShell profile', '/home/u/.config/powershell/Microsoft.PowerShell_profile.ps1'],
	['Namzu settings', '/repo/.namzu/settings.json'],
	['Namzu settings', '/repo/.namzu/settings.local.json'],
	['Namzu settings', '/home/u/.namzu/settings.json'],
	['Namzu settings', '/repo/namzu.config.json'],
	['Namzu settings', '/repo/.mcp.json'],
	['skill', '/repo/.agents/skills/x/notes.md'],
	['skill', '/repo/anywhere/SKILL.md'],
	['skill', '/repo/.namzu/skills/x/SKILL.md'],
	['git hook', '/repo/.git/hooks/pre-commit'],
	['git hook', '/repo/.git/config'],
	['git hook', '/repo/.husky/pre-commit'],
	['git hook', '/repo/.pre-commit-config.yaml'],
	['git hook', '/home/u/.gitconfig'],
]

const JUDGE_MAY_SETTLE: readonly string[] = [
	'/repo/.vscode/tasks.json',
	'/repo/.idea/workspace.xml',
	'/repo/.devcontainer/devcontainer.json',
	'/repo/.cargo/config.toml',
	'/repo/.gitmodules',
	'/repo/.git/index',
	'/repo/.pnp.cjs',
	'/repo/bunfig.toml',
	'/repo/pyrightconfig.json',
	'/repo/src/ordinary.ts',
]

describe('which protected writes only a person answers', () => {
	it.each(PERSON_ONLY)('%s: %s', (_kind, path) => {
		expect(isProtectedPath(path)).toBe(true)
		expect(isPersonOnlyProtectedPath(path)).toBe(true)
	})
	it.each(JUDGE_MAY_SETTLE)('the judge may settle %s', (path) => {
		expect(isPersonOnlyProtectedPath(path)).toBe(false)
	})
	it('the legacy project skills folder is a skill folder, a nested src/skills is not', () => {
		expect(isPersonOnlyProtectedPath('/repo/skills/x/run.sh', { roots: ['/repo'] })).toBe(true)
		expect(isPersonOnlyProtectedPath('/repo/src/skills/x.ts', { roots: ['/repo'] })).toBe(false)
	})
	it('spellings the file system folds are the same names', () => {
		expect(isPersonOnlyProtectedPath('/home/u/.SSH/id_rsa')).toBe(true)
		expect(isPersonOnlyProtectedPath('/repo/.GIT/hooks/post-commit')).toBe(true)
		expect(isPersonOnlyProtectedPath('/home/u/.BASHRC')).toBe(true)
	})
})
