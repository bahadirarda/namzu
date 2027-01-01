// The Mac counterpart of install-smoke.ps1, for a throwaway Mac (a hosted runner): install the app
// from its disk image, start it and wait for window_shown, cli_started and engine_ready in its own
// log, quit it, and, with --update-feed, let it take the newer version from a feed on this machine
// and start that one: once quitting as its menu does and once by SIGTERM.
//
//   node scripts/install-smoke-mac.mjs --dmg <Namzu-x-arch.dmg> --out <dir> [--update-feed <dir>]
//
// <dir> of --update-feed holds latest-mac.yml and the zip it names. It writes into /Applications and
// the account's Application Support, so it runs only where CI is set, and only where no Namzu is.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
	createReadStream,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { IMPORT_CHECK } from '../../../scripts/runtime/build-python-runtime.mjs'

export const STARTED = ['window_shown', 'cli_started', 'engine_ready']
/** The events install-smoke.ps1 fails on. */
export const FAILURES = [
	'startup_failed',
	'unhandled_error',
	'ipc_failed',
	'cli_closed',
	'cli_transport_failed',
	'renderer_load_failed',
	'renderer_process_gone',
	'renderer_failed',
	'project_restore_failed',
]
const QUIT_FAILURES = ['unhandled_error', 'shutdown_failed']
/** What a quit that saved its state and stopped its engines leaves in the log. */
const QUIT = ['quit_requested', 'shutdown_timing', 'process_exit']

/** The events of the app's log text, by their short names, with their detail. */
export function readEvents(text) {
	const events = []
	for (const line of text.split('\n')) {
		if (!line.trim()) continue
		try {
			const record = JSON.parse(line)
			const name = /^namzu\.desktop\.(.+)$/.exec(record.eventName ?? '')?.[1]
			if (name) events.push({ name, attributes: record.attributes ?? {} })
		} catch {
			// A line that is still being written.
		}
	}
	return events
}

export function missing(events, wanted) {
	return wanted.filter((name) => !events.some((event) => event.name === name))
}

const connectionOf = (event) => event.attributes['namzu.desktop.connection']

/** The failures among them. An engine the app itself put to sleep, as it does with a restored project nobody opened, ends well. */
export function failures(events, names = FAILURES) {
	const asleep = new Set()
	return events
		.filter((event) => {
			if (event.name === 'engine_stopped') asleep.add(connectionOf(event))
			if (!names.includes(event.name)) return false
			const endedWell = event.attributes['namzu.desktop.exitCode'] === 0 && asleep.has(connectionOf(event))
			return event.name !== 'cli_closed' || !endedWell
		})
		.map((event) => event.name)
}

/** What was wrong with a quit; undefined when it was a clean one. `exit` is how the process ended. */
export function quitProblem(events, exit) {
	const failed = failures(events, QUIT_FAILURES)
	if (failed.length) return `quitting logged ${failed.join(', ')}`
	if (exit.signal || exit.code !== 0) return `it was ended by ${exit.signal ?? `code ${exit.code}`}, not by its quit`
	const absent = missing(events, QUIT)
	return absent.length ? `it ended without ${absent.join(', ')}` : undefined
}

export function parseArguments(args) {
	const options = {}
	const flags = { '--dmg': 'dmg', '--out': 'out', '--update-feed': 'feed' }
	for (let index = 0; index < args.length; index += 2) {
		const key = flags[args[index]]
		const value = args[index + 1]
		if (!key || value === undefined) throw new Error('Usage: install-smoke-mac.mjs --dmg <file> --out <dir> [--update-feed <dir>]')
		options[key] = resolve(value)
	}
	if (!options.dmg || !options.out) throw new Error('--dmg and --out are required.')
	return options
}

/** Why this machine may not be used; undefined when it may. */
export function refusal(env, platform, present) {
	if (platform !== 'darwin') return 'This smoke runs on a Mac.'
	if (env.CI !== 'true') return 'This smoke installs into /Applications; it runs only on a throwaway Mac with CI=true.'
	const found = present.find((path) => existsSync(path))
	return found ? `${found} is already there; this account is not throwaway.` : undefined
}

const APP = '/Applications/Namzu.app'
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

async function until(what, seconds, check) {
	const deadline = Date.now() + seconds * 1000
	for (;;) {
		const value = await check()
		if (value) return value
		if (Date.now() > deadline) throw new Error(`Waited ${seconds} s for ${what}.`)
		await sleep(500)
	}
}

const versionOf = (app) =>
	execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', join(app, 'Contents/Info.plist')], {
		encoding: 'utf8',
	}).trim()

function install(dmg) {
	const mount = mkdtempSync(join(tmpdir(), 'namzu-smoke-dmg-'))
	execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, dmg], { stdio: 'inherit' })
	try {
		execFileSync('ditto', [join(mount, 'Namzu.app'), APP], { stdio: 'inherit' })
	} finally {
		execFileSync('hdiutil', ['detach', mount], { stdio: 'inherit' })
	}
}

/** What the installed package carries and can run, before it is started. */
function checkInstalled() {
	const resources = join(APP, 'Contents/Resources')
	execFileSync('codesign', ['--verify', '--deep', '--strict', APP], { stdio: 'inherit' })
	const arch = execFileSync('lipo', ['-archs', join(APP, 'Contents/MacOS/Namzu')], { encoding: 'utf8' }).trim()
	const helper = join(APP, 'Contents/Helpers/Namzu Computer Use.app')
	const built = execFileSync('lipo', ['-archs', join(helper, 'Contents/MacOS/NamzuComputerUse')], { encoding: 'utf8' }).trim()
	if (built !== arch) throw new Error(`The app is ${arch} and its screen control helper ${built}.`)
	const node = execFileSync(join(resources, 'toolchain/bin/node'), ['--version'], { encoding: 'utf8' }).trim()
	const python = execFileSync(join(resources, 'runtime/python/python/bin/python3'), ['-I', '-B', '-c', IMPORT_CHECK], {
		encoding: 'utf8',
		timeout: 120_000,
	}).trim()
	if (python !== 'ok') throw new Error(`The document runtime's import check printed "${python}".`)
	return { arch, node }
}

/**
 * The background scheduler turned on, off and on again as Settings does it, with the app closed: launchd
 * has to start the app's program as a Node, and it remembers a label that was turned off. Returns what
 * went wrong instead of ending the run, so the start and the update are tried all the same.
 */
async function checkService(inherited, out, log) {
	const home = join(out, 'service-home')
	mkdirSync(home, { recursive: true })
	const env = { ...inherited, NAMZU_HOME: home, ELECTRON_RUN_AS_NODE: '1' }
	const service = (...args) =>
		spawnSync(
			join(APP, 'Contents/MacOS/Namzu'),
			[join(APP, 'Contents/Resources/cli/dist/bin.js'), 'schedule', 'service', ...args, '--home', home],
			{ env, encoding: 'utf8', timeout: 120_000 },
		)
	const run = (...args) => {
		const ended = service(...args)
		if (ended.status !== 0) throw new Error(`schedule service ${args[0]}: ${ended.stderr || ended.stdout}`)
	}
	let status = ''
	try {
		for (const time of ['first', 'second']) {
			run('install')
			await until(`the background scheduler to answer the ${time} time`, 60, () => {
				const asked = service('status', '--json')
				status = `${asked.stdout}${asked.stderr}`
				try {
					return JSON.parse(asked.stdout).daemon?.responding === true
				} catch {
					return false
				}
			})
			run('uninstall', '--keep-data')
		}
		if (existsSync(log)) throw new Error('The background scheduler opened the app.')
		return undefined
	} catch (error) {
		const said = join(home, 'schedule/daemon/launchd.err.log')
		writeFileSync(
			join(out, 'service.log'),
			`${error.message}\n\n${status}\n\n${existsSync(said) ? readFileSync(said, 'utf8') : 'launchd kept no output.'}\n`,
		)
		service('uninstall', '--keep-data')
		// An app it opened after all would stand in the way of the start below.
		spawnSync('pkill', ['-f', APP])
		return error.message
	}
}

/**
 * Quits as Cmd+Q, the menu and the Dock do: all three send the app `terminate:`. The app sends it to
 * itself here, asked through its own inspector, because a quit sent by another program needs a
 * permission that nobody can give on a hosted Mac.
 */
async function quitFromMenu(child) {
	child.kill('SIGUSR1')
	const address = await until('the inspector of the app', 30, async () => {
		try {
			return (await (await fetch('http://127.0.0.1:9229/json/list')).json())[0]?.webSocketDebuggerUrl
		} catch {
			return undefined
		}
	})
	const socket = new WebSocket(address)
	const answer = await new Promise((done, fail) => {
		socket.onerror = () => fail(new Error('The inspector of the app closed.'))
		socket.onmessage = (message) => done(JSON.parse(message.data))
		// A little later: an app that ends waits for its inspector to be let go.
		socket.onopen = () =>
			socket.send(
				JSON.stringify({
					id: 1,
					method: 'Runtime.evaluate',
					params: {
						expression: `setTimeout((menu) => menu.sendActionToFirstResponder('terminate:'), 500,
							process.getBuiltinModule('module').createRequire('/')('electron').Menu); true`,
					},
				}),
			)
	})
	socket.close()
	if (answer.result?.result?.value !== true) throw new Error(`The app could not be asked to quit: ${JSON.stringify(answer)}`)
}

/** One start of the installed app, with its log. */
function start(env, log) {
	const before = existsSync(log) ? readFileSync(log, 'utf8').length : 0
	const events = () => (existsSync(log) ? readEvents(readFileSync(log, 'utf8').slice(before)) : [])
	const child = spawn(join(APP, 'Contents/MacOS/Namzu'), [], { env, stdio: 'inherit' })
	let exit
	child.on('exit', (code, signal) => {
		exit = { code, signal }
	})
	return {
		events,
		async started(what) {
			await until(`${what}: ${STARTED.join(', ')}`, 180, () => {
				const seen = events()
				const failed = failures(seen)
				if (failed.length) throw new Error(`${what}: the app logged ${failed.join(', ')}.`)
				if (exit) throw new Error(`${what}: the app ended (${exit.code ?? exit.signal}).`)
				return missing(seen, STARTED).length === 0
			})
		},
		async wait(name, seconds) {
			await until(name, seconds, () => {
				const failed = events().find((event) => event.name === 'update_failed')
				if (failed) throw new Error(`The update failed: ${JSON.stringify(failed.attributes)}`)
				if (exit) throw new Error(`The app ended (${exit.code ?? exit.signal}) before ${name}.`)
				return events().some((event) => event.name === name)
			})
		},
		async quit(what, way) {
			// A quit from the menu asks each window what it holds, and one too busy to answer within a second
			// brings up a question that nobody is here to answer: a page that was just opened gets its moment.
			await sleep(5000)
			const began = Date.now()
			if (way === 'menu') await quitFromMenu(child)
			else child.kill('SIGTERM')
			await until(`${what} to quit`, 90, () => exit)
			const problem = quitProblem(events(), exit)
			if (problem) throw new Error(`${what}, quit by ${way}: ${problem}.`)
			// The update replaces these files: whatever still runs from them loses them.
			await until(`every process of ${what} to end`, 10, () => spawnSync('pgrep', ['-f', `${APP}/Contents/MacOS/`]).status === 1)
			return { version: what, way, ms: Date.now() - began }
		},
		kill: () => {
			if (!exit) child.kill('SIGKILL')
		},
	}
}

/** The files of one folder over HTTP on this machine only. */
function serve(folder) {
	const names = new Set(readdirSync(folder))
	const server = createServer((request, response) => {
		const name = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname.slice(1))
		if (!names.has(name)) {
			response.writeHead(404).end()
			return
		}
		const file = join(folder, name)
		response.writeHead(200, { 'content-length': statSync(file).size })
		if (request.method === 'HEAD') response.end()
		else createReadStream(file).pipe(response)
	})
	return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)))
}

async function main() {
	const { dmg, out, feed } = parseArguments(process.argv.slice(2))
	const userData = join(homedir(), 'Library/Application Support/Namzu')
	const why = refusal(process.env, process.platform, [APP, userData])
	if (why) throw new Error(why)
	mkdirSync(out, { recursive: true })
	const namzuHome = join(out, 'namzu-home')
	const project = join(out, 'project')
	for (const folder of [namzuHome, project, userData]) mkdirSync(folder, { recursive: true })
	// One saved folder, so the app starts its engine at launch with no click and no key.
	writeFileSync(join(userData, 'projects.json'), JSON.stringify([project]))
	const log = join(userData, 'logs/desktop.ndjson')
	const { ELECTRON_RUN_AS_NODE: _asNode, ...inherited } = process.env
	const env = { ...inherited, NAMZU_HOME: namzuHome, NAMZU_NETWORK: 'off' }
	const result = { dmg: basename(dmg), update: feed ? 'not reached' : 'not asked' }
	let server
	let app
	try {
		install(dmg)
		const version = versionOf(APP)
		Object.assign(result, { version, ...checkInstalled() })
		const service = await checkService(env, out, log)
		result.service = service ?? true
		let next
		if (feed) {
			next = /^version:\s*(\S+)\s*$/m.exec(readFileSync(join(feed, 'latest-mac.yml'), 'utf8'))?.[1]
			if (!next || next === version) throw new Error(`The feed offers ${next}, not a newer version than ${version}.`)
			server = await serve(feed)
			env.NAMZU_UPDATE_FEED_URL = `http://127.0.0.1:${server.address().port}/`
		}
		result.quits = []
		// The second time from the disk image again, as after any earlier update.
		for (const way of feed ? ['menu', 'signal'] : ['menu']) {
			if (versionOf(APP) !== version) {
				rmSync(APP, { recursive: true })
				install(dmg)
			}
			app = start(env, log)
			await app.started(`version ${version}`)
			if (missing(app.events(), ['update_feed_ready']).length || !missing(app.events(), ['update_disabled']).length)
				throw new Error('The installed app has no update feed.')
			result.started = true
			if (feed) await app.wait('update_staged', 600)
			result.quits.push(await app.quit(`version ${version}`, way))
			if (!feed) break
			// Squirrel.Mac replaces the app once it has ended.
			await until(`/Applications to hold ${next}`, 300, () => {
				try {
					return versionOf(APP) === next
				} catch {
					return false
				}
			})
			execFileSync('codesign', ['--verify', '--deep', '--strict', APP], { stdio: 'inherit' })
			await sleep(5000)
			app = start(env, log)
			await app.started(`version ${next}`)
			result.quits.push(await app.quit(`version ${next}`, way))
			result.update = next
		}
		if (service) throw new Error(service)
		result.passed = true
	} catch (error) {
		result.passed = false
		result.error = error.message
		throw error
	} finally {
		app?.kill()
		server?.close()
		spawnSync('pkill', ['-f', APP])
		if (existsSync(log)) writeFileSync(join(out, 'desktop.ndjson'), readFileSync(log))
		const shipIt = join(homedir(), 'Library/Caches/ai.namzu.desktop.ShipIt/ShipIt_stderr.log')
		if (existsSync(shipIt)) writeFileSync(join(out, 'ShipIt_stderr.log'), readFileSync(shipIt))
		writeFileSync(join(out, 'result.json'), `${JSON.stringify(result, null, 2)}\n`)
		console.log(JSON.stringify(result))
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
