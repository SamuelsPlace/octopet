// popup.js — Status display, "Call here" button, and per-site toggle

const stateBadge = document.getElementById('state-badge');
const tabInfo = document.getElementById('tab-info');
const trustInfo = document.getElementById('trust-info');
const conceptsInfo = document.getElementById('concepts-info');
const combosInfo = document.getElementById('combos-info');
const callBtn = document.getElementById('call-btn');
const resetBtn = document.getElementById('reset-btn');
const siteToggle = document.getElementById('site-toggle');
const visionToggle = document.getElementById('vision-toggle');

const STATE_LABELS = {
  'гуляет': 'Гуляет',
  'ест': 'Ест',
  'играет': 'Играет',
  'спит': 'Спит',
  'прячется': 'Прячется'
};

function renderStatus(data) {
  if (!data || !data.pet) return;
  const { pet, currentTab, isSiteDisabled } = data;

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
}

function refreshMemoryStats() {
  chrome.storage.local.get(['petConcepts', 'petCombos'], (res) => {
    const conceptsCount = res.petConcepts ? Object.keys(res.petConcepts).length : 0;
    const combosCount = res.petCombos
      ? Object.values(res.petCombos).reduce((a, b) => a + b, 0)
      : 0;
    conceptsInfo.textContent = String(conceptsCount);
    combosInfo.textContent = String(combosCount);
  });
}

function refresh() {
  chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (res) => {
    if (chrome.runtime.lastError) return;
    renderStatus(res);
  });
  refreshMemoryStats();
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

refresh();
