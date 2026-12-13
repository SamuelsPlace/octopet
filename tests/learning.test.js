// tests/learning.test.js — Headless Node.js autotests for learning, 17-feature memory, and brain reflexes

const assert = require('assert');
const rules = require('../world_rules.js');
const OnnxPetBrain = require('../onnx_brain.js');

// Polyfill minimal browser globals to test OctopusBrain in Node
global.window = global;
global.performance = global.performance || { now: () => Date.now() };
require('../brain.js');
const OctopusBrain = global.window.OctopusBrain;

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
const thornFeat = [0.05, 0.05, 0.02, 0.5, 0.1, 0.9, 0.8, 0.4, 0.7, 0.2, 1, 0, 0, 0, 0, 0, 0];
const berryFeat = [0.04, 0.04, 0.01, 0.5, 0.9, 0.3, 0.8, 0.5, 0.7, 0.1, 1, 0, 0, 0, 0, 0, 0];
const brainState = { hunger: 0.4, moisture: 0.7, boredom: 0.4, trust: 0.2, wary: 0 };

const naiveTouchPred = [0.0, 0.5, 0.0, 0.05, 0.35];
const observePred = [0.0, 0.2, 0.0, 0.02, 0.35];

function getTouchProb(feat, memory, bState = brainState) {
  const tAdj = rules.adjustOutcomeWithMemory(feat, 'touch', naiveTouchPred, memory);
  const oAdj = rules.adjustOutcomeWithMemory(feat, 'observe', observePred, memory);
  const sTouch = rules.scoreOutcome(tAdj.adjusted, tAdj.noveltyBonus, bState, false);
  const sObserve = rules.scoreOutcome(oAdj.adjusted, oAdj.noveltyBonus, bState, false);
  return { sTouch, probTouch: softmaxProb([sTouch, sObserve], 0), novelty: tAdj.noveltyBonus };
}

const memory = [];
const thornBefore = getTouchProb(thornFeat, memory);
const berryBefore = getTouchProb(berryFeat, memory);

const thornReal = rules.computeRealOutcome('thorn', 'touch', { isHot: false });
for (let i = 0; i < 5; i++) {
  memory.push({
    features17: thornFeat,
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

// 3. Test immediate effect of 2 pokes in a row (0.2)
const memTwoPokes = [];
const beforePokes = getTouchProb(berryFeat, memTwoPokes);
for (let i = 0; i < 2; i++) {
  memTwoPokes.push({
    features17: berryFeat,
    action: 'touch',
    predicted: naiveTouchPred,
    actual: [0, 0, 0, 0.9, 0.05],
    ts: Date.now()
  });
}
const afterTwoPokes = getTouchProb(berryFeat, memTwoPokes, { ...brainState, wary: 1.0 });
assert(
  afterTwoPokes.probTouch <= beforePokes.probTouch * 0.3,
  `Expected 2 pokes to drop action prob sharply (before=${beforePokes.probTouch.toFixed(3)}, after=${afterTwoPokes.probTouch.toFixed(3)})`
);

// 4. Test 0.7: features17 distinguishes hot (caretHeat=1.0) vs cool (caretHeat=0.0)
const coolItem = [0.05, 0.05, 0.02, 0.5, 0.5, 0.2, 0.5, 0.6, 0.5, 0.5, 1, 0, 0, 0, 0, 1.0, 0.0];
const hotItem =  [0.05, 0.05, 0.02, 0.5, 0.5, 0.2, 0.5, 0.6, 0.5, 0.5, 1, 0, 0, 0, 0, 1.0, 1.0];
const memHot = [
  { features17: hotItem, action: 'touch', predicted: naiveTouchPred, actual: [0, 0, 0, 0.95, 0], ts: Date.now() },
  { features17: hotItem, action: 'touch', predicted: naiveTouchPred, actual: [0, 0, 0, 0.95, 0], ts: Date.now() }
];
const hotScoreAfter = getTouchProb(hotItem, memHot).probTouch;
const coolScoreAfter = getTouchProb(coolItem, memHot).probTouch;
assert(
  hotScoreAfter < coolScoreAfter * 0.6,
  `Expected hot item prob (${hotScoreAfter.toFixed(3)}) << cool item prob (${coolScoreAfter.toFixed(3)})`
);

// 5. Test novelty decay: 20th identical experience < 1st
const memNovelty = [];
const firstNovelty = rules.adjustOutcomeWithMemory(berryFeat, 'touch', naiveTouchPred, memNovelty).noveltyBonus;
for (let i = 0; i < 19; i++) {
  memNovelty.push({
    features17: berryFeat,
    action: 'touch',
    predicted: naiveTouchPred,
    actual: naiveTouchPred,
    ts: Date.now()
  });
}
const twentiethNovelty = rules.adjustOutcomeWithMemory(berryFeat, 'touch', naiveTouchPred, memNovelty).noveltyBonus;
assert(twentiethNovelty < firstNovelty * 0.15);

// 6. Test OnnxPetBrain.heuristicEvaluate uses the same memory
const onnxBrain = new OnnxPetBrain();
const thornTarget = { archetype: 'thorn', features: [...thornFeat, 0, 0, 0, 0.1, 0.4, 0.7, 0.4, 0.2] };
const decisionWithPainMem = onnxBrain.heuristicEvaluate([thornTarget], brainState, { experienceBuffer: memory }, 'test');
assert.notStrictEqual(decisionWithPainMem.action, 'touch', 'Heuristic should avoid touching thorn after painful memory');

// 7. Test OctopusBrain split fear, single flee corner, input avoidance, and shoo gesture
const b = new OctopusBrain(1200, 800);
b.head.x = 500;
b.head.y = 400;
const inputZone = { left: 450, top: 380, right: 650, bottom: 420, cx: 550, cy: 400 };
const mouse = { x: 520, y: 400, speed: 5, last: 1000 };
// Input avoidance pushes target outside 200px during typing
b.think(0.05, mouse, 1000, 1000, inputZone);
assert(Math.hypot(b.head.vx, b.head.vy) > 0, 'Octopus should actively move away when near active input zone');
// Look point never returns mouse while typing
const lookDuringTyping = b.getLookPoint(mouse, 1000, inputZone);
assert.notStrictEqual(lookDuringTyping, mouse, 'Should not look at cursor while typing');

// Single flee corner does not flip when mouse crosses W/2
b.pokeHead();
b.think(0.05, { x: 100, y: 400, speed: 0, last: 2000 }, 2000, 2000, null);
const firstFleeX = b.fleeSpot.x;
b.think(0.05, { x: 1100, y: 400, speed: 0, last: 2100 }, 2100, 2100, null);
assert.strictEqual(b.fleeSpot.x, firstFleeX, 'Flee corner must remain fixed during flight');

// Split fear: flight decays in ~4s, wariness remains > 0.8
b.think(4.5, { x: 1100, y: 400, speed: 0, last: 7000 }, 7000, 7000, null);
assert(b.fear < 0.05, 'Flight fear should decay in ~4-5s');
assert(b.wary > 0.85, 'Wariness should remain high for ~60s');

// Shoo gesture requires 2+ direction reversals near head, not single swipe
const b2 = new OctopusBrain(1200, 800);
assert.strictEqual(b2.recordShooSample(40, 35, b2.head.x + 20, b2.head.y, 100), false);
assert.strictEqual(b2.recordShooSample(-40, 35, b2.head.x - 10, b2.head.y, 250), false);
assert.strictEqual(b2.recordShooSample(40, 35, b2.head.x + 20, b2.head.y, 400), true);
assert.strictEqual(b2.fear, 1);
assert.strictEqual(b2.wary, 1);

console.log('ALL TESTS PASSED:', {
  thornProbBefore: Number(thornBefore.probTouch.toFixed(3)),
  thornProbAfter5Burns: Number(thornAfter.probTouch.toFixed(3)),
  berryProbAfter: Number(berryAfter.probTouch.toFixed(3)),
  afterTwoPokes: Number(afterTwoPokes.probTouch.toFixed(3)),
  hotProb: Number(hotScoreAfter.toFixed(3)),
  coolProb: Number(coolScoreAfter.toFixed(3)),
  heuristicChoiceForThorn: decisionWithPainMem.action
});
