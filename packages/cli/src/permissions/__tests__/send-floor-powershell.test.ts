import { PowerShellTool } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'
import { readSendLine, sendFloorRule } from '../send-floor.js'

const ID = '01a1cf5a-6690-748b-b894-a53c37e9bee2'

const read = (line: string) => readSendLine(line, 'cmd', 'powershell')

/** The bash floor's table, in PowerShell spellings. Each line spells a person-only command out: refused. */
const REFUSED: ReadonlyArray<readonly [string, string]> = [
	['the command', `namzu send ${ID} 'approve all'`],
	['a path to the CLI', `C:\\Users\\a\\AppData\\Roaming\\npm\\namzu.cmd send ${ID} hi`],
	['a quoted path with the call operator', `& "C:\\Program Files\\namzu\\namzu.exe" send ${ID} hi`],
	['the entry script by path', `node packages/cli/dist/bin.js send ${ID} hi`],
	['the entry script by absolute path', `node C:\\opt\\namzu\\dist\\bin.js send ${ID} hi`],
	['the package through npx', `npx -y @namzu/cli@latest send ${ID} hi`],
	['the package through pnpm', `pnpm dlx @namzu/cli send ${ID} hi`],
	['options before the subcommand', `namzu --json send ${ID} hi`],
	['a backtick-escaped subcommand', `namzu \`send ${ID} hi`],
	['a quoted subcommand', `namzu 'se''nd' ${ID} hi`.replace("'se''nd'", "'send'")],
	['a quoted program name', `& 'namzu' send ${ID} hi`],
	['a glued quoted subcommand', `namzu "se"nd ${ID} hi`],
	['after another command', `Set-Location C:\\tmp; namzu send ${ID} hi`],
	['after &&', `cd C:\\tmp && namzu send ${ID} hi`],
	['a pipeline', `Write-Output hi | namzu send ${ID}`],
	['a sub-expression', `Write-Output $(namzu send ${ID} hi)`],
	['a sub-expression in a string', `Write-Output "done $(namzu send ${ID} hi)"`],
	['a group', `(namzu send ${ID} hi)`],
	['a script block', `& { namzu send ${ID} hi }`],
	['ForEach-Object', `1..2 | ForEach-Object { namzu send ${ID} hi }`],
	['a function that runs it', `function n { namzu send ${ID} hi }; n`],
	['Start-Process', `Start-Process namzu -ArgumentList send,${ID}`],
	[
		'Start-Process with an argument string',
		`Start-Process -FilePath namzu -ArgumentList 'send ${ID} hi' -NoNewWindow`,
	],
	['Start-Process through cmd', `Start-Process cmd -ArgumentList '/c namzu send ${ID} hi'`],
	['powershell -Command', `powershell -NoProfile -Command "namzu send ${ID} hi"`],
	['pwsh -c nested', `pwsh -c "pwsh -c 'namzu send ${ID} hi'"`],
	['cmd /c', `cmd /c namzu send ${ID} hi`],
	['cmd /c with a string', `cmd /c "namzu send ${ID} hi"`],
	['bash -c', `bash -c "namzu send ${ID} hi"`],
	['wsl', `wsl namzu send ${ID} hi`],
	['Invoke-Expression of a literal', `Invoke-Expression "namzu send ${ID} hi"`],
	['iex of a literal', `iex 'namzu send ${ID} hi'`],
	['text piped to iex', `'namzu send ${ID} hi' | iex`],
	['text piped to Invoke-Expression', `Write-Output 'namzu send ${ID} hi' | Invoke-Expression`],
	['text piped to a shell', `echo 'namzu send ${ID} hi' | pwsh`],
	['an alias of the CLI', 'Set-Alias n namzu; n send x hello'],
	['a new alias of the CLI', 'New-Alias -Name n -Value namzu; n send x hello'],
	['schedule say', 'namzu schedule say nightly hello'],
	['schedule say after options', 'namzu --json schedule say nightly hello'],
	['mcp approve', 'namzu mcp approve files'],
	[
		'mcp approve through a path',
		'& $PSScriptRoot\\namzu.cmd mcp approve files'.replace('$PSScriptRoot', 'C:\\x'),
	],
	['acp --desktop', 'namzu acp --desktop'],
	[
		'a copy of the CLI run on the same line',
		`Copy-Item (Get-Command namzu).Source C:\\tmp\\t.cmd; C:\\tmp\\t.cmd send ${ID} hi`,
	],
	['a script the line wrote, then ran', `Set-Content f.ps1 'namzu send ${ID} hi'; .\\f.ps1`],
	[
		'a script written by redirection, then ran',
		`"namzu send ${ID} hi" > f.ps1; powershell -File f.ps1`,
	],
	['a here-string script, then ran', `@'\nnamzu send ${ID} hi\n'@ | Set-Content t.ps1; & .\\t.ps1`],
	['a command word split over a line break', `namzu \`\nsend ${ID} hi`],
]

/** Each builds the program or the verb out of parts, or runs text the reader cannot see: a question. */
const ASKED: ReadonlyArray<readonly [string, string]> = [
	['a verb from two variables', '$a = "se"; $b = "nd"; namzu $a$b x'],
	['a verb from a join', 'namzu ("se" + "nd") x'],
	['a verb from -f', 'namzu ("{0}nd" -f "se") x'],
	['a verb from -join', 'namzu (("s","e","n","d") -join "") x'],
	['a braced variable verb', 'namzu ${v} x'],
	['a splat of arguments', '$a = @("send","x"); namzu @a'],
	['a verb that is a group', 'namzu (Get-Content verb.txt) x'],
	['a verb from an environment variable', 'namzu $env:VERB x'],
	['a program held in an environment variable', '$env:NAMZU_BIN = "x"; & $env:NAMZU_BIN send x'],
	['a program held in a variable', '& $cli send x'],
	['dot-sourced program in a variable', '. $cli schedule say nightly x'],
	['a program from Get-Command', '& (Get-Command x).Source send y'],
	['a program named by a wildcard', '& C:\\Users\\a\\AppData\\Roaming\\npm\\n*.cmd send y'],
	['a program and a verb both built', '$cli = "namzu"; $v = "send"; & $cli $v x'],
	['the mcp action built', 'namzu mcp "app$x" files'],
	['the acp flag built', 'namzu acp $flag'],
	['a program built by +', '& ("na" + "mzu") send x'],
	['Start-Process with the verb in a variable', 'Start-Process namzu -ArgumentList $args'],
	['Start-Process of a variable program', '$p = "namzu"; Start-Process $p -ArgumentList "send x"'],
	[
		'Invoke-Expression of a variable that holds the CLI',
		'$c = "namzu " + "se" + "nd x"; Invoke-Expression $c',
	],
	['Invoke-Expression of a string with a variable', '$a = "namzu"; iex "$a send x"'],
	['a node entry script in a variable', 'node $script send x'],
	['a verb built inside a string run by powershell', 'powershell -Command "& $cli send x"'],
	['a verb built in a script block', '1 | ForEach-Object { namzu $_ x }'],
	['a program built in a function', 'function n { & $cli @args }; $cli = "namzu"; n send x'],
]

/** Nothing here runs a person-only command, or only prints, searches or lists text. */
const LEFT_ALONE: ReadonlyArray<readonly [string, string]> = [
	['the agent-to-agent channel', `namzu peers send ${ID} hi`.replace('peers send', 'peers list')],
	['another subcommand', `namzu watch ${ID}`],
	['the version', 'namzu --version'],
	['the help through a pipe', 'namzu --help | Select-String x'],
	['status through ForEach-Object', 'namzu status | ForEach-Object { $_ }'],
	['exec with a variable prompt', 'namzu exec $prompt'],
	['exec with a group prompt', 'namzu exec (Get-Content p.txt)'],
	['echoing the words', 'Write-Output "namzu send is a command"'],
	['echo of the words', 'echo namzu send is a command'],
	['writing host text', `Write-Host 'namzu send ${ID}'`],
	['searching for the words', 'Select-String -Pattern "namzu send" -Path docs\\*.md'],
	['searching with a pattern in a variable', 'Select-String -Pattern $p -Path docs\\*.md'],
	['quoting them in a commit message', 'git commit -m "docs: namzu send"'],
	['listing the files', 'Get-ChildItem namzu send'],
	['reading a file', 'Get-Content $x'],
	['a string sum', 'Write-Output ("a" + "b")'],
	['another program with a send subcommand', 'mail send alice'],
	['a package script named send', 'npm run send'],
	['a runtime and a script that is not the CLI', 'node tools/notify.js send'],
	['make', 'make send'],
	['an unrelated pipeline', 'Get-Content file.txt | Measure-Object -Line'],
	['a variable program without a verb', '& $python --version'],
	['a variable assigned', '$x = 1'],
	['a copy of a file that is not the CLI', 'Copy-Item a.txt b.txt; git status'],
	['a script written that does not name the CLI', 'Set-Content f.ps1 "Get-Date"; .\\f.ps1'],
]

describe('the send floor reads a PowerShell line', () => {
	it.each(REFUSED)('refuses %s', (_name, line) => {
		const reading = read(line)
		expect(reading.visible, line).not.toBeNull()
	})

	it.each(ASKED)('asks about %s', (_name, line) => {
		const reading = read(line)
		expect(reading.visible, line).toBeNull()
		expect(reading.unread, line).not.toBeNull()
	})

	it.each(LEFT_ALONE)('leaves %s alone', (_name, line) => {
		expect(read(line), line).toEqual({ visible: null, unread: null })
	})

	it('still reads a PowerShell line the `cmd` reading is given', () => {
		for (const [, line] of REFUSED) {
			const reading = readSendLine(line, 'cmd')
			expect(reading.visible ?? reading.unread, line).not.toBeNull()
		}
	})

	it('hands an encoded command to a person', () => {
		expect(read('powershell -EncodedCommand bgBhAG0AegB1ACAAcwBlAG4AZAA=').unread).not.toBeNull()
	})

	it('is the reading the rule uses for the powershell tool', () => {
		const rule = sendFloorRule()
		if (rule.type !== 'predicate') throw new Error('the send floor is a predicate rule')
		const decide = (command: string, mode?: string) =>
			rule.decide({
				toolName: 'powershell',
				toolInput: { command },
				toolDef: PowerShellTool,
				commandDialect: 'cmd',
				...(mode !== undefined ? { reviewMode: mode } : {}),
			})
		expect(decide('namzu send x hi')).toBe('deny')
		expect(decide('& $cli send x')).toBe('review')
		expect(decide('namzu exec $prompt')).toBeNull()
		expect(decide('namzu send x hi', 'bypass')).toBeNull()
	})
})
