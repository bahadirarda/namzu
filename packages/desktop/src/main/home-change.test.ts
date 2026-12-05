import { describe, expect, it } from 'vitest'
import { homeChange, homeChangeText } from './home-change.js'

describe('the folder Namzu keeps its files in, changed under a running app', () => {
	it('is silent while the account and the running app agree, however the path is written', () => {
		expect(homeChange(undefined, '')).toBeUndefined()
		expect(
			homeChange(
				'C:\\Users\\ahmet\\AppData\\Local\\NamzuHome',
				'c:\\users\\ahmet\\appdata\\local\\namzuhome\\',
			),
		).toBeUndefined()
	})
	it('names the new folder and says to restart', () => {
		const change = homeChange(undefined, 'C:\\Users\\ahmet\\AppData\\Local\\NamzuHome')
		expect(change).toBeDefined()
		const text = homeChangeText(change as NonNullable<typeof change>)
		expect(text).toContain('C:\\Users\\ahmet\\AppData\\Local\\NamzuHome')
		expect(text).toContain('Restart Namzu')
	})
	it('says so when the setting was removed', () => {
		const change = homeChange('D:\\namzu', '')
		expect(homeChangeText(change as NonNullable<typeof change>)).toContain('D:\\namzu')
	})
})
