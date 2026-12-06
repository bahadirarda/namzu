import { describe, expect, it } from 'vitest'
import { createFolderPicker } from './folder-picker.js'

function rig(result: { canceled: boolean; filePaths: string[] }) {
	const calls: string[] = []
	const events: Array<{ event: string; context: Record<string, unknown> }> = []
	let clock = 0
	const picker = createFolderPicker<string>({
		showOpenDialog: async (_window, options) => {
			calls.push(`dialog:${options.defaultPath ?? ''}`)
			clock += 700
			return result
		},
		record: (event, context) => events.push({ event, context: { ...context } }),
		documents: () => {
			calls.push('documents')
			clock += 3
			return '/home/me/Documents'
		},
		now: () => clock,
	})
	return { picker, calls, events }
}

describe('folder picker', () => {
	it('opens the dialog straight after reading only the start folder', async () => {
		const { picker, calls } = rig({ canceled: false, filePaths: ['/work/app'] })
		await picker.choose('w', { title: 't', kind: 'project' })
		expect(calls).toEqual(['documents', 'dialog:/home/me/Documents'])
	})

	it('starts where the person chose last time, never asking the disk', async () => {
		const { picker, calls } = rig({ canceled: false, filePaths: ['/work/app'] })
		await picker.choose('w', { title: 't', kind: 'project' })
		calls.length = 0
		await picker.choose('w', { title: 't', kind: 'project' })
		expect(calls).toEqual(['dialog:/work'])
	})

	it('records the time before the dialog and in it', async () => {
		const { picker, events } = rig({ canceled: false, filePaths: ['/work/app'] })
		expect(await picker.choose('w', { title: 't', kind: 'new-project' })).toBe('/work/app')
		expect(events).toEqual([
			{
				event: 'folder_picker_opened',
				context: { operation: 'folder.new-project', beforeDialogMs: 3, dialogMs: 700, count: 1 },
			},
		])
	})

	it('answers nothing when the person cancels, and remembers no folder', async () => {
		const { picker, calls, events } = rig({ canceled: true, filePaths: [] })
		expect(await picker.choose('w', { title: 't', kind: 'locate' })).toBeUndefined()
		expect(events[0]?.context.count).toBe(0)
		calls.length = 0
		await picker.choose('w', { title: 't', kind: 'locate' })
		expect(calls).toEqual(['documents', 'dialog:/home/me/Documents'])
	})

	it('times what follows the choice', () => {
		const { picker, events } = rig({ canceled: true, filePaths: [] })
		const done = picker.ready('project')
		done()
		expect(events).toEqual([
			{ event: 'folder_picked_ready', context: { operation: 'folder.project', readyMs: 0 } },
		])
	})

	it('times the trust dialog and the project row under their own names', () => {
		const { picker, events } = rig({ canceled: true, filePaths: [] })
		picker.ready('locate', 'dialog')()
		picker.ready('new-project', 'row')()
		expect(events.map((item) => item.context.operation)).toEqual([
			'folder.locate.dialog',
			'folder.new-project.row',
		])
	})
})
