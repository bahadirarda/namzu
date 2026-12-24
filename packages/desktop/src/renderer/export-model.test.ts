import { describe, expect, it } from 'vitest'
import type { ExportOutcome, ExportPreview } from '../shared/export-protocol.js'
import {
	EXPORT_COPY,
	doneSummary,
	failureText,
	leftOutLine,
	leftOutMore,
	previewDetails,
	previewSummary,
	progressPercent,
	stateAfter,
	writingText,
} from './export-model.js'

const preview: ExportPreview = {
	range: 'all',
	conversations: 12,
	bytes: 3_500_000,
	projects: 2,
	plans: 1,
	otherEngine: 3,
}
const done: Extract<ExportOutcome, { status: 'done' }> = {
	status: 'done',
	path: '/tmp/namzu-export-20261208.zip',
	name: 'namzu-export-20261208.zip',
	bytes: 2048,
	conversations: 1,
	leftOut: [{ name: 'Old', reason: 'other-engine' }],
	leftOutCount: 8,
}

describe('the words of the dialog', () => {
	it('summarises the preview and says so when nothing is there', () => {
		expect(previewSummary(preview)).toBe('12 conversations · 3.3 MB in total')
		expect(previewSummary({ ...preview, conversations: 1 })).toContain('1 conversation ·')
		expect(previewSummary({ ...preview, conversations: 0 })).toBe('No conversations in this range')
		expect(previewSummary(undefined)).toBe(EXPORT_COPY.reading)
		expect(previewDetails(preview)).toEqual([
			'2 projects',
			'1 plan',
			'3 conversations made with another engine will be left out',
		])
	})
	it('counts progress and shows Preparing before there is a total', () => {
		expect(writingText(undefined)).toBe('Preparing…')
		expect(writingText({ done: 0, total: 0 })).toBe('Preparing…')
		expect(writingText({ done: 3, total: 9 })).toBe('Writing 3 of 9…')
		expect(progressPercent({ done: 3, total: 9 })).toBe(33)
		expect(progressPercent(undefined)).toBeUndefined()
	})
	it('names what was left out and how many more', () => {
		expect(leftOutLine({ name: 'Old', reason: 'other-engine' })).toBe(
			'Old (made with another engine)',
		)
		expect(leftOutLine({ name: ' ', reason: 'unreadable' })).toBe('Untitled (could not be read)')
		expect(leftOutMore(done)).toBe(7)
		expect(doneSummary(done)).toBe('namzu-export-20261208.zip · 2.0 KB · 1 conversation')
	})
	it('says what the file holds and what it never does, in plain words', () => {
		const text = JSON.stringify(EXPORT_COPY)
		expect(text).toContain('sign-ins')
		// Connectors and conversations, one word for each (.changeset/connectors-one-place-desktop.md,
		// .changeset/one-word-conversation-desktop.md).
		expect(text).toContain('connector variables')
		expect(text).toContain('everything in your conversations')
		expect(text).not.toMatch(/namzu [a-z]+ --|\$ /)
	})
})

describe('what the dialog does after main answers', () => {
	it('returns to ready on a cancel, with no error', () => {
		expect(stateAfter({ status: 'cancelled' })).toEqual({ kind: 'ready' })
	})
	it('offers a shorter range when the export is too large', () => {
		expect(stateAfter({ status: 'too-large' })).toEqual({ kind: 'too-large' })
		expect(EXPORT_COPY.tooLarge).toContain('20 GB or 5,000,000 files')
	})
	it('says what happened for each failure', () => {
		expect(failureText({ status: 'failed', code: 'interrupted' })).toBe(EXPORT_COPY.interrupted)
		expect(failureText({ status: 'failed', code: 'write', detail: 'ENOSPC' })).toBe(
			'Couldn’t save the export (ENOSPC). Choose another folder or free up disk space, then try again.',
		)
		expect(stateAfter(done)).toEqual({ kind: 'done', outcome: done })
	})
})
