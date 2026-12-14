# Octopet: Local AI Friend

**Octopet: Local AI Friend** is a Chrome extension featuring an autonomous, procedural octopus companion powered by a **100% local ONNX neural network** running directly inside your browser via WebAssembly.

## Features
- **100% Local AI Inference**: Runs `models/pet_brain_v3.onnx` inside an offscreen document using ONNX Runtime Web (`lib/ort/`). No cloud APIs, no external servers, no telemetry.
- **Procedural Tentacle Physics & Expressions**: 8 animated tentacles, breathing mantle, tracking eyes, moods, and mimicry camouflage (`body.js`).
- **Interactive Page Sandbox**: Perceives page elements (buttons, headings, images, videos, code blocks) locally to explore, hide, play, hoard, and rest without modifying your data.
- **Persistent State**: Remembers affinities, vocabulary, and preferences locally using `chrome.storage`.

## Installation (Developer Mode)
1. Clone or download this repository (or extract the release `.zip`).
2. Open `chrome://extensions` in Google Chrome.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the extension directory.

## Privacy
All neural network inference and page perception run strictly locally in your browser. See [PRIVACY.md](PRIVACY.md) for full details.

## License
MIT License — see [LICENSE](LICENSE).
