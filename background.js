// background.js — Single source of truth for the Octopus Pet

const DEFAULT_PET = {
  tabId: null,
  tabIndex: 0,
  state: 'гуляет',
  hunger: 0.4,
  moisture: 0.7,
  boredom: 0.3,
  trust: 0.1,
  fear: 0,
  hue: 12
};

let pet = { ...DEFAULT_PET };
let disabledHosts = new Set();
let showVision = true;
let hydratePromise = null;

function ensureHydrated() {
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const localRes = await chrome.storage.local.get(['disabledHosts', 'showVision']);
      if (Array.isArray(localRes.disabledHosts)) {
        disabledHosts = new Set(localRes.disabledHosts);
      }
      if (typeof localRes.showVision === 'boolean') {
        showVision = localRes.showVision;
      } else {
        showVision = true;
      }
    } catch {
      // Ignore storage errors
    }

    try {
      if (chrome.storage.session) {
        const sessionRes = await chrome.storage.session.get(['pet']);
        if (sessionRes && sessionRes.pet) {
          pet = { ...DEFAULT_PET, ...sessionRes.pet };
        }
      }
    } catch {
      // Ignore session storage errors
    }
  })();
  return hydratePromise;
}

function savePetSession() {
  if (!chrome.storage.session) return;
  chrome.storage.session.set({ pet: { ...pet } }).catch(() => {});
}

function saveDisabledHosts() {
  chrome.storage.local.set({ disabledHosts: Array.from(disabledHosts) }).catch(() => {});
}

function getHostname(url) {
  try {
    if (!url || !url.startsWith('http')) return null;
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function isTabAllowed(tab) {
  if (!tab || !tab.url) return false;
  if (!tab.url.startsWith('http://') && !tab.url.startsWith('https://')) return false;
  const host = getHostname(tab.url);
  return host ? !disabledHosts.has(host) : false;
}

function safeSendMessage(tabId, message) {
  if (tabId == null) return;
  chrome.tabs.sendMessage(tabId, message).catch(() => {
    // Tab might not have content script loaded (e.g. chrome:// or still loading)
  });
}

function getPetSnapshot() {
  return {
    state: pet.state,
    hunger: pet.hunger,
    moisture: pet.moisture,
    boredom: pet.boredom,
    trust: pet.trust,
    fear: pet.fear,
    hue: pet.hue
  };
}

const CONTENT_SCRIPTS = [
  'sensors.js',
  'world_rules.js',
  'onnx_brain.js',
  'world_actions.js',
  'brain.js',
  'body.js',
  'content.js'
];

let offscreenCreating = null;

async function ensureOffscreenDocument() {
  try {
    if (chrome.runtime.getContexts) {
      const contexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [chrome.runtime.getURL('offscreen.html')]
      });
      if (contexts.length > 0) return true;
    } else if (chrome.offscreen && chrome.offscreen.hasDocument) {
      if (await chrome.offscreen.hasDocument()) return true;
    }

    if (offscreenCreating) {
      await offscreenCreating;
      return true;
    }

    offscreenCreating = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['WORKERS'],
      justification: 'Run local ONNX Runtime Web inference for pet_brain_v2.onnx'
    });
    await offscreenCreating;
    return true;
  } catch (err) {
    console.warn('[OctopusPet] Offscreen creation failed:', err);
    return false;
  } finally {
    offscreenCreating = null;
  }
}

async function movePetToTab(newTab, entry = 'home') {
  if (!newTab || !isTabAllowed(newTab)) return false;
  const oldTabId = pet.tabId;
  const payload = {
    type: 'PET_ENTER',
    entry,
    petState: getPetSnapshot(),
    showVision
  };

  let entered = false;
  try {
    const res = await chrome.tabs.sendMessage(newTab.id, payload);
    entered = Boolean(res && res.ok);
  } catch {
    entered = false;
  }

  if (!entered) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: newTab.id },
        files: CONTENT_SCRIPTS
      });
      const res = await chrome.tabs.sendMessage(newTab.id, payload);
      entered = Boolean(res && res.ok);
    } catch {
      entered = false;
    }
  }

  if (!entered) return false;

  if (oldTabId !== null && oldTabId !== newTab.id) {
    safeSendMessage(oldTabId, { type: 'PET_LEAVE' });
  }
  pet.tabId = newTab.id;
  pet.tabIndex = newTab.index;
  savePetSession();
  return true;
}

// Tab activated: handle pet transition
chrome.tabs.onActivated.addListener(async (activeInfo) => {
  await ensureHydrated();
  try {
    const newTab = await chrome.tabs.get(activeInfo.tabId);
    if (!isTabAllowed(newTab)) return;

    if (pet.tabId === null) {
      await movePetToTab(newTab, 'home');
      return;
    }

    if (pet.tabId === newTab.id) return;

    // If sleeping, stay on the old tab
    if (pet.state === 'спит') return;

    const entry = newTab.index > pet.tabIndex ? 'left' : 'right';
    await movePetToTab(newTab, entry);
  } catch {
    // Ignore errors if tab disappeared
  }
});

// Tab closed: emergency appear on current active tab if pet was there
chrome.tabs.onRemoved.addListener(async (closedTabId) => {
  await ensureHydrated();
  if (pet.tabId !== closedTabId) return;

  pet.tabId = null;
  pet.trust = Math.max(0, pet.trust - 0.1);
  if (pet.state === 'спит') {
    pet.state = 'гуляет';
  }
  savePetSession();

  try {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (activeTab && isTabAllowed(activeTab)) {
      await movePetToTab(activeTab, 'emergency');
    }
  } catch {
    // Ignore
  }
});

// Listen for messages from content scripts and popup
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'CONTENT_READY' && sender.tab) {
    (async () => {
      await ensureHydrated();
      const tab = sender.tab;
      if (!isTabAllowed(tab)) {
        sendResponse({ active: false });
        return;
      }

      if (pet.tabId === tab.id) {
        sendResponse({ active: true, entry: 'home', petState: getPetSnapshot(), showVision });
        return;
      }

      let oldTabExists = false;
      if (pet.tabId !== null) {
        try {
          await chrome.tabs.get(pet.tabId);
          oldTabExists = true;
        } catch {
          oldTabExists = false;
        }
      }

      if (tab.active && (pet.state !== 'спит' || !oldTabExists)) {
        const oldTabId = pet.tabId;
        if (oldTabId !== null && oldTabId !== tab.id && oldTabExists) {
          safeSendMessage(oldTabId, { type: 'PET_LEAVE' });
        }
        pet.tabId = tab.id;
        pet.tabIndex = tab.index;
        if (!oldTabExists && pet.state === 'спит') {
          pet.state = 'гуляет';
        }
        savePetSession();
        sendResponse({ active: true, entry: 'home', petState: getPetSnapshot(), showVision });
      } else {
        sendResponse({ active: false });
      }
    })();
    return true;
  }

  if (msg.type === 'SYNC_STATE' && sender.tab) {
    (async () => {
      await ensureHydrated();
      if (sender.tab.id !== pet.tabId) return;
      const s = msg.petState;
      if (s) {
        pet.state = s.state ?? pet.state;
        pet.hunger = s.hunger ?? pet.hunger;
        pet.moisture = s.moisture ?? pet.moisture;
        pet.boredom = s.boredom ?? pet.boredom;
        pet.trust = s.trust ?? pet.trust;
        pet.fear = s.fear ?? pet.fear;
        pet.hue = s.hue ?? pet.hue;
        savePetSession();
      }
    })();
    return false;
  }

  if (msg.type === 'GET_STATUS') {
    (async () => {
      await ensureHydrated();
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const currentTab = tabs[0] || null;
      const host = currentTab ? getHostname(currentTab.url) : null;
      const isSiteDisabled = host ? disabledHosts.has(host) : false;
      sendResponse({
        pet: { ...pet },
        currentTab: currentTab ? { id: currentTab.id, title: currentTab.title, url: currentTab.url, host } : null,
        isSiteDisabled,
        showVision
      });
    })();
    return true;
  }

  if (msg.type === 'CALL_HERE') {
    (async () => {
      await ensureHydrated();
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const currentTab = tabs[0];
      if (!currentTab || !isTabAllowed(currentTab)) {
        sendResponse({ ok: false, reason: 'site_disabled_or_unsupported' });
        return;
      }
      if (pet.state === 'спит') {
        pet.state = 'гуляет';
      }
      await movePetToTab(currentTab, 'home');
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'TOGGLE_SITE') {
    (async () => {
      await ensureHydrated();
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const currentTab = tabs[0];
      const host = currentTab ? getHostname(currentTab.url) : null;
      if (!host) {
        sendResponse({ ok: false });
        return;
      }
      if (disabledHosts.has(host)) {
        disabledHosts.delete(host);
        saveDisabledHosts();
        if (pet.tabId === null) {
          await movePetToTab(currentTab, 'home');
        }
        sendResponse({ ok: true, isSiteDisabled: false });
      } else {
        disabledHosts.add(host);
        saveDisabledHosts();
        if (pet.tabId === currentTab.id) {
          safeSendMessage(currentTab.id, { type: 'PET_LEAVE' });
          pet.tabId = null;
          savePetSession();
        }
        sendResponse({ ok: true, isSiteDisabled: true });
      }
    })();
    return true;
  }

  if (msg.type === 'TOGGLE_VISION') {
    (async () => {
      await ensureHydrated();
      showVision = !showVision;
      await chrome.storage.local.set({ showVision });
      if (pet.tabId !== null) {
        safeSendMessage(pet.tabId, { type: 'VISION_TOGGLE', showVision });
      }
      sendResponse({ ok: true, showVision });
    })();
    return true;
  }

  if (msg.type === 'ONNX_EVALUATE') {
    (async () => {
      const ready = await ensureOffscreenDocument();
      if (!ready) {
        sendResponse({ ok: false, error: 'offscreen недоступен' });
        return;
      }
      try {
        const result = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_EVALUATE',
          featuresList: msg.featuresList,
          brainState: msg.brainState,
          actionBiases: msg.actionBiases,
          lastAction: msg.lastAction
        });
        sendResponse(result || { ok: false, error: 'пустой ответ offscreen' });
      } catch (err) {
        sendResponse({ ok: false, error: (err && err.message) || 'ошибка связи с offscreen' });
      }
    })();
    return true;
  }

  if (msg.type === 'RESET_MEMORY') {
    (async () => {
      await ensureHydrated();
      await chrome.storage.local.set({
        petExperienceBuffer: [],
        petCombos: {},
        petConcepts: {}
      });
      // Broadcast reset to ALL open tabs so stale memory in any tab is cleared
      try {
        const allTabs = await chrome.tabs.query({});
        for (const t of allTabs) {
          safeSendMessage(t.id, { type: 'RESET_MEMORY' });
        }
      } catch {
        if (pet.tabId !== null) {
          safeSendMessage(pet.tabId, { type: 'RESET_MEMORY' });
        }
      }
      sendResponse({ ok: true });
    })();
    return true;
  }

  return false;
});
