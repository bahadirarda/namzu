import { run } from './common.js'
import { main } from './word.js'

await run(() => main(process.argv.slice(2)))
