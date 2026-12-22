---
'@namzu/computer-use': patch
---

On macOS, cancelling a computer step now stops it in the helper too. Before, a stopped reply that was typing a long text into a captured window went on typing it to the end; a click, drag, scroll or key that had not gone out yet could also still be sent.
