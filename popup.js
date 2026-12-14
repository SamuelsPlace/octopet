// popup.js — Status display, character card, presets, accessories & site toggles

const stateBadge = document.getElementById('state-badge');
const tabInfo = document.getElementById('tab-info');
const trustInfo = document.getElementById('trust-info');
const conceptsInfo = document.getElementById('concepts-info');
const combosInfo = document.getElementById('combos-info');
const moodInfo = document.getElementById('mood-info');
const phaseInfo = document.getElementById('phase-info');
const affinitiesChips = document.getElementById('affinities-chips');
const vocabChips = document.getElementById('vocab-chips');
const presetGroup = document.getElementById('preset-group');
const accessoryGroup = document.getElementById('accessory-group');
const callBtn = document.getElementById('call-btn');
const resetBtn = document.getElementById('reset-btn');
const siteToggle = document.getElementById('site-toggle');
const visionToggle = document.getElementById('vision-toggle');
const debugLogRow = document.getElementById('debug-log-row');
const debugLogToggle = document.getElementById('debug-log-toggle');

const STATE_LABELS = {
  'гуляет': 'Гуляет',
  'ест': 'Ест',
  'играет': 'Играет',
  'спит': 'Спит',
  'прячется': 'Прячется',
  'бесится': 'Бесится',
  'обиделся': 'Обиделся',
  'мимикрия': 'Маскируется'
};

const DOM_TYPE_RU = {
  button: 'кнопки',
  icon: 'иконки',
  image: 'картинки',
  video: 'видео',
  heading: 'заголовки',
  modal: 'окна',
  code: 'код'
};

const PRESET_OPTIONS = [
  { id: 'balanced', label: 'Базовый', tier: 'free' },
  { id: 'klepto', label: 'Клептоман', tier: 'free' },
  { id: 'gremlin', label: 'Гремлин', tier: 'free' },
  { id: 'shy', label: 'Тихоня', tier: 'free' }
];

const ACCESSORY_OPTIONS = [
  { id: 'none', icon: '✕', label: 'Нет', tier: 'free' },
  { id: 'glasses', icon: '👓', label: 'Очки', tier: 'free' },
  { id: 'crown', icon: '👑', label: 'Корона', tier: 'free' },
  { id: 'headphones', icon: '🎧', label: 'Наушники', tier: 'free' },
  { id: 'tophat', icon: '🎩', label: 'Цилиндр', tier: 'free' }
];

let currentPresetId = 'balanced';
let currentAccessoryId = 'none';

function makeChip(text, className) {
  const el = document.createElement('span');
  el.className = `chip ${className}`;
  el.textContent = text;
  return el;
}

function renderCustomizationButtons() {
  presetGroup.textContent = '';
  for (const p of PRESET_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pill-btn${p.id === currentPresetId ? ' active' : ''}`;
    btn.textContent = p.label;
    btn.addEventListener('click', () => {
      currentPresetId = p.id;
      renderCustomizationButtons();
      chrome.runtime.sendMessage(
        { type: 'SET_CUSTOMIZATION', presetId: p.id, accessoryId: currentAccessoryId },
        () => refresh()
      );
    });
    presetGroup.appendChild(btn);
  }

  accessoryGroup.textContent = '';
  for (const a of ACCESSORY_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pill-btn${a.id === currentAccessoryId ? ' active' : ''}`;
    btn.textContent = a.id === 'none' ? a.label : `${a.icon} ${a.label}`;
    btn.addEventListener('click', () => {
      currentAccessoryId = a.id;
      renderCustomizationButtons();
      chrome.runtime.sendMessage(
        { type: 'SET_CUSTOMIZATION', presetId: currentPresetId, accessoryId: a.id },
        () => refresh()
      );
    });
    accessoryGroup.appendChild(btn);
  }
}

function renderStatus(data) {
  if (!data || !data.pet) return;
  const { pet, currentTab, isSiteDisabled, character } = data;

  stateBadge.textContent = STATE_LABELS[pet.state] || pet.state;
  trustInfo.textContent = `${Math.round(pet.trust * 100)}%`;

  if (pet.tabId === null) {
    tabInfo.textContent = 'Не активен';
  } else if (currentTab && pet.tabId === currentTab.id) {
    tabInfo.textContent = 'На этой вкладке';
  } else {
    tabInfo.textContent = `Вкладка #${pet.tabIndex + 1}`;
  }

  const supported = Boolean(currentTab && currentTab.host);
  siteToggle.disabled = !supported;
  siteToggle.checked = supported && !isSiteDisabled;
  callBtn.disabled = !supported || isSiteDisabled;
  if (typeof data.showVision === 'boolean') {
    visionToggle.checked = data.showVision;
  }

  if (character) {
    conceptsInfo.textContent = String(character.conceptsCount ?? 0);
    combosInfo.textContent = String(character.combosCount ?? 0);
    moodInfo.textContent = character.mood || 'спокойное';
    phaseInfo.textContent = character.phase || 'Свободный поиск';

    affinitiesChips.textContent = '';
    if (Array.isArray(character.likes) && character.likes.length > 0) {
      const names = character.likes.map((l) => DOM_TYPE_RU[l.domType] || l.domType).join(', ');
      affinitiesChips.appendChild(makeChip(`Любит: ${names}`, 'chip-like'));
    }
    if (Array.isArray(character.fears) && character.fears.length > 0) {
      const names = character.fears.map((f) => DOM_TYPE_RU[f.domType] || f.domType).join(', ');
      affinitiesChips.appendChild(makeChip(`Опасается: ${names}`, 'chip-fear'));
    }

    vocabChips.textContent = '';
    if (Array.isArray(character.topWords) && character.topWords.length > 0) {
      for (const w of character.topWords) {
        vocabChips.appendChild(makeChip(w.display, 'chip-word'));
      }
    }

    currentPresetId = character.presetId || 'balanced';
    currentAccessoryId = character.accessoryId || 'none';
    renderCustomizationButtons();
  }
}

function refresh() {
  chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (res) => {
    if (chrome.runtime.lastError) return;
    renderStatus(res);
  });
}

callBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'CALL_HERE' }, () => {
    refresh();
  });
});

resetBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'RESET_MEMORY' }, () => {
    refresh();
  });
});

siteToggle.addEventListener('change', () => {
  chrome.runtime.sendMessage({ type: 'TOGGLE_SITE' }, () => {
    refresh();
  });
});

visionToggle.addEventListener('change', () => {
  chrome.runtime.sendMessage({ type: 'TOGGLE_VISION' }, () => {
    refresh();
  });
});

const isDevBuild = Boolean(window.PetDebugLog && window.PetDebugLog.DEV_BUILD);
if (debugLogRow && debugLogToggle) {
  if (!isDevBuild) {
    debugLogRow.style.display = 'none';
  } else {
    chrome.storage.local.get(['debugLogEnabled'], (res) => {
      if (chrome.runtime.lastError) return;
      debugLogToggle.checked = Boolean(res && res.debugLogEnabled);
    });
    debugLogToggle.addEventListener('change', () => {
      chrome.storage.local.set({ debugLogEnabled: debugLogToggle.checked });
    });
  }
}

renderCustomizationButtons();
refresh();
