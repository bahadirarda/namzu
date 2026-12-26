---
'@namzu/sdk': major
---

A connector (MCP) tool now receives only the arguments the model sent. A `default` the server declares in its input schema is still shown to the model, but is no longer written into the call: until now an argument the model left out arrived as `false`, `""` or whatever the schema named, which some servers read as an instruction to clear or archive something.

Two things change for a host that uses `mcpToolset` or `mcpToolToToolDefinition`:

- `execute` and hooks see no key for an omitted argument. Apply the default in the server, or read it from the tool's schema.
- A property the server lists in `required` and also gives a `default` is now shown as required, and a call without it is refused like any other missing required argument. Until now it was shown as optional and filled.

`mcpJsonSchemaToZod` is unchanged and still fills defaults, for hosts that build their own tools from a JSON Schema.
