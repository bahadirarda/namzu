/**
 * Where the config file keeps the two screen models of `decision` mode.
 *
 * An older Namzu that shares the folder refuses a `computerUse` key it does not know and does not
 * start, and lets an unknown top-level key pass. So the settings keep their names,
 * `computerUse.fastModel` and `computerUse.reasoningModel`, and are saved beside the section.
 * Both places are read; where one file has both, the one written here wins.
 */
export const STORED_COMPUTER_MODELS_KEY = 'computerUseModels'

/** The key under `computerUseModels` for each of the two `computerUse` keys. */
export const STORED_COMPUTER_MODEL_NAMES = {
	fastModel: 'fast',
	reasoningModel: 'reasoning',
} as const

/** Where a setting is saved when that is not under its own name. */
export function storedSettingPath(setting: string): string[] | undefined {
	const [section, key] = setting.split('.')
	if (section !== 'computerUse' || (key !== 'fastModel' && key !== 'reasoningModel'))
		return undefined
	return [STORED_COMPUTER_MODELS_KEY, STORED_COMPUTER_MODEL_NAMES[key]]
}
