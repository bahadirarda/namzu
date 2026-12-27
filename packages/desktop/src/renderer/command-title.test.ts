import { describe, expect, it } from 'vitest'

import { commandTitle, gitResultTitle, inflectCommandTitle } from './command-title.js'

describe('a command description in the tense of its row', () => {
	it('says what is happening while it runs and what happened once it ran', () => {
		expect(inflectCommandTitle('Run the tests', 'running')).toBe('Running the tests')
		expect(inflectCommandTitle('Run the tests', 'done')).toBe('Ran the tests')
		expect(inflectCommandTitle('Show working tree status', 'done')).toBe(
			'Showed working tree status',
		)
		expect(inflectCommandTitle('Install package dependencies', 'running')).toBe(
			'Installing package dependencies',
		)
		expect(inflectCommandTitle('Locate the repository root', 'done')).toBe(
			'Located the repository root',
		)
	})

	it('spells the irregular and doubling verbs', () => {
		expect(inflectCommandTitle('Find package b', 'done')).toBe('Found package b')
		expect(inflectCommandTitle('Write the report', 'done')).toBe('Wrote the report')
		expect(inflectCommandTitle('Stop the server', 'running')).toBe('Stopping the server')
		expect(inflectCommandTitle('Stop the server', 'done')).toBe('Stopped the server')
		expect(inflectCommandTitle('Set the flag', 'running')).toBe('Setting the flag')
		expect(inflectCommandTitle('Fix the typo', 'done')).toBe('Fixed the typo')
		expect(inflectCommandTitle('Probe the port', 'running')).toBe('Probing the port')
	})

	it('inflects a second verb after "and" unless a clause follows', () => {
		expect(inflectCommandTitle('Run the tests and fix failures', 'done')).toBe(
			'Ran the tests and fixed failures',
		)
		expect(inflectCommandTitle('Build the app and test fails', 'done')).toBe(
			'Built the app and test fails',
		)
		expect(inflectCommandTitle('Count lines and show totals', 'running')).toBe(
			'Counting lines and showing totals',
		)
	})

	it('leaves a noun-or-verb word after "and" alone unless a determiner follows', () => {
		expect(inflectCommandTitle('List source and test files', 'done')).toBe(
			'Listed source and test files',
		)
		expect(inflectCommandTitle('List the files and test the build', 'done')).toBe(
			'Listed the files and tested the build',
		)
		expect(inflectCommandTitle('List files and read package.json', 'running')).toBe(
			'Listing files and reading package.json',
		)
		expect(inflectCommandTitle('Read the manifest', 'done')).toBe('Read the manifest')
	})

	it('leaves as written a first word that is not a listed verb, and a noun use', () => {
		expect(inflectCommandTitle('Syntax-check the package', 'done')).toBe('Syntax-check the package')
		expect(inflectCommandTitle('List of failing tests', 'done')).toBe('List of failing tests')
		expect(inflectCommandTitle('', 'done')).toBe('')
		expect(inflectCommandTitle('Run the tests', 'infinitive')).toBe('Run the tests')
	})

	it('keeps the capital of the first word and a lower-case start', () => {
		expect(inflectCommandTitle('run the tests', 'done')).toBe('ran the tests')
	})

	it('inflects a Turkish description whose verb is last, with its vowel harmony', () => {
		expect(inflectCommandTitle('Testleri çalıştır', 'running')).toBe('Testleri çalıştırıyor')
		expect(inflectCommandTitle('Testleri çalıştır', 'done')).toBe('Testleri çalıştırdı')
		expect(inflectCommandTitle('Paketleri listele', 'running')).toBe('Paketleri listeliyor')
		expect(inflectCommandTitle('Paketleri listele', 'done')).toBe('Paketleri listeledi')
		expect(inflectCommandTitle('Dosyayı kopyala', 'running')).toBe('Dosyayı kopyalıyor')
		expect(inflectCommandTitle('Bağımlılıkları yükle', 'running')).toBe('Bağımlılıkları yüklüyor')
		expect(inflectCommandTitle('Sunucuyu durdur', 'done')).toBe('Sunucuyu durdurdu')
		expect(inflectCommandTitle('Hataları düzelt', 'done')).toBe('Hataları düzeltti')
		expect(inflectCommandTitle('Sonucu ölç', 'running')).toBe('Sonucu ölçüyor')
	})

	it('leaves a Turkish description without a known verb, or the bare verb, as written', () => {
		expect(inflectCommandTitle('Testlerin durumu', 'done')).toBe('Testlerin durumu')
		expect(inflectCommandTitle('çalıştır', 'done')).toBe('çalıştır')
	})

	it('spells verbs that double their last letter and leaves noun phrases and mixed clauses sensible', () => {
		expect(inflectCommandTitle('Format the disk', 'done')).toBe('Formatted the disk')
		expect(inflectCommandTitle('Debug the server', 'running')).toBe('Debugging the server')
		expect(inflectCommandTitle('Tag the release', 'done')).toBe('Tagged the release')
		expect(inflectCommandTitle('Test results summary', 'done')).toBe('Test results summary')
		expect(inflectCommandTitle('Stop the server then start it', 'running')).toBe(
			'Stopping the server then starting it',
		)
	})

	it('passes control characters and odd text through untouched', () => {
		expect(inflectCommandTitle('Run\u001b[31m the tests', 'done')).toBe('Run\u001b[31m the tests')
		expect(inflectCommandTitle('   ', 'running')).toBe('   ')
		expect(inflectCommandTitle('Ran the tests', 'done')).toBe('Ran the tests')
	})

	it('says where the verb is: the first word in English, the last word in Turkish, none when unknown', () => {
		const spanOf = (text: string, tense: 'running' | 'done' | 'infinitive') => {
			const title = commandTitle(text, tense)
			return title.verb ? title.text.slice(title.verb.start, title.verb.end) : null
		}
		expect(spanOf('Run the tests', 'done')).toBe('Ran')
		expect(spanOf('Run the tests', 'running')).toBe('Running')
		expect(spanOf('Count lines and show totals', 'done')).toBe('Counted')
		expect(spanOf('Testleri çalıştır', 'done')).toBe('çalıştırdı')
		expect(spanOf('Testleri çalıştır', 'running')).toBe('çalıştırıyor')
		expect(spanOf('Syntax-check the package a source file', 'done')).toBeNull()
		expect(spanOf('Test results summary', 'done')).toBeNull()
		expect(spanOf('Testlerin durumu', 'done')).toBeNull()
		expect(spanOf('', 'done')).toBeNull()
	})

	it('still finds the verb when the order stays as written', () => {
		const english = commandTitle('Run the tests', 'infinitive')
		expect(english).toEqual({ text: 'Run the tests', verb: { start: 0, end: 3 } })
		const turkish = commandTitle('Testleri çalıştır', 'infinitive')
		expect(turkish).toEqual({ text: 'Testleri çalıştır', verb: { start: 9, end: 17 } })
		expect(commandTitle('Syntax-check it', 'infinitive')).toEqual({
			text: 'Syntax-check it',
			verb: null,
		})
	})
})

// A person who reads "Pushed" closes the lid. The words are given only where the command did it.
describe('what git did, in the words of a finished command', () => {
	it('says committed, amended, pushed and opened for commands that do so', () => {
		expect(gitResultTitle('git commit -m "Fix the sum"')).toBe('Committed')
		expect(gitResultTitle('git add a.ts && git commit -m x && git push')).toBe(
			'Committed and pushed',
		)
		expect(gitResultTitle('git commit --amend --no-edit')).toBe('Amended a commit')
		expect(gitResultTitle('git -C packages/a push origin main')).toBe('Pushed')
		expect(gitResultTitle('gh pr create --fill')).toBe('Created a pull request')
	})

	it('says nothing of the kind for a preview, a form, a comment or anything it cannot prove', () => {
		for (const command of [
			'git push --dry-run',
			'git push -n',
			'git push "--dry-run"',
			'git commit --short',
			'git cherry-pick --abort',
			'gh pr create --web',
			'git push | tail -1',
			'git push; true',
			'git push || true',
			'git push &',
			'echo done # git push',
			'echo "git push"',
		])
			expect(gitResultTitle(command), command).toBeUndefined()
	})
})
