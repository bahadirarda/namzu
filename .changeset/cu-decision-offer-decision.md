---
'@namzu/decision': minor
---

`MachineProfile` also carries `appleSiliconGb`, `otherGpu`, `ramGb`, `freeDiskGb` and `cpuThreads` (all optional; an unknown fact never blocks a model), and `recommendLocalModels` uses them: Apple silicon with 16 GB or more gets Kev 4B, a computer with under 8 GB of memory or too little free disk gets no download and the API advised (`noLocal: true`, empty `ids`). Callers that pass only `gpuGb` and `runtimes` get the same answers as before.
