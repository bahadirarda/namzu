import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import type { LocalLibraryModel } from '../shared/model-library.js'

interface LibraryService {
	models(): Promise<LocalLibraryModel[]>
	install(id: string): Promise<unknown>
	uninstall(id: string): Promise<unknown>
	cancelInstall(): unknown
	select(id: string, language: string): Promise<unknown>
}

/** Only main-process catalogue IDs cross the download boundary. No user-provided file or URL. */
export class ModelLibrary {
	constructor(
		private readonly input: LibraryService,
		private readonly output: LibraryService,
	) {}

	private service(group: unknown) {
		if (group === 'stt') return this.input
		if (group === 'tts') return this.output
		throw new ExpectedHostAnswer('Choose a speech library.')
	}

	models(group: unknown) {
		return this.service(group).models()
	}

	async act(group: unknown, action: unknown): Promise<void> {
		const service = this.service(group)
		if (!action || typeof action !== 'object' || !('kind' in action))
			throw new ExpectedHostAnswer('Choose a model action.')
		if (action.kind === 'cancel') {
			await service.cancelInstall()
			return
		}
		const id = 'id' in action ? action.id : undefined
		const model =
			typeof id === 'string' && id.length <= 180
				? (await service.models()).find((row) => row.id === id)
				: undefined
		if (!model) throw new ExpectedHostAnswer('This model is unavailable. Refresh the library.')
		switch (action.kind) {
			case 'install':
				if (model.installation === 'ready') return
				await service.install(model.id)
				return
			case 'remove':
				await service.uninstall(model.id)
				return
			case 'select': {
				const language = 'language' in action ? action.language : undefined
				if (typeof language !== 'string' || !model.languages.includes(language))
					throw new ExpectedHostAnswer('Choose a supported language.')
				if (model.installation !== 'ready')
					throw new ExpectedHostAnswer('Download this model first.')
				await service.select(model.id, language)
				return
			}
			default:
				throw new ExpectedHostAnswer('Choose a model action.')
		}
	}
}
