import { run } from './common.js'
import { main } from './sheet.js'

await run(() => main(process.argv.slice(2)))
