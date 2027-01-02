/**
 * The `computer_use` tool. Its definition and the code behind it are large and screen control is off
 * until a person turns it on, so a session imports this file when it builds the tool, not at the
 * start. What a start asks about screen control (the tool's name, which providers can drive it, which
 * apps may be touched) does not need the tool and stays imported from the SDK as usual.
 */
export { createComputerUseTool } from '@namzu/sdk'
