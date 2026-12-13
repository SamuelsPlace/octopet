// offscreen.js — Single browser-wide ONNX Runtime Web session for pet_brain_v2.onnx

const ACTIONS = ['touch', 'consume', 'kick', 'drag', 'stack', 'observe', 'hide', 'prank'];
const CONCEPTS = [
  'sand', 'stone', 'twig', 'rope', 'nut', 'fruit', 'berry',
  'screen', 'bubble', 'thorn', 'toy', 'burrow', 'cliff', 'hot_crumb'
];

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
        return null;
      }
      ort.env.wasm.wasmPaths = chrome.runtime.getURL('lib/ort/');
      ort.env.wasm.numThreads = 1;
      const modelUrl = chrome.runtime.getURL('models/pet_brain_v2.onnx');
      session = await ort.InferenceSession.create(modelUrl, {
        executionProviders: ['wasm']
      });
      lastInitError = null;
      return session;
    } catch (err) {
      lastInitError = (err && err.message) ? err.message : String(err);
      console.warn('[OctopusPet Offscreen] ONNX init failed:', lastInitError);
      return null;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

async function evaluateBatch(featuresList, brainState, actionBiases, lastAction) {
  if (!Array.isArray(featuresList) || featuresList.length === 0) {
    return { ok: false, error: 'нет целей' };
  }
  const sess = await ensureSession();
  if (!sess) {
    return { ok: false, error: lastInitError || 'сессия ONNX недоступна' };
  }

  const N = featuresList.length;
  const A = ACTIONS.length;
  const F = 25;
  const inputDim = F + A; // 33
  const batch = new Float32Array(N * A * inputDim);

  for (let i = 0; i < N; i++) {
    const feat = featuresList[i] || [];
    for (let a = 0; a < A; a++) {
      const rowOffset = (i * A + a) * inputDim;
      for (let f = 0; f < F; f++) {
        batch[rowOffset + f] = feat[f] ?? 0;
      }
      batch[rowOffset + F + a] = 1.0;
    }
  }

  try {
    const inputName = sess.inputNames[0] || 'x';
    const tensor = new ort.Tensor('float32', batch, [N * A, inputDim]);
    const results = await sess.run({ [inputName]: tensor });

    const conceptOut = results.concept_14 || results[sess.outputNames[0]];
    const outcomeOut = results.outcome_5 || results[sess.outputNames[1]];
    const cData = conceptOut.data;
    const oData = outcomeOut.data;

    const perTarget = [];
    let bestOverall = null;

    for (let i = 0; i < N; i++) {
      const cOffset = i * A * 14;
      let maxProb = -1;
      let maxIdx = 0;
      for (let c = 0; c < 14; c++) {
        const p = cData[cOffset + c];
        if (p > maxProb) {
          maxProb = p;
          maxIdx = c;
        }
      }

      const isMystery = maxProb < 0.75;
      const conceptLabel = isMystery ? 'mystery' : (CONCEPTS[maxIdx] || 'mystery');

      const outcomes8 = [];
      for (let a = 0; a < A; a++) {
        const oOffset = (i * A + a) * 5;
        outcomes8.push([
          oData[oOffset + 0],
          oData[oOffset + 1],
          oData[oOffset + 2],
          oData[oOffset + 3],
          oData[oOffset + 4]
        ]);
      }

      perTarget.push({
        concept: conceptLabel,
        confidence: maxProb,
        outcomes8
      });
    }

    return {
      ok: true,
      perTarget
    };
  } catch (err) {
    const msg = (err && err.message) ? err.message : String(err);
    console.warn('[OctopusPet Offscreen] Inference error:', msg);
    return { ok: false, error: msg };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'OFFSCREEN_EVALUATE') {
    evaluateBatch(msg.featuresList, msg.brainState, msg.actionBiases, msg.lastAction)
      .then((result) => sendResponse(result))
      .catch(() => sendResponse(null));
    return true;
  }
  return false;
});
