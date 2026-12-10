import { expect, it } from 'vitest'
import { OVERVIEW_PANEL_MIN_WIDTH, overviewPanelFits } from './project-chat-layout.js'

it('opens the project panel by itself only where it sits beside the chat', () => {
	expect(overviewPanelFits(1280)).toBe(true)
	expect(OVERVIEW_PANEL_MIN_WIDTH).toBe(880)
	// A 900 px window with the sidebar open leaves a workspace of about 610 px: a card over the chat.
	expect(overviewPanelFits(612)).toBe(false)
	expect(overviewPanelFits(OVERVIEW_PANEL_MIN_WIDTH)).toBe(true)
	expect(overviewPanelFits(OVERVIEW_PANEL_MIN_WIDTH - 1)).toBe(false)
	expect(overviewPanelFits(760)).toBe(false)
})
