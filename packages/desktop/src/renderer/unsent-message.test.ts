import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { applyEvent, emptyThread } from '../shared/projection.js'
import { describeFailure, withoutSavedClaim } from './friendly-errors.js'
import { Transcript } from './transcript.js'
import { TurnRecovery } from './turn-recovery.js'

const NOT_SENT = 'Your message wasn’t sent. Send it again.'

function unsentThread() {
	let thread = applyEvent(emptyThread(), {
		kind: 'prompt',
		sessionId: 's',
		prompt: 'Please rename the folder',
		messageId: 'live:1',
	})
	thread = applyEvent(thread, {
		kind: 'update',
		projectId: 'p',
		sessionId: 's',
		update: { kind: 'turn_ended', stopReason: 'error' },
	})
	thread = applyEvent(thread, { kind: 'prompt-unsent', sessionId: 's', messageId: 'live:1' })
	return applyEvent(thread, {
		kind: 'state',
		sessionId: 's',
		running: false,
		queued: [],
		error: NOT_SENT,
	})
}

it('marks the bubble unsent without disturbing its place', () => {
	const thread = unsentThread()
	expect(thread.messages).toMatchObject([{ role: 'user', messageId: 'live:1', unsent: true }])
	expect(thread.timeline.filter((entry) => entry.kind === 'message')).toHaveLength(1)
})

it('says inside the bubble that it was not sent, with Send again, and no Try again', () => {
	const thread = unsentThread()
	const html = renderToStaticMarkup(
		createElement(Transcript, {
			thread,
			renderUnsentAction: () => createElement('span', { 'aria-label': 'Send again' }),
		}),
	)
	expect(html).toContain('message user unsent')
	expect(html).toContain('Not sent')
	expect(html).toContain('aria-label="Send again"')
	// The row is the bubble's last child: its own closing, then the bubble's.
	expect(html.indexOf('unsent-row')).toBeGreaterThan(html.indexOf('message-bubble'))
	expect(html).toContain('Not sent</span><span aria-label="Send again"></span></div></div>')
	expect(html).toContain(NOT_SENT)
	expect(html).not.toMatch(/Try again|Your message is saved|aria-label="Retry"/)
})

it('says a message is saved only when something can repeat it', () => {
	const failure = describeFailure('ERR_UNEXPECTED_STATE in the engine loop')
	expect(failure.text).toMatch(/Your message is saved/)
	// With no saved turn and no retry, the card keeps neither the claim nor the instruction.
	const html = renderToStaticMarkup(createElement(TurnRecovery, { failures: [failure] }))
	expect(html).not.toMatch(/Your message is saved|Try again/)
	expect(html).toContain('Something went wrong and this reply could not finish.')
	// With a saved failed turn behind it, the claim and Try again stay.
	const kept = renderToStaticMarkup(
		createElement(TurnRecovery, {
			failures: [failure],
			retrySavedMessage: true,
			onRetry: () => {},
		}),
	)
	expect(kept).toContain('Your message is saved')
	expect(kept).toContain('aria-label="Try again"')
	expect(withoutSavedClaim(failure).actions).not.toContain('try-again')
})

it('removes the unsent copy when the same text is sent again, and keeps others out of the count', () => {
	let thread = unsentThread()
	thread = applyEvent(thread, {
		kind: 'prompt',
		sessionId: 's',
		prompt: 'Please rename the folder',
		messageId: 'live:2',
	})
	expect(thread.messages).toMatchObject([{ role: 'user', messageId: 'live:2' }])
	expect(thread.messages[0]?.unsent).toBeUndefined()
	expect(thread.timeline.filter((entry) => entry.kind === 'message')).toHaveLength(1)
})
