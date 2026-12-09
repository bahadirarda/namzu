import { describe, expect, it } from 'vitest'

import {
	M365_ADMIN_CONSENT_TEXT,
	M365_BLOCKED_TEXT,
	M365_CANCELLED_TEXT,
	M365_EXPIRED_TEXT,
	M365_GENERIC_REFUSAL_TEXT,
	M365_MFA_TEXT,
	M365_PERSONAL_ACCOUNT_TEXT,
	plainRefusal,
} from './errors.js'

describe('plain refusals', () => {
	it('chooses the sentence from the code Microsoft sent, never repeating its description', () => {
		expect(plainRefusal('x', 'AADSTS50020: user ada@contoso not in tenant')).toBe(
			M365_PERSONAL_ACCOUNT_TEXT,
		)
		expect(plainRefusal('access_denied', 'AADSTS65004: declined')).toBe(M365_CANCELLED_TEXT)
		expect(plainRefusal('x', 'AADSTS65001: consent')).toBe(M365_ADMIN_CONSENT_TEXT)
		expect(plainRefusal('x', 'AADSTS53003: blocked')).toBe(M365_BLOCKED_TEXT)
		expect(plainRefusal('x', 'AADSTS50076: mfa')).toBe(M365_MFA_TEXT)
		expect(plainRefusal('invalid_grant', undefined, [700082])).toBe(M365_EXPIRED_TEXT)
	})

	it('falls back on the error name, then on one generic sentence', () => {
		expect(plainRefusal('access_denied', undefined)).toBe(M365_CANCELLED_TEXT)
		expect(plainRefusal('invalid_grant', undefined)).toBe(M365_EXPIRED_TEXT)
		const generic = plainRefusal('server_error', 'AADSTS9999999 trace id 1234 ada@contoso')
		expect(generic).toBe(M365_GENERIC_REFUSAL_TEXT)
		expect(generic).not.toMatch(/ada@|1234|AADSTS/)
	})
})
