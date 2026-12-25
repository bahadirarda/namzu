import { expect, it, vi } from 'vitest'
import { computerUseSetup } from './computer-use-launcher.js'

it('opens the exact Settings row unless Computer Use is enabled in the current project', async () => {
	const path = 'computerUse.enabled'
	const target = { section: 'computer-use', focusId: 'cfg-computerUse-enabled' } as const
	const view = { file: '/config', descriptors: [] }
	const read = vi
		.fn()
		.mockResolvedValueOnce({ ...view, settings: [] })
		.mockResolvedValueOnce({ ...view, settings: [{ path, set: true, value: true }] })
		.mockResolvedValueOnce({
			...view,
			settings: [{ path, set: true, value: true, layer: 'managed', effective: false }],
		})
		.mockResolvedValueOnce({
			...view,
			settings: [{ path, set: false, layer: 'project', effective: true }],
		})
		.mockRejectedValueOnce(new Error('offline'))
	expect(await computerUseSetup(read, 'p')).toEqual(target)
	expect(read).toHaveBeenCalledWith('p')
	expect(await computerUseSetup(read, 'p')).toBeUndefined()
	expect(await computerUseSetup(read, 'p')).toEqual(target)
	expect(await computerUseSetup(read, 'p')).toBeUndefined()
	expect(await computerUseSetup(read, 'p')).toEqual(target)
})
