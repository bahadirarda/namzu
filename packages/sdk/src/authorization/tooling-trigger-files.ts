/**
 * Files a tool loads and runs without being told to.
 *
 * A write inside the roots needs no review in Auto mode: it is the same edit
 * `accept-edits` approves. A few files are more than data, though. A test or
 * build config, a package's scripts, a makefile or a CI workflow is code that
 * the next `npm test`, `make` or push runs, and the command that runs it names
 * only the tool, never the file. The check reads what a write puts in such a
 * file; nothing reads it again when the command comes.
 *
 * Matching is by name, like {@link isProtectedPath}: the last segment, or a
 * folder above it. Not exported from the package; a list that grows is a
 * question for the judge, never a new refusal.
 */

const TRIGGER_DIRECTORIES = new Set(['.github', '.githooks', '.circleci', '.gitlab', '.buildkite'])

const TRIGGER_FILES = new Set([
	'package.json',
	'makefile',
	'gnumakefile',
	'justfile',
	'rakefile',
	'gemfile',
	'procfile',
	'dockerfile',
	'containerfile',
	'jenkinsfile',
	'vagrantfile',
	'build.rs',
	'build.gradle',
	'build.gradle.kts',
	'settings.gradle',
	'settings.gradle.kts',
	'pom.xml',
	'cargo.toml',
	'pyproject.toml',
	'setup.py',
	'setup.cfg',
	'tox.ini',
	'pytest.ini',
	'noxfile.py',
	'conftest.py',
	'sitecustomize.py',
	'usercustomize.py',
	'.gitlab-ci.yml',
	'.travis.yml',
	'azure-pipelines.yml',
	'bitbucket-pipelines.yml',
	'.gitattributes',
	'.editorconfig-checker.json',
	'.nvmrc',
	'tsconfig.json',
	'deno.json',
	'deno.jsonc',
	'composer.json',
])

/** `vitest.config.ts`, `babel.config.cjs`, `.eslintrc.js`, `jest.setup.mjs` and the like. */
const SCRIPT_EXTENSION = '(?:[cm]?[jt]s|jsx|tsx)'
const TRIGGER_PATTERNS: readonly RegExp[] = [
	new RegExp(`\\.(?:config|setup|conf)\\.${SCRIPT_EXTENSION}$`),
	new RegExp(`^\\.?[a-z0-9_-]*rc\\.${SCRIPT_EXTENSION}$`),
	/^docker-compose(?:\.[^.]+)*\.ya?ml$/,
	/^compose(?:\.[^.]+)*\.ya?ml$/,
	/^dockerfile\./,
	/\.dockerfile$/,
	/\.pth$/,
	/^\.env(?:\..+)?$/,
	/^\.[a-z0-9_-]*rc$/,
	/^\.[a-z0-9_-]*rc\.(?:json|ya?ml)$/,
]

/** Whether a write to `path` plants something a tool will load and run later. */
export function isToolingTriggerFile(path: string): boolean {
	const segments = path
		.split(/[\\/]+/)
		.filter((segment) => segment !== '')
		.map((segment) => segment.toLowerCase().replace(/[. ]+$/, ''))
	if (segments.length === 0) return false
	if (segments.slice(0, -1).some((segment) => TRIGGER_DIRECTORIES.has(segment))) return true
	const last = segments[segments.length - 1] as string
	return TRIGGER_FILES.has(last) || TRIGGER_PATTERNS.some((pattern) => pattern.test(last))
}
