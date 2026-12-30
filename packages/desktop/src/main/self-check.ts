/** True for the argument list of a health check: the app prints its answer and exits before any window. */
export const isSelfCheck = (argv: readonly string[]): boolean => argv.includes('--self-check')
