/**
 * macOS: a LaunchAgent. `KeepAlive=true` so the daemon comes back after any
 * exit (an upgrade's planned exit 0 included), `AbandonProcessGroup` so runs
 * in progress outlive a daemon restart, `LimitLoadToSessionType=Aqua` so the
 * agent lives in the graphical session that can show notifications.
 * A LaunchAgent starts at login, not at boot. Tested here by its generated
 * file and the commands it is loaded with only.
 */

import { constants, accessSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { ServiceRefusal } from './index.js'
import { xmlText } from './quote.js'
import type { CommandRunner } from './runner.js'
import type { ServiceProgram } from './systemd.js'

export function launchdLabel(name: string): string {
	return name === 'namzu-scheduler'
		? 'com.namzu.scheduler'
		: `com.namzu.${name.replace(/^namzu-/, '')}`
}

export function launchdPlistPath(label: string, home = homedir()): string {
	return join(home, 'Library', 'LaunchAgents', `${label}.plist`)
}

/**
 * What the installing process was started with that the daemon needs as well:
 * launchd passes nothing on. The desktop app is its own Node, and without its
 * switch the agent would open the app over and over instead of the daemon. Its
 * runs then find the programs and the screen control helper the app gives them.
 */
export function launchdEnvironment(env: NodeJS.ProcessEnv): Record<string, string> {
	if (env.ELECTRON_RUN_AS_NODE !== '1') return {}
	const kept: Record<string, string> = {}
	for (const name of ['ELECTRON_RUN_AS_NODE', 'PATH', 'NAMZU_MAC_HELPER'])
		if (env[name]) kept[name] = env[name]
	return kept
}

/** Where launchd writes what the daemon says before its own log is open. */
function launchdLogs(program: ServiceProgram): string {
	return join(program.namzuHome, 'schedule', 'daemon')
}

export function launchdPlist(
	label: string,
	program: ServiceProgram,
	env: NodeJS.ProcessEnv = {},
): string {
	const args = [
		program.node,
		program.bin,
		'schedule',
		'service',
		'daemon',
		'--home',
		program.namzuHome,
	]
	const log = launchdLogs(program)
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
		'<plist version="1.0">',
		'<dict>',
		'\t<key>Label</key>',
		`\t<string>${xmlText(label)}</string>`,
		'\t<key>ProgramArguments</key>',
		'\t<array>',
		...args.map((a) => `\t\t<string>${xmlText(a)}</string>`),
		'\t</array>',
		'\t<key>EnvironmentVariables</key>',
		'\t<dict>',
		...Object.entries({ NAMZU_HOME: program.namzuHome, ...launchdEnvironment(env) }).flatMap(
			([name, value]) => [`\t\t<key>${name}</key>`, `\t\t<string>${xmlText(value)}</string>`],
		),
		'\t</dict>',
		'\t<key>RunAtLoad</key>',
		'\t<true/>',
		'\t<key>KeepAlive</key>',
		'\t<true/>',
		'\t<key>ThrottleInterval</key>',
		'\t<integer>10</integer>',
		'\t<key>ProcessType</key>',
		'\t<string>Background</string>',
		'\t<key>AbandonProcessGroup</key>',
		'\t<true/>',
		'\t<key>LimitLoadToSessionType</key>',
		'\t<string>Aqua</string>',
		'\t<key>StandardOutPath</key>',
		`\t<string>${xmlText(join(log, 'launchd.out.log'))}</string>`,
		'\t<key>StandardErrorPath</key>',
		`\t<string>${xmlText(join(log, 'launchd.err.log'))}</string>`,
		'</dict>',
		'</plist>',
		'',
	].join('\n')
}

function onReadOnlyVolume(path: string): boolean {
	try {
		accessSync(path, constants.W_OK)
		return false
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'EROFS'
	}
}

/** A Mac app started from its disk image, or from the copy macOS makes of a downloaded one, is gone later. */
export function refusePassingCopy(node: string, readOnly = onReadOnlyVolume): void {
	if (node.includes('/AppTranslocation/') || (node.startsWith('/Volumes/') && readOnly(node)))
		throw new ServiceRefusal(
			'Namzu was opened from its disk image or its download, and that copy goes away. Move it to Applications, open it there and try again.',
		)
}

export interface LaunchdSteps {
	readonly run: CommandRunner
	readonly uid: number
	/** The environment of the process that installs the agent. */
	readonly env?: NodeJS.ProcessEnv
	/** Waits between two looks at a service that is still ending. */
	readonly pause?: () => Promise<void>
}

/** What `bootout` answers when it returns before the program has ended (EINPROGRESS). */
const STILL_ENDING = 36
/** Half a second apart: longer than the 20 seconds after which launchd ends a program by force. */
const LOOKS = 50

/**
 * Whether launchd has let go of a service that was booted out. It holds the label until the program has
 * ended, and as long as it does the service looks loaded and is not loaded again.
 */
async function gone(target: string, steps: LaunchdSteps): Promise<boolean> {
	const pause = steps.pause ?? (() => new Promise<void>((done) => setTimeout(done, 500)))
	for (let look = 1; ; look += 1) {
		if ((await steps.run('launchctl', ['print', target])).code !== 0) return true
		if (look === LOOKS) return false
		await pause()
	}
}

/** Bootstrap into the GUI domain, falling back to the user domain. Returns the domain used. */
export async function installLaunchd(
	label: string,
	program: ServiceProgram,
	steps: LaunchdSteps,
	plistPath = launchdPlistPath(label),
): Promise<{ domain: string; problems: string[] }> {
	mkdirSync(dirname(plistPath), { recursive: true })
	// launchd makes the log files, not their folder.
	mkdirSync(launchdLogs(program), { recursive: true, mode: 0o700 })
	writeFileSync(plistPath, launchdPlist(label, program, steps.env), { mode: 0o644 })
	for (const domain of [`gui/${steps.uid}`, `user/${steps.uid}`]) {
		await steps.run('launchctl', ['bootout', `${domain}/${label}`])
		await gone(`${domain}/${label}`, steps)
		// A stop, and so an uninstall, disabled the label, and launchd remembers that without the file:
		// a disabled one is refused.
		await steps.run('launchctl', ['enable', `${domain}/${label}`])
		const result = await steps.run('launchctl', ['bootstrap', domain, plistPath])
		if (result.code === 0) return { domain, problems: [] }
	}
	return { domain: `gui/${steps.uid}`, problems: [`launchctl bootstrap failed for ${plistPath}`] }
}

/**
 * Disabled as well as booted out: the plist stays in LaunchAgents, and with RunAtLoad and KeepAlive the
 * next login would start the daemon, which would find the stop request, exit and be started again.
 */
export async function stopLaunchd(
	label: string,
	domain: string,
	steps: LaunchdSteps,
): Promise<string[]> {
	const target = `${domain}/${label}`
	const disabled = await steps.run('launchctl', ['disable', target])
	const out = await steps.run('launchctl', ['bootout', target])
	if (disabled.code !== 0) return [disabled.stderr.trim() || 'launchctl disable failed']
	if (out.code !== 0 && out.code !== STILL_ENDING)
		return [out.stderr.trim() || 'launchctl bootout failed']
	return (await gone(target, steps)) ? [] : [`${label} is still running`]
}

export async function uninstallLaunchd(
	label: string,
	domain: string,
	steps: LaunchdSteps,
	plistPath = launchdPlistPath(label),
): Promise<string[]> {
	await steps.run('launchctl', ['bootout', `${domain}/${label}`])
	rmSync(plistPath, { force: true })
	const problems: string[] = []
	if (existsSync(plistPath)) problems.push(`${plistPath} is still there`)
	if (!(await gone(`${domain}/${label}`, steps)))
		problems.push(`${label} is still loaded in ${domain}`)
	return problems
}
