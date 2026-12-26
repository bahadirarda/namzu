import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
	NOTICE_SOUND_MAX_SECONDS,
	NOTICE_SOUND_REFUSED,
	type NoticeSound,
	customNoticeSound,
	isMacNoticeSound,
} from '../shared/notification-sound.js'

/** The name a chosen file is kept under, both in the app's folder and in the person's Sounds. */
const KEPT = /^namzu-notice-[a-f0-9]{16}\.wav$/
const keptName = (id: string) => `namzu-notice-${id}.wav`
/** 30 seconds of 16-bit stereo at 192 kHz, the most a decoded file of the allowed length can be. */
const MAX_WAV_BYTES = 44 + NOTICE_SOUND_MAX_SECONDS * 192_000 * 4

export interface NotificationSoundHost {
	platform: NodeJS.Platform
	/** The app's own folder for the chosen file. */
	folder: string
	/** macOS finds a notification's own sound by name in the person's Sounds folder. */
	librarySounds?: string
	/** Starts a system program that plays a file; its failure changes nothing. */
	launch?(file: string, args: string[]): void
	/** Windows: whether notifications are turned off, so no sound plays for one that is not shown. */
	blocked?(): Promise<boolean>
}

export function launchSound(file: string, args: string[]): void {
	// A program that may not start must not fail the change or the notification it goes with.
	try {
		const child = spawn(file, args, { stdio: 'ignore', windowsHide: true })
		child.on('error', () => undefined)
	} catch {}
}

export class NotificationSounds {
	constructor(private readonly host: NotificationSoundHost) {}

	/**
	 * Keeps a decoded file as the custom sound and returns its id. Refuses anything else. `chosen` is
	 * the sound set now: its file stays, so a choice that is not saved still has something to play.
	 */
	save(bytes: unknown, chosen?: NoticeSound): string {
		if (
			!(bytes instanceof Uint8Array) ||
			bytes.length <= 44 ||
			bytes.length > MAX_WAV_BYTES ||
			Buffer.from(bytes.subarray(0, 4)).toString('latin1') !== 'RIFF' ||
			Buffer.from(bytes.subarray(8, 12)).toString('latin1') !== 'WAVE'
		)
			throw new Error(NOTICE_SOUND_REFUSED)
		const id = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
		for (const folder of this.folders()) {
			mkdirSync(folder, { recursive: true })
			writeFileSync(join(folder, keptName(id)), bytes, { mode: 0o600 })
		}
		// Older ones go. Only what this app's own folder holds is removed, also from the Sounds
		// folder, which another copy of Namzu shares.
		const current = chosen ? customNoticeSound(chosen)?.id : undefined
		const stay = new Set([keptName(id), ...(current ? [keptName(current)] : [])])
		for (const old of readdirSync(this.host.folder))
			if (KEPT.test(old) && !stay.has(old))
				for (const folder of this.folders()) rmSync(join(folder, old), { force: true })
		return id
	}

	private folders(): string[] {
		return [
			this.host.folder,
			...(this.host.platform === 'darwin' && this.host.librarySounds
				? [this.host.librarySounds]
				: []),
		]
	}

	/** The file of a named or chosen sound, where there is one to play. */
	private file(sound: NoticeSound): string | undefined {
		if (isMacNoticeSound(sound))
			return this.host.platform === 'darwin' ? `/System/Library/Sounds/${sound}.aiff` : undefined
		const custom = customNoticeSound(sound)
		if (!custom) return undefined
		const path = join(this.host.folder, keptName(custom.id))
		return existsSync(path) ? path : undefined
	}

	/** Plays a named or chosen sound; the system's own and none have nothing to play here. */
	play(sound: NoticeSound): void {
		const path = this.file(sound)
		if (!path) return
		const launch = this.host.launch ?? launchSound
		if (this.host.platform === 'darwin') launch('/usr/bin/afplay', [path])
		else if (this.host.platform === 'win32')
			launch('powershell.exe', [
				'-NoProfile',
				'-NonInteractive',
				'-Command',
				`(New-Object System.Media.SoundPlayer '${path.replaceAll("'", "''")}').PlaySync()`,
			])
	}

	/**
	 * How a notification that is to be heard gets its sound: macOS plays it by name, Windows is told
	 * to stay quiet and the file is played beside it. Anything else keeps the system's own sound.
	 */
	forNotice(sound: NoticeSound): { options: { sound?: string; silent?: true }; after(): void } {
		const own = { options: {}, after: () => undefined }
		if (!this.file(sound)) return own
		if (this.host.platform === 'darwin') {
			const custom = customNoticeSound(sound)
			const name = custom ? `namzu-notice-${custom.id}` : sound
			return { options: { sound: name }, after: () => undefined }
		}
		if (this.host.platform === 'win32')
			return {
				options: { silent: true },
				after: () =>
					void (this.host.blocked?.() ?? Promise.resolve(false)).then(
						(blocked) => blocked || this.play(sound),
					),
			}
		return own
	}
}
