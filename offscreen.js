// offscreen.js — Single browser-wide ONNX Runtime Web session for pet_brain_v2.onnx

const ACTIONS = ['touch', 'consume', 'kick', 'drag', 'stack', 'observe', 'hide', 'prank'];
const CONCEPTS = [
  'sand', 'stone', 'twig', 'rope', 'nut', 'fruit', 'berry',
  'screen', 'bubble', 'thorn', 'toy', 'burrow', 'cliff', 'hot_crumb'
];

let session = null;
let initPromise = null;
let initFailed = false;

async function ensureSession() {
  if (session) return session;
  if (initFailed) return null;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      if (typeof ort === 'undefined') {
        initFailed = true;
        return null;
      }
      ort.env.wasm.wasmPaths = chrome.runtime.getURL('lib/ort/');
      ort.env.wasm.numThreads = 1;
      const modelUrl = chrome.runtime.getURL('models/pet_brain_v2.onnx');
      session = await ort.InferenceSession.create(modelUrl, {
        executionProviders: ['wasm']
      });
      return session;
    } catch (err) {
      console.warn('[OctopusPet Offscreen] ONNX init failed:', err);
      initFailed = true;
      return null;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

async function evaluateBatch(featuresList, brainState, actionBiases, lastAction) {
  if (!Array.isArray(featuresList) || featuresList.length === 0) return null;
  const sess = await ensureSession();
  if (!sess) return null;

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

      let bestTargetScore = -Infinity;
      let bestTargetAction = 'observe';

      for (let a = 0; a < A; a++) {
        const oOffset = (i * A + a) * 5;
        const outNourish = oData[oOffset + 0];
        const outPlay = oData[oOffset + 1];
        const outBuild = oData[oOffset + 2];
        const outPain = oData[oOffset + 3];
        const outCuriosity = oData[oOffset + 4];

        const actionName = ACTIONS[a];
        let curiosityAdj = outCuriosity;
        if (isMystery) curiosityAdj += 0.25;
        if (actionName === lastAction) curiosityAdj *= 0.5;

        const bias = (actionBiases && actionBiases[actionName]) || 0;
        const score =
          outNourish * (0.4 + (brainState.hunger ?? 0.4) + (1 - (brainState.moisture ?? 0.7))) +
          outPlay * (0.3 + (brainState.boredom ?? 0.3)) +
          outBuild * 0.4 -
          1.5 * outPain +
          0.25 * curiosityAdj +
          bias;

        if (score > bestTargetScore) {
          bestTargetScore = score;
          bestTargetAction = actionName;
        }
      }

      perTarget.push({
        concept: conceptLabel,
        confidence: maxProb,
        action: bestTargetAction
      });

      if (!bestOverall || bestTargetScore > bestOverall.score) {
        bestOverall = {
          index: i,
          score: bestTargetScore,
          action: bestTargetAction,
          concept: conceptLabel,
          confidence: maxProb
        };
      }
    }

    return {
      best: bestOverall,
      perTarget
    };
  } catch (err) {
    console.warn('[OctopusPet Offscreen] Inference error:', err);
    return null;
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
