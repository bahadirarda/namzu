import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import type { NetworkInterfaceInfo } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { removeTempDir } from '../__fixtures__/temp-dir.js'
import { createManualClock } from './clock.js'
import { createDiscoveryHub } from './discovery.js'
import {
	type NetworkHost,
	type NetworkService,
	type NetworkServiceOptions,
	createNamzuNetwork,
} from './service.js'

const homes: string[] = []
const services: NetworkService[] = []
afterEach(async () => {
	for (const s of services.splice(0)) await s.close()
	for (const h of homes.splice(0)) removeTempDir(h)
})

const loopback = (): NodeJS.Dict<NetworkInterfaceInfo[]> => ({
	lo: [
		{
			address: '127.0.0.1',
			netmask: '255.0.0.0',
			family: 'IPv4',
			mac: '00:00:00:00:00:00',
			internal: true,
			cidr: '127.0.0.1/8',
		},
	],
})

const host: NetworkHost = {
	listLocalSessions: () => [],
	async deliverLocal() {
		return { status: 'queued' }
	},
	setLocalRole: () => false,
}

async function start(home: string, extra: Partial<NetworkServiceOptions> = {}) {
	const world = { hub: createDiscoveryHub(), clock: createManualClock() }
	const svc = createNamzuNetwork({
		home,
		host,
		interactive: true,
		discovery: world.hub.create(),
		clock: world.clock,
		interfaces: loopback,
		allowLoopback: true,
		listenPort: 0,
		networkIdentity: async () => undefined,
		...extra,
	})
	services.push(svc)
	await svc.start()
	return svc
}

function newHome(): string {
	const home = mkdtempSync(join(tmpdir(), 'namzu-net-name-'))
	homes.push(home)
	return home
}

describe('the name a machine goes by', () => {
	it('is made up, not the host name, and the host name is not written anywhere', async () => {
		const home = newHome()
		const svc = await start(home, { hostname: 'jane-laptop.local' })
		const name = svc.identity()?.name ?? ''
		expect(name).toMatch(/^[a-z]+-[a-z]+$/)
		expect(name).not.toContain('jane')
		expect(readFileSync(join(home, 'network', 'machine.json'), 'utf8')).not.toContain('jane')
	})

	it('is kept across restarts, and the machine id stays the same', async () => {
		const home = newHome()
		const first = await start(home)
		const before = first.identity()
		await first.close()
		const second = await start(home)
		expect(second.identity()).toEqual(before)
	})

	it('a name the person typed wins, and is kept when it is not given again', async () => {
		const home = newHome()
		const first = await start(home, { machineName: 'studio' })
		expect(first.identity()?.name).toBe('studio')
		await first.close()
		const second = await start(home)
		expect(second.identity()?.name).toBe('studio')
	})

	it('a name saved from the host name before is replaced; a name the person set is kept', async () => {
		const legacy = newHome()
		const first = await start(legacy, { hostname: 'jane-laptop' })
		const id = first.identity()?.machineId
		await first.close()
		const file = join(legacy, 'network', 'machine.json')
		const saved = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
		writeFileSync(file, JSON.stringify({ ...saved, name: 'jane-laptop' }))
		const migrated = await start(legacy, { hostname: 'jane-laptop.local' })
		expect(migrated.identity()?.name).toMatch(/^[a-z]+-[a-z]+$/)
		expect(migrated.identity()?.name).not.toContain('jane')
		// the id peers know this machine by does not change with its name
		expect(migrated.identity()?.machineId).toBe(id)

		const chosen = newHome()
		const second = await start(chosen, { hostname: 'jane-laptop' })
		await second.close()
		const chosenFile = join(chosen, 'network', 'machine.json')
		const chosenSaved = JSON.parse(readFileSync(chosenFile, 'utf8')) as Record<string, unknown>
		mkdirSync(join(chosen, 'network'), { recursive: true })
		writeFileSync(chosenFile, JSON.stringify({ ...chosenSaved, name: 'my-desk' }))
		const kept = await start(chosen, { hostname: 'jane-laptop' })
		expect(kept.identity()?.name).toBe('my-desk')
	})
})
