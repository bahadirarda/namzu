---
'@namzu/cli': minor
---

The command rule in a permission question can be changed before you accept it. When the card offers "Yes, and don't ask again for … commands" with one command rule, move onto that answer and the rule becomes a text field, already holding the suggested words: change `pnpm run build *` to `pnpm run *`, press Enter, and every `pnpm run` command runs without a question. What is saved to `.namzu/settings.local.json` is exactly what you wrote. A field left empty approves this one call and remembers nothing. Deny rules, ask rules and the check for dangerous commands still decide first.

While that answer is selected the letter and number keys type into the field, so `y`, `n` and `d` do not answer or open the input there; Enter accepts, Esc refuses, and the arrows move to the other answers. A question that names several commands, a site or a tool is answered as before.
