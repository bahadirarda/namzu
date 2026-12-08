import { describe, expect, it } from 'vitest'
import {
	conversationFilesId,
	conversationOfFilesId,
	scratchLabelled,
	splitScratchPath,
	withScratchLabel,
} from './conversation-files.js'

const WIN =
	'C:\\Users\\Ada\\.namzu\\projects\\chats\\019a\\scratch-2026-12-08-1a2b3c\\Ornek_Satis_Kar_Zarar.xlsx'
const POSIX = '/home/ada/.namzu/projects/chats/019a/scratch-2026-12-08-1a2b3c/out/report.xlsx'

describe('a conversation with no project', () => {
	it('splits a path in its own folder into the folder and what is below it', () => {
		expect(splitScratchPath(WIN)?.relative).toBe('Ornek_Satis_Kar_Zarar.xlsx')
		expect(splitScratchPath(POSIX)).toEqual({
			folder: '/home/ada/.namzu/projects/chats/019a/scratch-2026-12-08-1a2b3c',
			relative: 'out/report.xlsx',
		})
		expect(splitScratchPath('/home/ada/project/report.xlsx')).toBeUndefined()
	})

	it('writes the folder as scratch', () => {
		expect(scratchLabelled(WIN)).toBe('scratch/Ornek_Satis_Kar_Zarar.xlsx')
		expect(scratchLabelled('/tmp/x.txt')).toBe('/tmp/x.txt')
	})

	it('shortens the folder and the variable inside a command, and nothing else', () => {
		expect(withScratchLabel('python "$NAMZU_SCRATCH/satis_kontrol.py"')).toBe(
			'python "scratch/satis_kontrol.py"',
		)
		expect(withScratchLabel(`python ${POSIX}`)).toBe('python scratch/out/report.xlsx')
		expect(withScratchLabel('ls -la ./data')).toBe('ls -la ./data')
	})

	it('names the conversation in the Files calls', () => {
		expect(conversationOfFilesId(conversationFilesId('abc'))).toBe('abc')
		expect(conversationOfFilesId('a-project-id')).toBeUndefined()
		expect(conversationOfFilesId('conversation:')).toBeUndefined()
	})
})
