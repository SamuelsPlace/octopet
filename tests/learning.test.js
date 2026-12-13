// tests/learning.test.js — Headless Node.js autotests for Stage 3 (world_rules + k-NN memory + heuristic)

const assert = require('assert');
const rules = require('../world_rules.js');
const OnnxPetBrain = require('../onnx_brain.js');

function softmaxProb(scores, idx) {
  const max = Math.max(...scores);
  const exps = scores.map((s) => Math.exp((s - max) * 2.5));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps[idx] / sum;
}

// 1. Verify 14 concepts & 8 actions produce valid 5-number outcomes
const concepts = Object.keys(rules.CONCEPT_LAWS);
assert.strictEqual(concepts.length, 14, 'Expected 14 concepts');
const actions = ['touch', 'consume', 'kick', 'drag', 'stack', 'observe', 'hide', 'prank'];
for (const c of concepts) {
  for (const a of actions) {
    const out = rules.computeRealOutcome(c, a, { isHot: false });
    assert.strictEqual(out.length, 5);
    out.forEach((v) => assert(v >= 0 && v <= 1, `Out of range for ${c}/${a}: ${v}`));
  }
}

// 2. Test thorn vs berry learning with ONNX-like outcome adjustment
const thornFeat = [0.05, 0.05, 0.02, 0.5, 0.1, 0.9, 0.8, 0.4, 0.7, 0.2, 1, 0, 0, 0, 0, 0];
const berryFeat = [0.04, 0.04, 0.01, 0.5, 0.9, 0.3, 0.8, 0.5, 0.7, 0.1, 1, 0, 0, 0, 0, 0];
const brainState = { hunger: 0.4, moisture: 0.7, boredom: 0.4, trust: 0.2 };

// Naive optimistic model prediction for 'touch' on both
const naiveTouchPred = [0.0, 0.5, 0.0, 0.05, 0.35];
const observePred = [0.0, 0.2, 0.0, 0.02, 0.35];

function getTouchProb(feat, memory) {
  const tAdj = rules.adjustOutcomeWithMemory(feat, 'touch', naiveTouchPred, memory);
  const oAdj = rules.adjustOutcomeWithMemory(feat, 'observe', observePred, memory);
  const sTouch = rules.scoreOutcome(tAdj.adjusted, tAdj.noveltyBonus, brainState, false);
  const sObserve = rules.scoreOutcome(oAdj.adjusted, oAdj.noveltyBonus, brainState, false);
  return { sTouch, probTouch: softmaxProb([sTouch, sObserve], 0), novelty: tAdj.noveltyBonus };
}

const memory = [];
const thornBefore = getTouchProb(thornFeat, memory);
const berryBefore = getTouchProb(berryFeat, memory);

// Simulate 5 painful experiences touching 'thorn'
const thornReal = rules.computeRealOutcome('thorn', 'touch', { isHot: false });
assert(thornReal[3] > 0.7, 'Thorn touch should have high real pain');
for (let i = 0; i < 5; i++) {
  memory.push({
    features16: thornFeat,
    action: 'touch',
    predicted: naiveTouchPred,
    actual: thornReal,
    ts: Date.now()
  });
}

const thornAfter = getTouchProb(thornFeat, memory);
const berryAfter = getTouchProb(berryFeat, memory);

assert(
  thornAfter.probTouch <= thornBefore.probTouch * 0.5,
  `Expected thorn touch prob to drop >= 2x (before=${thornBefore.probTouch.toFixed(3)}, after=${thornAfter.probTouch.toFixed(3)})`
);
assert(
  Math.abs(berryAfter.probTouch - berryBefore.probTouch) < 0.01,
  `Expected berry attitude unchanged (before=${berryBefore.probTouch.toFixed(3)}, after=${berryAfter.probTouch.toFixed(3)})`
);

// 3. Test novelty decay: 20th identical experience < 1st
const memNovelty = [];
const firstNovelty = rules.adjustOutcomeWithMemory(berryFeat, 'touch', naiveTouchPred, memNovelty).noveltyBonus;
for (let i = 0; i < 19; i++) {
  memNovelty.push({
    features16: berryFeat,
    action: 'touch',
    predicted: naiveTouchPred,
    actual: naiveTouchPred,
    ts: Date.now()
  });
}
const twentiethNovelty = rules.adjustOutcomeWithMemory(berryFeat, 'touch', naiveTouchPred, memNovelty).noveltyBonus;
assert(
  twentiethNovelty < firstNovelty * 0.15,
  `Expected 20th novelty (${twentiethNovelty}) << 1st (${firstNovelty})`
);

// 4. Test OnnxPetBrain.heuristicEvaluate uses the same memory
const onnxBrain = new OnnxPetBrain();
const thornTarget = { archetype: 'thorn', features: [...thornFeat, 0, 0, 0, 0.1, 0.4, 0.7, 0.4, 0.2] };
const decisionWithPainMem = onnxBrain.heuristicEvaluate([thornTarget], brainState, { experienceBuffer: memory }, 'test');
assert.notStrictEqual(decisionWithPainMem.action, 'touch', 'Heuristic should avoid touching thorn after painful memory');

console.log('ALL STAGE 3 LEARNING TESTS PASSED:', {
  thornProbBefore: Number(thornBefore.probTouch.toFixed(3)),
  thornProbAfter5Burns: Number(thornAfter.probTouch.toFixed(3)),
  berryProbBefore: Number(berryBefore.probTouch.toFixed(3)),
  berryProbAfter: Number(berryAfter.probTouch.toFixed(3)),
  firstNovelty: Number(firstNovelty.toFixed(4)),
  twentiethNovelty: Number(twentiethNovelty.toFixed(4)),
  heuristicChoiceForThorn: decisionWithPainMem.action
});
