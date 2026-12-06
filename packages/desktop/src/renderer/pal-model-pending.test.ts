import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ModelPicker } from './model-picker.js'
import { palModelPending } from './pals-page.js'

it('waits only while a new Pal reads its first model and nothing names one', () => {
	expect(palModelPending(true, '')).toBe(true)
	expect(palModelPending(true, 'sample-model')).toBe(false)
	expect(palModelPending(false, '')).toBe(false)
})

it('shows a quiet bar in the picker, never a blank or a prompt, while that read is under way', () => {
	const providers = {
		available: [{ id: 'sample', label: 'Sample', defaultModel: '' }],
		selected: null,
	}
	const html = renderToStaticMarkup(
		createElement(ModelPicker, {
			providers,
			choice: { provider: 'sample', model: '' },
			disabled: false,
			projectId: 'pal-profile',
			onChange: vi.fn(),
			pending: palModelPending(true, ''),
		}),
	)
	expect(html).toContain('model-picker-trigger-skeleton')
	expect(html).not.toContain('Select model')
})
