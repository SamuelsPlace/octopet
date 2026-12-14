# Privacy Policy — Octopet: Local AI Friend

**Effective Date:** December 15, 2026

**Octopet: Local AI Friend** is designed with privacy as a core principle.

## 1. 100% Local Processing
- All AI decision-making and neural network inference (`models/pet_brain_v3.onnx` via ONNX Runtime Web) execute **entirely locally** inside your browser.
- Page element perception (such as detecting layout positions and element types for the octopus to interact with) happens strictly in memory on the active page and is never transmitted anywhere.

## 2. No Data Collection or External Servers
- We do **not** collect, store, sell, or transmit any personal data, browsing history, page contents, keystrokes, or analytics.
- The extension makes **zero** network requests to external servers, telemetry endpoints, or third-party APIs.

## 3. Local Browser Storage
- Extension preferences (such as visual preset, accessory selection, and per-host disable toggles) and local pet memory (affinities and learned vocabulary) are stored exclusively on your device via Chrome's built-in `chrome.storage.local` and `chrome.storage.session` APIs.
- You can clear this data at any time by removing the extension or clearing extension storage in Chrome.

## 4. Permissions
- `tabs`, `scripting`, `host_permissions`: Used solely to render and update the octopus companion on web pages you visit and let it move between open tabs.
- `offscreen`: Used to host the local WebAssembly ONNX Runtime Web session cleanly in the background.
- `storage`, `alarms`: Used to save local preferences and manage periodic wandering/idle timers.
