---
"@namzu/desktop": patch
---

When a project's automatic settings changed while its engine slept, Namzu asks you to trust the folder again as soon as the engine wakes, and once more for every later change. Before, messages were refused while the folder still looked trusted, and a second change of the same setting was not asked about.
