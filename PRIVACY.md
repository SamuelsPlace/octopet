# Privacy Policy for Octopet: Local AI Friend

**Effective Date:** December 14, 2026

**Octopet: Local AI Friend** ("Octopet", "the Extension") is a browser companion powered by a local neural network. Your privacy is central to how Octopet is built: the extension operates locally on your device without external servers, cloud AI APIs, or user tracking.

## 1. Data Collection and Transmission
Octopet does **not** collect, transmit, share, or sell any personal information, browsing history, keystrokes, cookies, authentication credentials, or analytics/telemetry data. All computation happens inside your browser.

## 2. Local AI Processing (ONNX Runtime)
Octopet uses a bundled ONNX model (`pet_brain_v3.onnx`) and a local WebAssembly runtime to drive the pet's behavior.
* **In-Memory Page Analysis:** To let the pet navigate around page elements, hide behind blocks, or react to your cursor, Octopet reads basic layout geometry and general element types (such as buttons, images, or text containers) within the active tab.
* **No Persistence or Upload:** This layout information is processed transiently in your browser's local memory (RAM) for real-time animation and behavior decisions. It is not logged, saved to disk, or sent over the network.

## 3. Local Browser Storage (`chrome.storage`)
Octopet uses Chrome's built-in `chrome.storage.local` API solely to remember your preferences on your own device:
* Selected pet temperament/character and visual accessory;
* Vision vector (X-Ray) display toggle;
* List of websites where you chose to pause or disable Octopet;
* Local pet state and learned element preferences.

You can erase the pet's learned memory at any time using the reset option in the extension popup, or remove all stored data by uninstalling the extension.

## 4. Third-Party Services and External Requests
Octopet does not include third-party analytics SDKs, advertising networks, external CDNs, or remote code execution. All scripts, styles, WebAssembly binaries, and model weights are packaged locally inside the extension archive.

## 5. Browser Permissions
* **Site Access (`<all_urls>`):** Required solely to render the pet overlay on web pages you visit (except domains you disable) and to read local element positions so the pet can interact with the page layout.
* **`storage`:** Required to save your settings, per-site disable list, and the pet's local state across browser sessions.

## 6. Updates and Contact
If this Privacy Policy is updated in future versions of Octopet, the revised version and effective date will be published in this repository. For questions or privacy inquiries, please open an issue on GitHub:
https://github.com/TellHey/octopet/issues
