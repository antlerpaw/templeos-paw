import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  AdamW,
  BPETokenizer,
  GPT,
  KVCache,
  Rng,
  RotaryEmbedding,
  Tensor,
  Var,
  add,
  applyRepetitionPenalty,
  causalMask,
  checkModelGradients,
  clipGradNorm,
  cosineWithWarmup,
  crossEntropy,
  deserializeCheckpoint,
  deserializeModel,
  generate,
  beamSearch,
  gelu,
  geluValue,
  geluVar,
  gradCheck,
  layerNormRows,
  matmul,
  mul,
  perplexity,
  pickNextToken,
  serializeCheckpoint,
  serializeModel,
  sequencePerplexity,
  sinusoidalTable,
  softmax,
  sumAll,
  tensorAdd,
  tensorMatmul,
  tensorMul,
  topKFilter,
  topPFilter,
  trainToy,
} from '../src/ml2/index.mjs';
function approx(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} !~= ${expected}`);
}
function smallModel(overrides = {}) {
  return new GPT({
    vocabSize: 24,
    dModel: 16,
    nHead: 2,
    nLayer: 2,
    maxSeq: 32,
    seed: 11,
    ...overrides,
  });
}
describe('ml2 rng and tensor', () => {
  test('rng is deterministic and normal draws are sane', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    for (let i = 0; i < 20; i++) {
      assert.equal(a.next(), b.next());
    }
    const rng = new Rng(7);
    const draws = rng.normalArray(4000);
    const mean = draws.reduce((x, y) => x + y, 0) / draws.length;
    assert.ok(Math.abs(mean) < 0.08);
    assert.deepEqual(new Rng(1).shuffle([1, 2, 3, 4]).sort(), [1, 2, 3, 4]);
  });
  test('tensor matmul, transpose and reshape', () => {
    const a = Tensor.fromNested([[1, 2], [3, 4]]);
    const b = Tensor.fromNested([[5, 6], [7, 8]]);
    assert.deepEqual(tensorMatmul(a, b).toNested(), [[19, 22], [43, 50]]);
    assert.deepEqual(a.transpose().toNested(), [[1, 3], [2, 4]]);
    assert.deepEqual(a.reshape([4]).toNested(), [1, 2, 3, 4]);
    assert.deepEqual(a.reshape([2, 1, 2]).shape, [2, 1, 2]);
    const batched = tensorMatmul(a.unsqueeze(0), b.unsqueeze(0));
    assert.deepEqual(batched.shape, [1, 2, 2]);
  });
  test('tensor broadcasting add and mul', () => {
    const a = Tensor.fromNested([[1, 2, 3], [4, 5, 6]]);
    const row = Tensor.fromNested([10, 20, 30]);
    assert.deepEqual(tensorAdd(a, row).toNested(), [[11, 22, 33], [14, 25, 36]]);
    const col = Tensor.fromNested([[2], [3]]);
    assert.deepEqual(tensorMul(a, col).toNested(), [[2, 4, 6], [12, 15, 18]]);
    assert.throws(() => tensorAdd(a, Tensor.fromNested([1, 2])), /broadcastable/);
  });
  test('softmax, layernorm and gelu values', () => {
    const probs = softmax(Tensor.fromNested([[1, 2, 3], [0, 0, 0]]));
    approx(probs.data[0] + probs.data[1] + probs.data[2], 1, 1e-12);
    approx(probs.data[3], 1 / 3, 1e-12);
    assert.ok(probs.data[2] > probs.data[1] && probs.data[1] > probs.data[0]);
    const normed = layerNormRows(Tensor.fromNested([[1, 2, 3, 4]]), null, null);
    const mean = normed.data.reduce((x, y) => x + y, 0) / 4;
    approx(mean, 0, 1e-12);
    approx(geluValue(0), 0, 1e-12);
    approx(gelu(Tensor.fromNested([1])).data[0], 0.8413447461, 1e-6);
    assert.ok(geluValue(-3) > -0.01 && geluValue(-3) < 0);
  });
});
describe('ml2 autograd', () => {
  test('autograd broadcast gradients reduce to operand shapes', () => {
    const a = new Var([2, 3], Float64Array.from([1, 2, 3, 4, 5, 6]));
    const b = new Var([3], Float64Array.from([10, 20, 30]));
    const loss = sumAll(mul(add(a, b), add(a, b)));
    loss.backward();
    assert.equal(a.grad.length, 6);
    assert.equal(b.grad.length, 3);
    approx(a.grad[0], 22);
    approx(b.grad[0], 2 * 11 + 2 * 14);
  });
  test('gradient checking passes for a matmul-gelu graph', () => {
    const x = new Var([3, 4], new Rng(3).normalArray(12, 0, 0.5));
    const w = new Var([4, 5], new Rng(4).normalArray(20, 0, 0.5));
    const bias = new Var([5], new Rng(5).normalArray(5, 0, 0.1));
    const result = gradCheck(
      () => {
        const hidden = geluVar(add(matmul(x, w), bias));
        return sumAll(mul(hidden, hidden));
      },
      [{ name: 'x', var: x }, { name: 'w', var: w }, { name: 'bias', var: bias }],
      { maxChecks: 30, tolerance: 1e-5 },
    );
    assert.ok(result.passed, `max rel err ${result.maxRelativeError}`);
    assert.equal(result.checks, 30);
  });
  test('cross entropy of uniform logits equals log vocab', () => {
    const logits = new Var([4, 10], new Float64Array(40));
    const loss = crossEntropy(logits, [0, 3, 9, 2]);
    approx(loss.item(), Math.log(10), 1e-12);
    loss.backward();
    approx(logits.grad[0], (0.1 - 1) / 4, 1e-12);
    approx(logits.grad[1], 0.1 / 4, 1e-12);
  });
  test('gradient checking passes through a transformer block stack', () => {
    const model = smallModel({ nLayer: 1 });
    const result = checkModelGradients(model, [1, 2, 3, 4, 5], [2, 3, 4, 5, 6], {
      maxChecks: 30,
      tolerance: 1e-5,
    });
    assert.ok(result.passed, `max rel err ${result.maxRelativeError}`);
  });
});
describe('ml2 positional and attention', () => {
  test('sinusoidal table has sin/cos structure', () => {
    const table = sinusoidalTable(8, 16);
    approx(table[0], 0, 1e-12);
    approx(table[1], 1, 1e-12);
    approx(table[16], Math.sin(1), 1e-12);
    approx(table[17], Math.cos(1), 1e-12);
  });
  test('rope preserves norms and relative dot products', () => {
    const rope = new RotaryEmbedding(8, 64);
    const q = new Rng(9).normalArray(8);
    const k = new Rng(10).normalArray(8);
    const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
    const rotatedQ = rope.applyVector(q, 5);
    approx(Math.sqrt(dot(rotatedQ, rotatedQ)), Math.sqrt(dot(q, q)), 1e-12);
    const relativeA = dot(rope.applyVector(q, 7), rope.applyVector(k, 3));
    const relativeB = dot(rope.applyVector(q, 11), rope.applyVector(k, 7));
    approx(relativeA, relativeB, 1e-10);
  });
  test('causal mask and attention weights hide the future', () => {
    const mask = causalMask(4);
    assert.equal(mask[0 * 4 + 1], -1e9);
    assert.equal(mask[3 * 4 + 0], 0);
    const model = smallModel();
    const weights = model.attentionWeights([1, 2, 3, 4], 0);
    assert.equal(weights.length, 2);
    for (const head of weights) {
      assert.ok(head.data[0 * 4 + 3] < 1e-12);
      assert.ok(head.data[1 * 4 + 2] < 1e-12);
      approx(head.data[12] + head.data[13] + head.data[14] + head.data[15], 1, 1e-9);
    }
  });
  test('kv cache matches full forward for learned positions', () => {
    const model = smallModel();
    const ids = [3, 1, 4, 1, 5, 9];
    const full = model.nextTokenLogits(ids);
    const { logits, cache } = model.prefill(ids);
    assert.equal(cache.length, ids.length);
    for (let i = 0; i < full.length; i++) {
      approx(logits[i], full[i], 1e-10);
    }
    assert.ok(cache.memoryBytes() > 0);
    cache.truncate(2);
    assert.equal(cache.length, 2);
  });
  test('kv cache matches full forward for rope and sinusoidal models', () => {
    for (const posType of ['rope', 'sinusoidal', 'none']) {
      const model = smallModel({ posType });
      const ids = [2, 7, 1, 8];
      const full = model.nextTokenLogits(ids);
      const { logits } = model.prefill(ids);
      for (let i = 0; i < full.length; i++) {
        approx(logits[i], full[i], 1e-10);
      }
    }
  });
  test('kv cache clone is independent', () => {
    const cache = new KVCache(1, 1, 4, 8);
    cache.append(0, 0, [1, 0, 0, 0], [0, 1, 0, 0]);
    const copy = cache.clone();
    copy.append(0, 0, [0, 0, 1, 0], [0, 0, 0, 1]);
    assert.equal(cache.keysFor(0, 0).length, 1);
    assert.equal(copy.keysFor(0, 0).length, 2);
  });
});
describe('ml2 tokenizer', () => {
  test('bpe trains, merges and round-trips text', () => {
    const corpus = 'osaka je sata andagi. osaka patrzy w chmury. sata andagi jest słodkie. '.repeat(8);
    const tokenizer = new BPETokenizer().train([corpus], 80);
    assert.ok(tokenizer.vocabSize > 30);
    assert.ok(tokenizer.merges.length > 5);
    const text = 'osaka je sata andagi';
    assert.equal(tokenizer.decode(tokenizer.encode(text)), text);
    assert.ok(tokenizer.compressionRatio(corpus) > 1.5);
    const withNewline = 'sata andagi\nosaka';
    assert.equal(tokenizer.decode(tokenizer.encode(withNewline)), withNewline);
  });
  test('bpe serialization round-trips and unknown chars map to unk', () => {
    const tokenizer = new BPETokenizer().train(['abcabcabc abd abd'], 40);
    const restored = BPETokenizer.fromJSON(JSON.parse(JSON.stringify(tokenizer.toJSON())));
    assert.deepEqual(restored.encode('abc abd'), tokenizer.encode('abc abd'));
    assert.equal(restored.decode(restored.encode('abc abd')), 'abc abd');
    const ids = tokenizer.encode('ab€');
    assert.equal(ids[ids.length - 1], tokenizer.tokenId('<unk>'));
    const bos = tokenizer.encode('abc', { addBos: true, addEos: true });
    assert.equal(bos[0], tokenizer.tokenId('<bos>'));
    assert.equal(bos[bos.length - 1], tokenizer.tokenId('<eos>'));
  });
});
describe('ml2 optim', () => {
  test('adamw minimizes a quadratic and restores state', () => {
    const x = new Var([3], Float64Array.from([3, -2, 1]));
    const params = [{ name: 'x.weight', var: x }];
    const optimizer = new AdamW(params, { lr: 0.1, weightDecay: 0 });
    for (let step = 0; step < 200; step++) {
      x.zeroGrad();
      const loss = sumAll(mul(x, x));
      loss.backward();
      optimizer.step();
    }
    for (const value of x.data) {
      assert.ok(Math.abs(value) < 0.05, `value ${value} not near zero`);
    }
    const snapshot = optimizer.stateDict();
    const restored = new AdamW(params, { lr: 0.1 });
    restored.loadStateDict(snapshot);
    assert.equal(restored.stepCount, 200);
  });
  test('cosine schedule warms up then decays, grad clip bounds norm', () => {
    assert.ok(cosineWithWarmup(0, 100, 10, 1e-3) < cosineWithWarmup(9, 100, 10, 1e-3));
    approx(cosineWithWarmup(9, 100, 10, 1e-3), 1e-3, 1e-12);
    assert.ok(cosineWithWarmup(99, 100, 10, 1e-3) < 0.2e-3);
    const x = new Var([2], Float64Array.from([0, 0]));
    x.grad.set([3, 4]);
    const norm = clipGradNorm([{ name: 'x', var: x }], 1.0);
    approx(norm, 5, 1e-12);
    approx(Math.hypot(x.grad[0], x.grad[1]), 1, 1e-12);
  });
});
describe('ml2 training and generation', () => {
  test('toy corpus training drops loss and perplexity', () => {
    const result = trainToy({ steps: 70 });
    assert.ok(result.finalLoss < result.initialLoss - 1.0,
      `loss ${result.initialLoss} -> ${result.finalLoss}`);
    assert.ok(result.finalPerplexity < result.initialPerplexity);
    assert.equal(result.history.length, 70);
    assert.ok(result.history.every((entry) => Number.isFinite(entry.loss)));
  });
  test('greedy generation is deterministic and cache agrees with full', () => {
    const model = smallModel();
    const prompt = [1, 2, 3];
    const first = generate(model, prompt, { maxNewTokens: 10, greedy: true });
    const second = generate(model, prompt, { maxNewTokens: 10, greedy: true });
    const cached = generate(model, prompt, { maxNewTokens: 10, greedy: true, useCache: true });
    assert.deepEqual(first.generated, second.generated);
    assert.deepEqual(first.generated, cached.generated);
    assert.equal(first.ids.length, 13);
  });
  test('temperature, top-k and top-p sampling stay in vocab', () => {
    const model = smallModel();
    const sampled = generate(model, [4, 5], {
      maxNewTokens: 20,
      temperature: 0.8,
      topK: 5,
      topP: 0.9,
      seed: 123,
    });
    assert.equal(sampled.generated.length, 20);
    for (const id of sampled.generated) {
      assert.ok(id >= 0 && id < 24);
    }
    const logits = Float64Array.from([3, 2, 1, 0, -1]);
    const topK = topKFilter(logits, 2);
    assert.equal(topK[2], -Infinity);
    assert.equal(topK[0], 3);
    const topP = topPFilter(logits, 0.5);
    assert.equal(topP[4], -Infinity);
    assert.ok(Number.isFinite(topP[0]));
  });
  test('repetition penalty changes the greedy pick', () => {
    const logits = Float64Array.from([2.0, 1.9, 0.0]);
    assert.equal(pickNextToken(logits, [0], { greedy: true }), 0);
    assert.equal(pickNextToken(logits, [0], { greedy: true, repetitionPenalty: 2 }), 1);
    const penalized = applyRepetitionPenalty(Float64Array.from([-2, 1]), [0], 2);
    approx(penalized[0], -4);
  });
  test('beam search returns a scored continuation', () => {
    const model = smallModel();
    const result = beamSearch(model, [1, 2], { beamWidth: 3, maxNewTokens: 6 });
    assert.equal(result.generated.length, 6);
    assert.ok(Number.isFinite(result.score) && result.score <= 0);
    assert.equal(result.beams.length, 3);
  });
  test('perplexity is exp of loss and finite on toy ids', () => {
    const model = smallModel({ vocabSize: 32 });
    const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
    const ppl = perplexity(model, ids, 8, { batches: 3, batchSize: 2 });
    assert.ok(Number.isFinite(ppl) && ppl > 1);
    const seqPpl = sequencePerplexity(model, ids.slice(0, 9));
    const loss = model.lossValue(ids.slice(0, 8), ids.slice(1, 9));
    approx(seqPpl, Math.exp(loss), 1e-9);
  });
});
describe('ml2 serialization and variants', () => {
  test('model weights serialize to JSON and restore identical logits', () => {
    const model = smallModel({ posType: 'rope' });
    const payload = serializeModel(model);
    const restored = deserializeModel(JSON.stringify(payload));
    const ids = [5, 4, 3, 2];
    const before = model.nextTokenLogits(ids);
    const after = restored.nextTokenLogits(ids);
    for (let i = 0; i < before.length; i++) {
      approx(after[i], before[i], 1e-12);
    }
    assert.equal(restored.paramCount(), model.paramCount());
  });
  test('tampered checkpoint fails checksum validation', () => {
    const model = smallModel();
    const payload = serializeModel(model);
    const firstName = Object.keys(payload.params)[0];
    payload.params[firstName].data[0] += 1;
    assert.throws(() => deserializeModel(payload), /checksum/);
  });
  test('checkpoint carries tokenizer and meta', () => {
    const tokenizer = new BPETokenizer().train(['osaka sata andagi osaka'], 40);
    const model = new GPT({ vocabSize: tokenizer.vocabSize, dModel: 16, nHead: 2, nLayer: 1, maxSeq: 32 });
    const restored = deserializeCheckpoint(JSON.stringify(serializeCheckpoint(model, tokenizer, { step: 5 })));
    assert.equal(restored.meta.step, 5);
    assert.equal(restored.tokenizer.decode(restored.tokenizer.encode('osaka')), 'osaka');
    assert.equal(restored.model.config.vocabSize, tokenizer.vocabSize);
  });
  test('tied weights and sinusoidal variants forward correctly', () => {
    const tied = smallModel({ tieWeights: true, posType: 'sinusoidal' });
    const logits = tied.forward([1, 2, 3, 4]);
    assert.deepEqual(logits.shape, [4, 24]);
    assert.equal(tied.lmHead, null);
    const untied = smallModel({ tieWeights: false });
    assert.ok(untied.paramCount() > tied.paramCount());
    assert.throws(() => smallModel({ dModel: 18, nHead: 4 }), /divisible/);
    assert.throws(() => tied.forward(new Array(40).fill(1)), /maxSeq/);
  });
});
