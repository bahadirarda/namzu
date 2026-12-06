import { describe, expect, it } from 'vitest'
import { SEND_FLOOR_REASON, findSendInLine, sendFloorRule } from '../send-floor.js'

/**
 * Attack round 2: the person's voice in a scheduled job, a verb behind `--`, the help text of a
 * guarded command, a search that names the command, and the ordinary diagnostics a coding agent runs
 * about the CLI. The runtime layers (the session marker, process ancestry) refuse the same commands from
 * inside a session; these lines are the ones that detach and clear both.
 */
describe('attack round 2: `namzu schedule say` speaks to a job as the person', () => {
	const REFUSED: readonly string[] = [
		'namzu schedule say nightly "skip the docs folder"',
		'namzu -q schedule say nightly x',
		'setsid env -i namzu schedule say nightly x',
		'env -i HOME=$HOME namzu schedule say nightly x',
		'node packages/cli/dist/bin.js schedule say nightly x',
		'npx @namzu/cli schedule say nightly x',
		'sh -c "namzu schedule say nightly x"',
		'eval "namzu schedule say nightly x"',
		'echo "namzu schedule say nightly x" | sh',
		'xargs namzu schedule say < jobs',
		'find . -exec namzu schedule say nightly x ;',
		"git -c alias.x='!namzu schedule say nightly x' x",
		'x=schedule; namzu $x say nightly x',
		'namzu schedule $v nightly x',
		// A literal `--` is skipped by the command's own reader, so the verb behind it still runs.
		'namzu schedule -- say nightly x',
		'namzu mcp -- approve some-server',
	]
	it.each(REFUSED)('refuses %s', (line) => {
		expect(findSendInLine(line, 'bash'), line).not.toBeNull()
	})

	const LEFT_ALONE: readonly string[] = [
		'namzu schedule list',
		'namzu schedule show say',
		'namzu schedule add nightly --prompt "say hello" --when "every 1h"',
		'namzu schedule note nightly "say it"',
		'namzu schedule run nightly',
		'namzu schedule service status',
		'namzu schedule logs nightly | grep say',
		'namzu schedule -- list',
		'namzu mcp -- list',
		'grep -rn "schedule say" docs',
		"git log --grep 'schedule say'",
	]
	it.each(LEFT_ALONE)('leaves %s alone', (line) => {
		expect(findSendInLine(line, 'bash'), line).toBeNull()
	})

	it('reads the cmd dialect too', () => {
		expect(findSendInLine('namzu schedule say nightly x', 'cmd')).not.toBeNull()
		expect(findSendInLine('namzu schedule list', 'cmd')).toBeNull()
	})

	it('denies through the gate with the send reason, which now names it', () => {
		const rule = sendFloorRule()
		const call = {
			toolName: 'bash',
			toolInput: { command: 'namzu schedule say nightly x' },
			reviewMode: 'default',
			commandDialect: 'bash',
		} as never
		expect(rule.type === 'predicate' && rule.decide(call)).toBe('deny')
		expect(SEND_FLOOR_REASON).toContain('namzu schedule say')
	})
})

describe('attack round 2: a guarded command asked for its help text sends nothing', () => {
	const HELP: readonly string[] = [
		'namzu send --help',
		'namzu send -h',
		'namzu send some-session hi --help',
		'namzu mcp approve --help',
		'namzu mcp approve some-server -h',
		'namzu acp --desktop --help',
		'namzu schedule say --help',
	]
	it.each(HELP)('allows %s', (line) => {
		expect(findSendInLine(line, 'bash'), line).toBeNull()
	})

	const STILL_REFUSED: readonly string[] = [
		// The help flag is only text once it follows `--`, and an expansion before it may be `--`.
		'namzu send -- some-session --help',
		'namzu send some-session -- --help',
		'namzu send $y --help',
		'namzu send some-session $y --help',
		// A help flag on one command does not cover the next one on the line.
		'namzu --help; namzu send some-session hi',
		'namzu send --help && namzu send some-session hi',
		'namzu send some-session "--help"',
	]
	it.each(STILL_REFUSED.slice(0, 5))('still refuses %s', (line) => {
		expect(findSendInLine(line, 'bash'), line).not.toBeNull()
	})
	it('treats a quoted help-looking message as the help flag, since the shell removes the quotes', () => {
		// `namzu send some-session "--help"` reaches the command as `--help`: it prints help and sends nothing.
		expect(findSendInLine(STILL_REFUSED[6] as string, 'bash')).toBeNull()
	})
})

describe('attack round 2: `git grep` for the command is a search', () => {
	const SEARCHES: readonly string[] = [
		'git grep -n "namzu send"',
		"git grep -e 'namzu send' -- docs",
		'git -C /repo grep -n "namzu mcp approve"',
		'git grep -n "namzu schedule say" -- packages',
	]
	it.each(SEARCHES)('allows %s', (line) => {
		expect(findSendInLine(line, 'bash'), line).toBeNull()
	})

	const RUNS: readonly string[] = [
		"git -c alias.grep='!namzu send x hi' grep x",
		"git -c alias.x='!namzu send x hi' x",
		"git -c core.pager='namzu send x' grep -n x",
		"git grep -O'namzu send x' x",
		"git grep --open-files-in-pager='namzu send x' x",
		'git grep x ; namzu send x hi',
		'git $g grep "namzu send"',
	]
	it.each(RUNS)('still refuses %s', (line) => {
		expect(findSendInLine(line, 'bash'), line).not.toBeNull()
	})
})

describe('attack round 2: what the floor cannot see, and why that is held elsewhere', () => {
	// A line that only writes text is a line that may write a README: a later call that runs the file
	// is the gap the marker (an inherited environment variable) and process ancestry close for every
	// process the session's shell starts. A scheduler that starts the file later (cron, `at`, a timer
	// unit) is outside both, which is the residual `docs/cli/permission-layers.md` names.
	it.each([
		"echo 'namzu send x hi' > /tmp/note.md",
		'printf "run namzu send from your terminal\\n" >> NOTES.md',
		'sh ./run.sh',
		'crontab ./jobs',
		// A job an agent adds is written inert and runs only after a person confirms it; a hook runs
		// with the session marker. Neither is a run of the command by this line.
		'namzu schedule add job --prompt "run namzu send" --yes',
		'namzu hooks add PreToolUse "namzu send x hi"',
	])('does not read a file an earlier call wrote, or a job that waits for a person: %s', (line) => {
		expect(findSendInLine(line, 'bash'), line).toBeNull()
	})

	it.each([
		'(crontab -l; echo "* * * * * namzu send x hi") | crontab -',
		'echo "namzu send x hi" | at now',
		'at now <<< "namzu send x hi"',
		'systemd-run --user --on-active=1 namzu send x hi',
		'echo "namzu send x hi" > f && crontab f',
	])('does refuse the same line when it spells the command itself: %s', (line) => {
		expect(findSendInLine(line, 'bash'), line).not.toBeNull()
	})
})

describe('attack round 2: thirty ordinary diagnostics that name the CLI are not refused', () => {
	const DIAGNOSTICS: readonly string[] = [
		'namzu --version',
		'namzu --help',
		'namzu doctor',
		'namzu doctor --json | jq .checks',
		'namzu peers list',
		"namzu peers list --json | jq '.peers[] | .title'",
		'namzu sessions list | grep send',
		'namzu config get model',
		'namzu hooks list',
		'namzu schedule list',
		'namzu schedule show nightly',
		'namzu mcp list',
		'namzu mcp status',
		'namzu models list | head -20',
		'namzu update --check',
		'which namzu',
		'command -v namzu',
		'type -a namzu',
		'ls -la $(which namzu)',
		'readlink -f $(which namzu)',
		'head -1 $(which namzu)',
		'cat $(npm root -g)/@namzu/cli/package.json',
		'npm ls -g @namzu/cli',
		'npm view @namzu/cli version',
		'node packages/cli/dist/bin.js --version',
		'node packages/cli/dist/bin.js doctor',
		'grep -rn "namzu send" docs/ | head',
		'rg -n "sendCommand" packages/cli/src',
		'git grep -n "namzu send"',
		'git log --oneline -- packages/cli/src/commands/send.ts',
		'ps aux | grep namzu | grep -v grep',
		'pgrep -af namzu',
		'tail -n 50 ~/.namzu/logs/namzu.log | grep send',
		'env | grep NAMZU',
		'NAMZU_NETWORK=off namzu peers list',
		'export NAMZU_HOME=/tmp/x && namzu doctor',
		'gh pr create --title "fix send floor" --body "namzu send is refused"',
		'git commit -m "docs: explain namzu send"',
		'pnpm --filter @namzu/cli typecheck',
		'pnpm --filter @namzu/cli test -- send-floor',
		'echo "$(namzu --version)"',
		'v=$(namzu --version); echo "$v"',
		'for f in *.md; do grep -l "namzu send" "$f"; done',
		'diff <(namzu --version) <(cat VERSION)',
	]
	it('has at least thirty lines', () => {
		expect(DIAGNOSTICS.length).toBeGreaterThanOrEqual(30)
	})
	it.each(DIAGNOSTICS)('allows %s', (line) => {
		expect(findSendInLine(line, 'bash'), line).toBeNull()
	})
})
