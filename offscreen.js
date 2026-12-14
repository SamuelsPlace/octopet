// offscreen.js — Single browser-wide ONNX Runtime Web session for pet_brain_v3.onnx

const ACTIONS = [
  'touch', 'consume', 'kick', 'drag', 'stack', 'observe', 'hide', 'prank',
  'hoard', 'roll', 'chase', 'gift', 'seek_attention', 'rest'
];
const CONCEPTS = [
  'sand', 'stone', 'twig', 'rope', 'nut', 'fruit', 'berry',
  'screen', 'bubble', 'thorn', 'toy', 'burrow', 'cliff', 'hot_crumb'
];
const INPUT_DIM = 50;

let session = null;
let initPromise = null;
let lastInitError = null;
let lastInitAttempt = 0;

async function ensureSession() {
  if (session) return session;
  const now = Date.now();
  if (initPromise) return initPromise;
  // Allow retry after 5s cooldown if previous attempt failed
  if (lastInitError && now - lastInitAttempt < 5000) return null;

  lastInitAttempt = now;
  initPromise = (async () => {
    try {
      if (typeof ort === 'undefined') {
        lastInitError = 'ort.min.js не загружен';
        if (typeof petLog === 'function') petLog('onnx', 'init_error', { error: lastInitError });
        return null;
      }
      ort.env.wasm.wasmPaths = chrome.runtime.getURL('lib/ort/');
      ort.env.wasm.numThreads = 1;
      const modelUrl = chrome.runtime.getURL('models/pet_brain_v3.onnx');
      session = await ort.InferenceSession.create(modelUrl, {
        executionProviders: ['wasm']
      });
      lastInitError = null;
      return session;
    } catch (err) {
      lastInitError = (err && err.message) ? err.message : String(err);
      if (typeof petLog === 'function') petLog('onnx', 'init_error', { error: lastInitError });
      return null;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

function softmax14(logits, offset) {
  let maxLogit = -Infinity;
  for (let c = 0; c < 14; c++) {
    const val = logits[offset + c];
    if (val > maxLogit) maxLogit = val;
  }
  let sum = 0;
  let maxProb = -1;
  let maxIdx = 0;
  const exps = new Array(14);
  for (let c = 0; c < 14; c++) {
    const e = Math.exp(logits[offset + c] - maxLogit);
    exps[c] = e;
    sum += e;
  }
  const safeSum = sum > 0 ? sum : 1;
  for (let c = 0; c < 14; c++) {
    const p = exps[c] / safeSum;
    if (p > maxProb) {
      maxProb = p;
      maxIdx = c;
    }
  }
  return { maxProb, maxIdx };
}

async function evaluateBatch(featuresList) {
  if (!Array.isArray(featuresList) || featuresList.length === 0) {
    return { ok: false, error: 'нет целей' };
  }
  const sess = await ensureSession();
  if (!sess) {
    return { ok: false, error: lastInitError || 'сессия ONNX недоступна' };
  }

  const N = featuresList.length;
  const A = ACTIONS.length; // 14
  const batch = new Float32Array(N * INPUT_DIM);

  for (let i = 0; i < N; i++) {
    const feat = featuresList[i] || [];
    const rowOffset = i * INPUT_DIM;
    for (let f = 0; f < INPUT_DIM; f++) {
      batch[rowOffset + f] = Number.isFinite(feat[f]) ? feat[f] : 0;
    }
  }

  try {
    const inputName = sess.inputNames[0] || 'x';
    const tensor = new ort.Tensor('float32', batch, [N, INPUT_DIM]);
    const results = await sess.run({ [inputName]: tensor });

    const outcomeOut = results.outcomes || results[sess.outputNames[0]];
    const conceptOut = results.concept_logits || results[sess.outputNames[1]];
    const oData = outcomeOut.data;
    const cData = conceptOut.data;

    const perCandidate = [];

    for (let i = 0; i < N; i++) {
      const { maxProb, maxIdx } = softmax14(cData, i * 14);
      const isMystery = maxProb < 0.75;
      const conceptLabel = isMystery ? 'mystery' : (CONCEPTS[maxIdx] || 'mystery');

      const outcomes14 = [];
      for (let a = 0; a < A; a++) {
        const oOffset = (i * A + a) * 5;
        outcomes14.push([
          oData[oOffset + 0],
          oData[oOffset + 1],
          oData[oOffset + 2],
          oData[oOffset + 3],
          oData[oOffset + 4]
        ]);
      }

      perCandidate.push({
        concept: conceptLabel,
        confidence: maxProb,
        outcomes14
      });
    }

    return {
      ok: true,
      perCandidate
    };
  } catch (err) {
    const msg = (err && err.message) ? err.message : String(err);
    if (typeof petLog === 'function') petLog('onnx', 'eval_error', { error: msg, batchSize: N });
    return { ok: false, error: msg };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'OFFSCREEN_EVALUATE') {
    evaluateBatch(msg.featuresList)
      .then((result) => sendResponse(result))
      .catch(() => sendResponse(null));
    return true;
  }
  return false;
});
