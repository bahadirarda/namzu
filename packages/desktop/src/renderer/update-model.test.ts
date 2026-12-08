import { Dialog } from '@base-ui/react/dialog'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { UpdateBlocker, UpdateState } from '../shared/update-protocol.js'
import { UpdateBanner } from './update-banner.js'
import { UpdateDialogContent } from './update-dialog.js'
import {
	readUiBusy,
	sameUiBusy,
	typingQuietMs,
	updateAnnouncement,
	updateBadge,
	updateBannerModel,
	updateDialogModel,
} from './update-model.js'

const leftOldFiles =
	'Couldn’t update Namzu. Your current version is still in place and nothing was changed. Close other Namzu windows and try again.'
const ready: UpdateState = { status: 'ready', version: '0.2.0' }

describe('badge', () => {
	it('shows only for an installable update, with the badge label', () => {
		for (const status of ['disabled', 'idle', 'checking', 'error'] as const)
			expect(updateBadge(status === 'error' ? { status, message: 'x' } : { status })).toEqual({
				visible: false,
			})
		expect(updateBadge({ status: 'downloading', percent: 40, bytesPerSecond: 1 })).toEqual({
			visible: false,
		})
		expect(updateBadge(ready)).toEqual({
			visible: true,
			label: 'Update ready. Restart Namzu to install version 0.2.0',
			tooltip: 'Update ready — restart to install',
		})
	})

	it('announces once on the first transition to ready and never while downloading', () => {
		const downloading: UpdateState = { status: 'downloading', percent: 10, bytesPerSecond: 5 }
		expect(updateAnnouncement({ status: 'idle' }, downloading)).toBe('')
		expect(updateAnnouncement(downloading, downloading)).toBe('')
		expect(updateAnnouncement(downloading, ready)).toBe(
			'Update downloaded. Restart Namzu to install version 0.2.0.',
		)
		expect(updateAnnouncement(ready, { ...ready, waiting: ['turn-running'] })).toBe('')
	})
})

describe('dialog model', () => {
	it('has no dialog when there is nothing to install', () => {
		for (const state of [
			{ status: 'disabled' },
			{ status: 'idle' },
			{ status: 'checking' },
			{ status: 'error', message: 'x' },
		] as UpdateState[])
			expect(updateDialogModel(state)).toBeUndefined()
	})

	it('does not open a dialog for a ready update: that is the banner', () => {
		expect(updateDialogModel(ready)).toBeUndefined()
		expect(updateDialogModel({ ...ready, waiting: ['turn-running'] })).toBeUndefined()
		expect(updateDialogModel({ ...ready, error: 'It stopped.' })).toBeUndefined()
	})

	it('offers Restart now and Later in the banner when idle', () => {
		expect(updateBannerModel(ready)).toEqual({
			text: 'Namzu 0.2.0 is ready. Restart to update.',
			actions: ['restart', 'later'],
		})
		expect(updateBannerModel({ status: 'idle' })).toBeUndefined()
	})

	it('offers to close the other copy only when the update says it may', () => {
		const text = 'Another copy of Namzu is open.'
		expect(updateBannerModel({ ...ready, error: text, closable: true })?.actions).toEqual([
			'close-copies',
			'retry',
			'later',
		])
		expect(updateBannerModel({ ...ready, error: text })?.actions).toEqual(['retry', 'later'])
	})

	it('shows the real download percentage while downloading', () => {
		expect(
			updateDialogModel({ status: 'downloading', percent: 37, bytesPerSecond: 9 })?.progress,
		).toEqual({ value: 37, text: '37%' })
	})

	it('waits for the current reply and says so in the banner, when busy', () => {
		const model = updateBannerModel({
			status: 'ready',
			version: '0.2.0',
			waiting: ['turn-running', 'typing-unsaved'],
		})
		expect(model?.text).toBe(
			'Waiting for the reply to finish. Namzu restarts by itself after that.',
		)
		expect(model?.actions).toEqual(['later'])
	})

	it('names the actual blocker instead of always blaming the reply', () => {
		const text = (waiting: UpdateBlocker[]) =>
			updateBannerModel({ status: 'ready', version: '0.2.0', waiting })?.text
		expect(text(['typing-unsaved'])).toMatch(/^Waiting for you to finish typing\./)
		expect(text(['dialog-open'])).toMatch(/^Waiting for you to close the open dialog\./)
		expect(text(['computer-session', 'typing-unsaved'])).toMatch(/finish typing/)
	})

	it('is indeterminate and not dismissible while installing, never a made-up percentage', () => {
		const preparing = updateDialogModel({
			status: 'installing',
			version: '0.2.0',
			phase: 'preparing',
		})
		expect(preparing).toMatchObject({
			title: 'Installing update',
			body: 'Namzu closes while the update installs. Namzu will restart when installation finishes.',
			progress: { value: null, text: 'Preparing…' },
			actions: [],
			dismissible: false,
		})
		expect(
			updateDialogModel({ status: 'installing', version: '0.2.0', phase: 'installing' })?.progress,
		).toEqual({ value: null, text: 'Installing…' })
	})

	it('says plainly that nothing changed after a failed install, with a way to try again', () => {
		const model = updateBannerModel({ status: 'ready', version: '0.2.0', error: leftOldFiles })
		expect(model?.text).toBe(leftOldFiles)
		expect(model?.text).toContain('nothing was changed')
		expect(model?.actions).toEqual(['retry', 'later'])
		expect(updateBadge({ status: 'ready', version: '0.2.0', error: leftOldFiles })).toMatchObject({
			visible: true,
		})
	})
})

describe('rendered dialog', () => {
	const html = (state: UpdateState) => {
		const model = updateDialogModel(state)
		if (!model) throw new Error('no dialog')
		return renderToStaticMarkup(
			createElement(
				Dialog.Root,
				{ open: true },
				createElement(UpdateDialogContent, { model, onAction: () => {} }),
			),
		)
	}

	it('renders a labelled, announced progress bar and the installing copy while installing', () => {
		const markup = html({ status: 'installing', version: '0.2.0', phase: 'preparing' })
		expect(markup).toContain('Installing update')
		expect(markup).toContain('Namzu closes while the update installs.')
		expect(markup).toContain('Namzu will restart when installation finishes.')
		expect(markup).toContain('<progress')
		expect(markup).toContain('aria-label="Update progress"')
		expect(markup).not.toContain('value=')
		expect(markup).toContain('aria-live="polite"')
		expect(markup).toContain('Preparing…')
		expect(markup).not.toContain('<button')
	})

	it('renders a determinate bar with the download percentage', () => {
		const markup = html({ status: 'downloading', percent: 64, bytesPerSecond: 1 })
		expect(markup).toContain('value="64"')
	})
})

describe('rendered banner', () => {
	it('renders one line with Restart now first and Later second, and is not a dialog', () => {
		const markup = renderToStaticMarkup(
			createElement(UpdateBanner, { state: ready, onAction: () => {} }),
		)
		expect(markup).toContain('Namzu 0.2.0 is ready. Restart to update.')
		expect(markup.indexOf('Restart now')).toBeGreaterThan(-1)
		expect(markup.indexOf('Restart now')).toBeLessThan(markup.indexOf('Later'))
		expect(markup).not.toContain('role="dialog"')
	})

	it('renders nothing unless an update is ready', () => {
		expect(
			renderToStaticMarkup(
				createElement(UpdateBanner, { state: { status: 'idle' }, onAction: () => {} }),
			),
		).toBe('')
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

	it('shows the badge and announces it once, offering Download rather than Restart', () => {
		expect(updateBadge(available)).toEqual({
			visible: true,
			label: 'Update available. Download version 0.3.0',
			tooltip: 'Update available — download',
		})
		expect(updateAnnouncement({ status: 'checking' }, available)).toBe(
			'Update available. Download version 0.3.0.',
		)
		expect(updateAnnouncement(available, available)).toBe('')
		expect(updateDialogModel(available)).toMatchObject({
			title: 'Update available',
			actions: ['download', 'later'],
			dismissible: true,
		})
	})
})

describe('restarting to update (versioned layout)', () => {
	const restarting: UpdateState = { status: 'installing', version: '0.2.0', phase: 'restarting' }

	it('is one small line with no window and no buttons', () => {
		expect(updateDialogModel(restarting)).toBeUndefined()
		expect(updateBannerModel(restarting)).toEqual({ text: 'Restarting to update…', actions: [] })
		const markup = renderToStaticMarkup(
			createElement(UpdateBanner, { state: restarting, onAction: () => {} }),
		)
		expect(markup).toContain('Restarting to update…')
		expect(markup).not.toContain('Installing update')
		expect(markup).not.toContain('closes while the update installs')
	})

	it('keeps the ready line quiet with a Restart button', () => {
		expect(updateBannerModel({ status: 'ready', version: '0.2.0', staged: true })).toEqual({
			text: 'Namzu 0.2.0 is ready. Restart to update.',
			actions: ['restart', 'later'],
		})
	})
})
