import { Dialog } from '@base-ui/react/dialog'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { type UpdateBlocker, type UpdateState, stoppableWork } from '../shared/update-protocol.js'
import { UpdateDialogContent } from './update-dialog.js'
import {
	readUiBusy,
	restartNowNote,
	sameUiBusy,
	typingQuietMs,
	updateAnnouncement,
	updateBadge,
	updateBannerModel,
	updateDialogModel,
} from './update-model.js'
import { UpdateAnnouncer, UpdateNotice } from './update-notice.js'

// The app's update is told in one place (.changeset/desktop-one-update-notice.md), and a restart under
// way is the one window (.changeset/desktop-restart-says-so.md).

const leftOldFiles =
	'Couldn’t update Namzu. Your current version is still in place and nothing was changed. Close other Namzu windows and try again.'
const ready: UpdateState = { status: 'ready', version: '0.2.0' }
const downloading = (percent: number, asked?: boolean): UpdateState => ({
	status: 'downloading',
	percent,
	bytesPerSecond: 9,
	...(asked ? { asked } : {}),
})

describe('badge', () => {
	it('shows nothing for a check or a download the person did not ask for, or their failure', () => {
		for (const state of [
			{ status: 'disabled' },
			{ status: 'idle' },
			{ status: 'checking' },
			{ status: 'error', message: 'x' },
			{ status: 'error', message: 'x', step: 'check', asked: true },
			{ status: 'error', message: 'x', step: 'download' },
			{ status: 'installing', version: '0.2.0', phase: 'preparing' },
			downloading(40),
		] as UpdateState[]) {
			expect(updateBadge(state), state.status).toEqual({ visible: false })
			expect(updateBannerModel(state), state.status).toBeUndefined()
		}
	})

	it('names what a press does and which version', () => {
		expect(updateBadge(ready)).toEqual({
			visible: true,
			label: 'Restart to update. Namzu 0.2.0 is ready',
			tooltip: 'Restart to update. Namzu 0.2.0 is ready',
		})
		expect(updateBadge({ status: 'ready', version: '0.2.0', error: leftOldFiles })).toEqual({
			visible: true,
			label: `Update didn’t finish. ${leftOldFiles}`,
			tooltip: 'Update didn’t finish',
		})
	})

	it('announces once when ready and never while downloading', () => {
		expect(updateAnnouncement({ status: 'idle' }, downloading(10, true))).toBe('')
		expect(updateAnnouncement(downloading(10, true), downloading(20, true))).toBe('')
		expect(updateAnnouncement(downloading(10), ready)).toBe(
			'Namzu 0.2.0 is ready. Restart to update.',
		)
		expect(updateAnnouncement(ready, ready)).toBe('')
		const waiting: UpdateState = { ...ready, status: 'ready', waiting: ['turn-running'] }
		expect(updateAnnouncement(ready, waiting)).toBe(
			'Update waiting. Restarts when the reply finishes',
		)
		// A restart taken back returns to what was said already.
		expect(updateAnnouncement(waiting, ready)).toBe('')
	})
})

describe('dialog model', () => {
	it('opens a window only for a restart under way', () => {
		for (const state of [
			{ status: 'disabled' },
			{ status: 'idle' },
			{ status: 'checking' },
			{ status: 'error', message: 'x' },
			{ status: 'available', version: '0.3.0' },
			downloading(37, true),
			ready,
			{ ...ready, waiting: ['turn-running'] },
			{ ...ready, error: 'It stopped.' },
		] as UpdateState[])
			expect(updateDialogModel(state), state.status).toBeUndefined()
	})

	it('says the same on every kind of installation, with no made-up percentage and nothing to press', () => {
		for (const phase of ['preparing', 'installing', 'restarting'] as const)
			expect(updateDialogModel({ status: 'installing', version: '0.2.0', phase })).toEqual({
				title: 'Restarting to update',
				body: 'Namzu closes and opens again when this is done.',
				progress: { value: null, text: 'Restarting…' },
			})
	})
})

describe('the notice', () => {
	it('restarts in one press when nothing is in the way, staged or not', () => {
		for (const state of [ready, { ...ready, staged: true } as UpdateState])
			expect(updateBannerModel(state)).toEqual({
				kind: 'ready',
				text: 'Restart to update',
				hover: 'Namzu 0.2.0 is ready',
				actions: ['restart'],
			})
		expect(updateBannerModel({ status: 'idle' })).toBeUndefined()
	})

	it('offers to close the other copy only when the update says it may', () => {
		const text = 'Another copy of Namzu is open.'
		expect(updateBannerModel({ ...ready, error: text, closable: true } as UpdateState)).toEqual({
			kind: 'failed',
			text: 'Update didn’t finish',
			detail: text,
			actions: ['close-copies', 'retry'],
		})
		expect(updateBannerModel({ ...ready, error: text } as UpdateState)?.actions).toEqual(['retry'])
	})

	it('shows a download the person asked for, with its real percentage', () => {
		expect(updateBannerModel(downloading(37, true))).toEqual({
			kind: 'downloading',
			text: 'Downloading update…',
			hover: '37% downloaded',
			actions: [],
		})
		expect(updateBannerModel(downloading(100, true))?.text).toBe('Preparing update…')
	})

	it('waits for the work in the way, names it and can be taken back', () => {
		const model = (waiting: UpdateBlocker[], inSettings = false) =>
			updateBannerModel({ status: 'ready', version: '0.2.0', waiting }, { inSettings })
		expect(model(['typing-unsaved', 'turn-running'])).toEqual({
			kind: 'waiting',
			text: 'Update waiting',
			detail: 'Restarts when the reply finishes',
			actions: ['cancel'],
		})
		expect(model(['typing-unsaved'])?.detail).toBe('Restarts when you stop typing')
		expect(model(['dialog-open'])?.detail).toBe('Restarts when you close the open dialog')
		expect(model(['dialog-open'], true)?.detail).toBe('Restarts when you close Settings')
		expect(model(['computer-session', 'typing-unsaved'])?.detail).toMatch(/stop typing/)
	})

	it('says plainly that nothing changed after a failed install, with a way to try again', () => {
		const model = updateBannerModel({ status: 'ready', version: '0.2.0', error: leftOldFiles })
		expect(model?.detail).toBe(leftOldFiles)
		expect(model?.actions).toEqual(['retry'])
	})

	it('says a download that did not happen, and a version that did not start', () => {
		expect(
			updateBannerModel({ status: 'error', message: 'No room.', step: 'download', asked: true }),
		).toEqual({
			kind: 'download-failed',
			text: 'Update didn’t download',
			detail: 'No room.',
			actions: ['check'],
		})
		const rolledBack = {
			kind: 'rolled-back',
			text: 'Update didn’t start',
			detail: 'Namzu 0.3.0 didn’t start, so you still have this version.',
			actions: ['dismiss'],
		}
		expect(updateBannerModel({ status: 'idle', rolledBack: '0.3.0' })).toEqual(rolledBack)
		// A check that fails on its own does not take the unread line away.
		expect(
			updateBannerModel({ status: 'error', message: 'x', step: 'check', rolledBack: '0.3.0' }),
		).toEqual(rolledBack)
	})
})

describe('rendered dialog', () => {
	it('renders a labelled, announced, indeterminate bar and no button', () => {
		const model = updateDialogModel({ status: 'installing', version: '0.2.0', phase: 'preparing' })
		if (!model) throw new Error('no dialog')
		const markup = renderToStaticMarkup(
			createElement(Dialog.Root, { open: true }, createElement(UpdateDialogContent, { model })),
		)
		expect(markup).toContain('Restarting to update')
		expect(markup).toContain('Namzu closes and opens again when this is done.')
		expect(markup).toContain('<progress')
		expect(markup).toContain('aria-label="Update progress"')
		expect(markup).toContain('aria-valuetext="Restarting…"')
		expect(markup).not.toContain('value=')
		expect(markup).not.toContain('<button')
	})
})

describe('rendered notice', () => {
	const html = (state: UpdateState) =>
		renderToStaticMarkup(
			createElement(UpdateNotice, {
				controls: { state, onOpen: () => {}, onCheck: () => {} },
			}),
		)
	const buttons = (markup: string) =>
		[...markup.matchAll(/<button\b[^>]*>(.*?)<\/button>/g)].map((m) =>
			(m[1] ?? '').replace(/<[^>]*>/g, ''),
		)

	it('is one row that is itself the button, with no Later and no window', () => {
		const markup = html(ready)
		expect(buttons(markup)).toEqual(['Restart to update'])
		expect(markup).toContain('aria-label="Restart to update. Namzu 0.2.0 is ready"')
		expect(markup).not.toContain('Later')
		expect(markup).not.toContain('role="dialog"')
		expect(html(downloading(5, true))).toContain('aria-disabled="true"')
	})

	it('offers Don’t restart first while it waits, and Restart now with what it stops', () => {
		const markup = html({ status: 'ready', version: '0.2.0', waiting: ['turn-running'] })
		expect(markup).toContain('Restarts when the reply finishes')
		// Taking it back stays first: the focus lands there, and a second Enter stops nothing.
		expect(buttons(markup)).toEqual(['Don’t restart', 'Restart now'])
		expect(markup).toMatch(/<button[^>]*data-update-primary[^>]*>Don’t restart</)
		expect(markup).toContain('Restart now stops running replies.')
		const described = markup.match(/aria-describedby="([^"]+)"[^>]*>Restart now</)?.[1]
		expect(markup).toContain(`<p id="${described}"`)
	})

	it('names everything Restart now stops, and offers it only when all in the way can stop', () => {
		expect(restartNowNote(['thread-working', 'turn-running', 'background-work'])).toBe(
			'Restart now stops running replies, background work and the threads at work.',
		)
		expect(restartNowNote([])).toBeUndefined()
		const persons: UpdateBlocker[] = [
			'permission-pending',
			'scheduled-run-working',
			'commit-running',
			'sign-in-waiting',
			'dialog-open',
			'typing-unsaved',
			'computer-session',
			'unsaved-edits',
			'terminal-open',
			'program-update',
			'voice-active',
			'control-bar-unsent',
			'recording-open',
		]
		for (const reason of persons) {
			expect(stoppableWork[reason], reason).toBeUndefined()
			expect(restartNowNote([reason]), reason).toBeUndefined()
			const markup = html({
				status: 'ready',
				version: '0.2.0',
				waiting: ['turn-running', reason],
			})
			expect(buttons(markup), reason).toEqual(['Don’t restart'])
			expect(markup, reason).not.toContain('Restart now')
		}
	})

	it('says what closing the other copy costs, beside the button that does it', () => {
		const markup = html({ status: 'ready', version: '0.2.0', error: 'Open.', closable: true })
		expect(buttons(markup)).toEqual(['Close and update', 'Restart'])
		expect(markup).toContain('Closing stops what is running there.')
		// Alone, the retry has room to say that it restarts.
		expect(buttons(html({ status: 'ready', version: '0.2.0', error: 'Open.' }))).toEqual([
			'Try again and restart',
		])
	})

	it('draws nothing while there is nothing to say', () => {
		expect(html({ status: 'idle' })).toBe('')
		expect(html(downloading(40))).toBe('')
	})

	it('has one polite place for the announcement, apart from the row', () => {
		expect(
			renderToStaticMarkup(createElement(UpdateAnnouncer, { state: { status: 'idle' } })),
		).toBe('<output class="sr-only" aria-live="polite"></output>')
	})
})

describe('window facts', () => {
	it('counts only a foreign dialog and typing inside the quiet window', () => {
		const base = { foreignDialogs: 0, computerViews: 0, lastInputAt: undefined, now: 10_000 }
		expect(readUiBusy(base)).toEqual({
			dialogOpen: false,
			typingRecent: false,
			computerSession: false,
		})
		expect(readUiBusy({ ...base, foreignDialogs: 1, computerViews: 2 })).toMatchObject({
			dialogOpen: true,
			computerSession: true,
		})
		expect(readUiBusy({ ...base, lastInputAt: 10_000 - typingQuietMs + 1 }).typingRecent).toBe(true)
		expect(readUiBusy({ ...base, lastInputAt: 10_000 - typingQuietMs }).typingRecent).toBe(false)
	})

	it('compares reports field by field', () => {
		const quiet = { dialogOpen: false, typingRecent: false, computerSession: false }
		expect(sameUiBusy(quiet, { ...quiet })).toBe(true)
		expect(sameUiBusy(quiet, { ...quiet, typingRecent: true })).toBe(false)
	})
})

describe('an offered update (automatic download off)', () => {
	const available: UpdateState = { status: 'available', version: '0.3.0' }

	it('offers Download rather than Restart, and announces it once', () => {
		expect(updateBannerModel(available)).toEqual({
			kind: 'available',
			text: 'Download update',
			hover: 'Version 0.3.0',
			actions: ['download'],
		})
		expect(updateAnnouncement({ status: 'checking' }, available)).toBe(
			'Update available. Version 0.3.0',
		)
		expect(updateAnnouncement(available, available)).toBe('')
		expect(updateDialogModel(available)).toBeUndefined()
	})

	it('says why the download was not started by itself', () => {
		expect(updateBannerModel({ ...available, held: 'metered' } as UpdateState)?.hover).toBe(
			'Version 0.3.0. Downloads are paused on a metered connection',
		)
		expect(updateBannerModel({ ...available, held: 'off' } as UpdateState)?.hover).toBe(
			'Version 0.3.0. Automatic download is off',
		)
	})
})
