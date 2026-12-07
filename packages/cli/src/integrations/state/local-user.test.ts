import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateTenantId } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import { localUserActor } from './local-user.js'

const home = () => mkdtempSync(join(tmpdir(), 'namzu-local-user-'))

describe('the person at this machine, to the journal', () => {
	it('mints one random id and gives the same one every time', () => {
		const dir = home()
		const tenant = generateTenantId()
		const first = localUserActor(dir, tenant)
		expect(first).toMatchObject({ kind: 'user', tenantId: tenant })
		expect(first?.userId).toMatch(/^[0-9a-f-]{36}$/)
		expect(localUserActor(dir, tenant)?.userId).toBe(first?.userId)
		expect(JSON.parse(readFileSync(join(dir, 'user.json'), 'utf8'))).toEqual({
			userId: first?.userId,
		})
	})

	it('is not the same id on two installations, and says nothing about the account', () => {
		const a = localUserActor(home(), generateTenantId())
		const b = localUserActor(home(), generateTenantId())
		expect(a?.userId).not.toBe(b?.userId)
		expect(JSON.stringify(a)).not.toContain(process.env.USER ?? 'no-such-user')
	})

	it('reads a display name written beside the id, trimmed, and none otherwise', () => {
		const dir = home()
		const tenant = generateTenantId()
		const minted = localUserActor(dir, tenant)
		expect(minted).not.toHaveProperty('displayName')
		writeFileSync(
			join(dir, 'user.json'),
			JSON.stringify({ userId: minted?.userId, displayName: '  Ada  ' }),
		)
		expect(localUserActor(dir, tenant)).toMatchObject({
			userId: minted?.userId,
			displayName: 'Ada',
		})
	})

	it('answers nothing, rather than failing, when the home cannot hold the file', () => {
		const dir = home()
		writeFileSync(join(dir, 'blocker'), 'x')
		expect(localUserActor(join(dir, 'blocker', 'inside'), generateTenantId())).toBeUndefined()
	})
})
