/**
 * Holding off idle sleep while a scheduled run works, so a run that started
 * just before the computer dozed off finishes.
 *
 * The run's own process holds it, not the scheduler: a run is detached,
 * outlives a scheduler restart and may run in a terminal. Each hold ends with
 * the process that took it, however that process ends, so nothing is left
 * behind to keep the computer awake. A run that parks for a person has
 * returned, so it holds nothing while it waits.
 *
 * Only idle sleep is held off. The display still turns off, and a sleeping
 * computer is never woken.
 *
 * macOS uses `caffeinate`, Linux `systemd-inhibit` where there is one. Native
 * Windows has no command for it, so nothing is held from here; the Desktop app
 * holds it while it is open. A WSL distribution cannot hold Windows awake.
 */

import { spawn } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { NamzuCliConfig } from '../../config/schema.js'

export interface KeepAwakeChoice {
	readonly enabled: boolean
	/** Hold on battery power too. */
	readonly onBattery: boolean
}

export function keepAwakeChoice(config: Pick<NamzuCliConfig, 'keepAwake'>): KeepAwakeChoice {
	return {
		enabled: config.keepAwake?.scheduledRuns !== false,
		onBattery: config.keepAwake?.onBattery !== false,
	}
}

export interface KeepAwakeHold {
	release(): void
}

const NOTHING: KeepAwakeHold = { release: () => {} }
/** How often a Linux hold that stays off the battery looks at the power source again. */
const POWER_LOOK_MS = 30_000
const POWER_SUPPLIES = '/sys/class/power_supply'

/** Whether Linux says the computer runs on its battery; a machine that does not say is on mains. */
function onBatteryPower(root = POWER_SUPPLIES): boolean {
	const read = (name: string, file: string): string => {
		try {
			return readFileSync(join(root, name, file), 'utf8').trim()
		} catch {
			return ''
		}
	}
	let names: string[]
	try {
		names = readdirSync(root)
	} catch {
		return false
	}
	// A mouse or a headset has a battery too; only the computer's own counts.
	return names.some(
		(name) =>
			read(name, 'type') === 'Battery' &&
			read(name, 'scope') !== 'Device' &&
			read(name, 'status') === 'Discharging',
	)
}

/** Start the program that holds the computer awake for as long as it lives. */
function inhibitor(platform: NodeJS.Platform, onBattery: boolean): KeepAwakeHold {
	// A machine without the program, or one that refuses the lock, runs as before. Some refusals are
	// reported on the child and some are thrown by the start itself.
	let child: ReturnType<typeof spawn>
	try {
		child =
			platform === 'darwin'
				? // `-s` holds only on mains power, `-i` on battery too; `-w` ends it with this process.
					spawn('/usr/bin/caffeinate', [onBattery ? '-i' : '-s', '-w', String(process.pid)], {
						stdio: 'ignore',
					})
				: // `cat` ends, and the lock with it, when this process and so its end of the pipe goes.
					spawn(
						'systemd-inhibit',
						[
							'--what=idle:sleep',
							'--who=Namzu',
							'--why=A scheduled task is working',
							'--mode=block',
							'cat',
						],
						{ stdio: ['pipe', 'ignore', 'ignore'] },
					)
	} catch {
		return NOTHING
	}
	child.on('error', () => {})
	child.stdin?.on('error', () => {})
	child.unref()
	;(child.stdin as { unref?: () => void } | null)?.unref?.()
	return {
		release: () => {
			child.stdin?.end()
			// A program that never started has no process id, and killing it before Node has said
			// so sends the signal to id 0: every process in this one's group.
			if (child.pid !== undefined) child.kill()
		},
	}
}

export function keepAwake(
	choice: KeepAwakeChoice,
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform = process.platform,
): KeepAwakeHold {
	if (!choice.enabled) return NOTHING
	if (platform === 'darwin') return inhibitor(platform, choice.onBattery)
	if (platform !== 'linux' || env.WSL_DISTRO_NAME) return NOTHING
	if (choice.onBattery) return inhibitor(platform, true)
	let held: KeepAwakeHold | undefined
	const look = () => {
		const wanted = !onBatteryPower()
		if (wanted && !held) held = inhibitor(platform, false)
		if (!wanted && held) {
			held.release()
			held = undefined
		}
	}
	look()
	const timer = setInterval(look, POWER_LOOK_MS)
	timer.unref()
	return {
		release: () => {
			clearInterval(timer)
			held?.release()
			held = undefined
		},
	}
}
