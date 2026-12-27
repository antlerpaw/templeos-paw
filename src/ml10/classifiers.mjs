import {
  Counter, SeededRNG, Vocabulary, argmax, cosineSimilarity, dot, ngrams,
  removeStopwords, softmax, sparseCosine, stem, tokenizeWords, zeros,
  zerosMatrix,
} from "./core.mjs";

export function analyzeText(text, options = {}) {
  let tokens = Array.isArray(text) ? [...text] : tokenizeWords(text, options);
  if (options.removeStopwords) tokens = removeStopwords(tokens, options.lang || "both");
  if (options.stem) tokens = tokens.map((t) => stem(t, options.lang || "en"));
  const [minN, maxN] = options.ngramRange || [1, 1];
  const features = [];
  for (let n = minN; n <= maxN; n++) {
    for (const gram of ngrams(tokens, n)) features.push(gram.join(" "));
  }
  if (options.charNgramRange) {
    const [cMin, cMax] = options.charNgramRange;
    const joined = tokens.join(" ");
    for (let n = cMin; n <= cMax; n++) {
      for (let i = 0; i + n <= joined.length; i++) features.push("char:" + joined.slice(i, i + n));
    }
  }
  return features;
}
export class CountVectorizer {
  constructor(options = {}) {
    this.options = options;
    this.vocabulary = new Map();
    this.featureNames = [];
    this.documentFrequency = new Counter();
  }
  fit(corpus) {
    const minDf = this.options.minDf ?? 1;
    const maxDfRatio = this.options.maxDfRatio ?? 1;
    const maxFeatures = this.options.maxFeatures ?? Infinity;
    const df = new Counter();
    const totalCounts = new Counter();
    for (const doc of corpus) {
      const features = analyzeText(doc, this.options);
      for (const feature of new Set(features)) df.increment(feature);
      for (const feature of features) totalCounts.increment(feature);
    }
    this.documentFrequency = df;
    const selected = df
      .mostCommon()
      .filter(([, count]) => count >= minDf && count <= corpus.length * maxDfRatio)
      .sort((a, b) => totalCounts.get(b[0]) - totalCounts.get(a[0]))
      .slice(0, maxFeatures)
      .map(([feature]) => feature)
      .sort();
    this.featureNames = selected;
    this.vocabulary = new Map(selected.map((feature, i) => [feature, i]));
    return this;
  }
  transformOne(doc) {
    const counts = new Map();
    for (const feature of analyzeText(doc, this.options)) {
      const id = this.vocabulary.get(feature);
      if (id !== undefined) counts.set(id, (counts.get(id) || 0) + 1);
    }
    if (this.options.binary) {
      for (const key of counts.keys()) counts.set(key, 1);
    }
    return counts;
  }
  transform(corpus) {
    return corpus.map((doc) => this.transformOne(doc));
  }
  fitTransform(corpus) {
    this.fit(corpus);
    return this.transform(corpus);
  }
  get size() {
    return this.featureNames.length;
  }
  toJSON() {
    return {
      type: "count-vectorizer",
      options: this.options,
      featureNames: this.featureNames,
      documentFrequency: this.documentFrequency.toJSON(),
    };
  }
  static fromJSON(data) {
    const vectorizer = new CountVectorizer(data.options);
    vectorizer.featureNames = data.featureNames || [];
    vectorizer.vocabulary = new Map(vectorizer.featureNames.map((f, i) => [f, i]));
    vectorizer.documentFrequency = Counter.fromJSON(data.documentFrequency || {});
    return vectorizer;
  }
}
export class TfidfVectorizer extends CountVectorizer {
  constructor(options = {}) {
    super(options);
    this.idf = [];
    this.numDocs = 0;
  }
  fit(corpus) {
    super.fit(corpus);
    this.numDocs = corpus.length;
    const smooth = this.options.smoothIdf !== false;
    this.idf = this.featureNames.map((feature) => {
      const df = this.documentFrequency.get(feature);
      if (smooth) return Math.log((1 + corpus.length) / (1 + df)) + 1;
      return Math.log(corpus.length / Math.max(1, df)) + 1;
    });
    return this;
  }
  transformOne(doc) {
    const counts = super.transformOne(doc);
    const vector = new Map();
    for (const [id, count] of counts) {
      const tf = this.options.sublinearTf ? 1 + Math.log(count) : count;
      vector.set(id, tf * (this.idf[id] || 1));
    }
    if (this.options.norm !== "none") {
      let norm = 0;
      for (const value of vector.values()) norm += value * value;
      norm = Math.sqrt(norm);
      if (norm > 0) for (const [id, value] of vector) vector.set(id, value / norm);
    }
    return vector;
  }
  topTerms(doc, k = 10) {
    return [...this.transformOne(doc).entries()]
      .map(([id, score]) => ({ term: this.featureNames[id], score }))
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }
  toJSON() {
    return { ...super.toJSON(), type: "tfidf-vectorizer", idf: this.idf, numDocs: this.numDocs };
  }
  static fromJSON(data) {
    const vectorizer = new TfidfVectorizer(data.options);
    vectorizer.featureNames = data.featureNames || [];
    vectorizer.vocabulary = new Map(vectorizer.featureNames.map((f, i) => [f, i]));
    vectorizer.documentFrequency = Counter.fromJSON(data.documentFrequency || {});
    vectorizer.idf = data.idf || [];
    vectorizer.numDocs = data.numDocs || 0;
    return vectorizer;
  }
}
function ensureSparse(vector, vectorizer) {
  if (vector instanceof Map) return vector;
  if (typeof vector === "string" || Array.isArray(vector)) {
    if (!vectorizer) throw new Error("vectorizer required for raw text");
    return vectorizer.transformOne(vector);
  }
  return new Map(Object.entries(vector).map(([k, v]) => [Number(k), v]));
}
export class MultinomialNaiveBayes {
  constructor(options = {}) {
    this.alpha = options.alpha ?? 1;
    this.classes = [];
    this.classLogPrior = [];
    this.featureLogProb = [];
    this.numFeatures = 0;
  }
  fit(vectors, labels) {
    this.classes = [...new Set(labels)];
    this.numFeatures = Math.max(0, ...vectors.flatMap((v) => [...v.keys()].map((k) => k + 1)));
    const classCounts = new Counter(labels);
    const featureCounts = this.classes.map(() => zeros(this.numFeatures));
    const totals = zeros(this.classes.length);
    vectors.forEach((vector, i) => {
      const classIndex = this.classes.indexOf(labels[i]);
      for (const [feature, value] of vector) {
        featureCounts[classIndex][feature] += value;
        totals[classIndex] += value;
      }
    });
    this.classLogPrior = this.classes.map((c) => Math.log(classCounts.get(c) / labels.length));
    this.featureLogProb = featureCounts.map((counts, c) =>
      counts.map((count) => Math.log((count + this.alpha) / (totals[c] + this.alpha * this.numFeatures))),
    );
    return this;
  }
  predictLogProba(vector) {
    return this.classes.map((_, c) => {
      let score = this.classLogPrior[c];
      for (const [feature, value] of vector) {
        if (feature < this.numFeatures) score += value * this.featureLogProb[c][feature];
      }
      return score;
    });
  }
  predictProba(vector) {
    return softmax(this.predictLogProba(vector));
  }
  predict(vector) {
    return this.classes[argmax(this.predictLogProba(vector))];
  }
  toJSON() {
    return {
      type: "multinomial-nb",
      alpha: this.alpha,
      classes: this.classes,
      classLogPrior: this.classLogPrior,
      featureLogProb: this.featureLogProb,
      numFeatures: this.numFeatures,
    };
  }
  static fromJSON(data) {
    const model = new MultinomialNaiveBayes(data);
    Object.assign(model, data);
    return model;
  }
}
export class ComplementNaiveBayes {
  constructor(options = {}) {
    this.alpha = options.alpha ?? 1;
    this.classes = [];
    this.weights = [];
    this.numFeatures = 0;
  }
  fit(vectors, labels) {
    this.classes = [...new Set(labels)];
    this.numFeatures = Math.max(0, ...vectors.flatMap((v) => [...v.keys()].map((k) => k + 1)));
    const totals = zeros(this.numFeatures);
    const perClass = this.classes.map(() => zeros(this.numFeatures));
    vectors.forEach((vector, i) => {
      const c = this.classes.indexOf(labels[i]);
      for (const [feature, value] of vector) {
        totals[feature] += value;
        perClass[c][feature] += value;
      }
    });
    this.weights = this.classes.map((_, c) => {
      const complement = totals.map((total, f) => total - perClass[c][f]);
      const sum = complement.reduce((a, b) => a + b, 0);
      const logs = complement.map((count) =>
        Math.log((count + this.alpha) / (sum + this.alpha * this.numFeatures)),
      );
      const norm = logs.reduce((a, b) => a + Math.abs(b), 0) || 1;
      return logs.map((x) => -x / norm);
    });
    return this;
  }
  scores(vector) {
    return this.classes.map((_, c) => {
      let score = 0;
      for (const [feature, value] of vector) {
        if (feature < this.numFeatures) score += value * this.weights[c][feature];
      }
      return score;
    });
  }
  predictProba(vector) {
    return softmax(this.scores(vector));
  }
  predict(vector) {
    return this.classes[argmax(this.scores(vector))];
  }
  toJSON() {
    return { type: "complement-nb", alpha: this.alpha, classes: this.classes, weights: this.weights, numFeatures: this.numFeatures };
  }
  static fromJSON(data) {
    const model = new ComplementNaiveBayes(data);
    Object.assign(model, data);
    return model;
  }
}
export class BernoulliNaiveBayes {
  constructor(options = {}) {
    this.alpha = options.alpha ?? 1;
    this.classes = [];
    this.classLogPrior = [];
    this.featureLogProb = [];
    this.featureLogNegProb = [];
    this.numFeatures = 0;
  }
  fit(vectors, labels) {
    this.classes = [...new Set(labels)];
    this.numFeatures = Math.max(0, ...vectors.flatMap((v) => [...v.keys()].map((k) => k + 1)));
    const classCounts = new Counter(labels);
    const present = this.classes.map(() => zeros(this.numFeatures));
    vectors.forEach((vector, i) => {
      const c = this.classes.indexOf(labels[i]);
      for (const feature of vector.keys()) present[c][feature] += 1;
    });
    this.classLogPrior = this.classes.map((c) => Math.log(classCounts.get(c) / labels.length));
    this.featureLogProb = present.map((counts, c) =>
      counts.map((count) => Math.log((count + this.alpha) / (classCounts.get(this.classes[c]) + 2 * this.alpha))),
    );
    this.featureLogNegProb = this.featureLogProb.map((row) => row.map((x) => Math.log(1 - Math.exp(x))));
    return this;
  }
  predictLogProba(vector) {
    const presentSet = new Set(vector.keys());
    return this.classes.map((_, c) => {
      let score = this.classLogPrior[c];
      for (let f = 0; f < this.numFeatures; f++) {
        score += presentSet.has(f) ? this.featureLogProb[c][f] : this.featureLogNegProb[c][f];
      }
      return score;
    });
  }
  predictProba(vector) {
    return softmax(this.predictLogProba(vector));
  }
  predict(vector) {
    return this.classes[argmax(this.predictLogProba(vector))];
  }
  toJSON() {
    return {
      type: "bernoulli-nb", alpha: this.alpha, classes: this.classes,
      classLogPrior: this.classLogPrior, featureLogProb: this.featureLogProb,
      featureLogNegProb: this.featureLogNegProb, numFeatures: this.numFeatures,
    };
  }
  static fromJSON(data) {
    const model = new BernoulliNaiveBayes(data);
    Object.assign(model, data);
    return model;
  }
}
export class LogisticRegression {
  constructor(options = {}) {
    this.learningRate = options.learningRate ?? 0.5;
    this.epochs = options.epochs ?? 100;
    this.l2 = options.l2 ?? 0.0001;
    this.seed = options.seed ?? 42;
    this.classes = [];
    this.weights = [];
    this.bias = [];
    this.numFeatures = 0;
  }
  fit(vectors, labels) {
    this.classes = [...new Set(labels)];
    this.numFeatures = Math.max(0, ...vectors.flatMap((v) => [...v.keys()].map((k) => k + 1)));
    this.weights = zerosMatrix(this.classes.length, this.numFeatures);
    this.bias = zeros(this.classes.length);
    const rng = new SeededRNG(this.seed);
    const indices = vectors.map((_, i) => i);
    this.history = [];
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      const lr = this.learningRate / (1 + epoch * 0.05);
      let loss = 0;
      for (const i of rng.shuffle(indices)) {
        const probs = this.predictProba(vectors[i]);
        const target = this.classes.indexOf(labels[i]);
        loss -= Math.log(Math.max(probs[target], 1e-12));
        for (let c = 0; c < this.classes.length; c++) {
          const error = probs[c] - (c === target ? 1 : 0);
          this.bias[c] -= lr * error;
          for (const [feature, value] of vectors[i]) {
            const grad = error * value + this.l2 * this.weights[c][feature];
            this.weights[c][feature] -= lr * grad;
          }
        }
      }
      this.history.push({ epoch, loss: loss / Math.max(1, vectors.length) });
    }
    return this;
  }
  scores(vector) {
    return this.classes.map((_, c) => {
      let score = this.bias[c];
      for (const [feature, value] of vector) {
        if (feature < this.numFeatures) score += this.weights[c][feature] * value;
      }
      return score;
    });
  }
  predictProba(vector) {
    return softmax(this.scores(vector));
  }
  predict(vector) {
    return this.classes[argmax(this.scores(vector))];
  }
  topFeatures(vectorizer, classLabel, k = 10) {
    const c = this.classes.indexOf(classLabel);
    if (c < 0) return [];
    return this.weights[c]
      .map((weight, id) => ({ term: vectorizer.featureNames[id], weight }))
      .sort((a, b) => b.weight - a.weight)
      .slice(0, k);
  }
  toJSON() {
    return {
      type: "logistic-regression", learningRate: this.learningRate,
      epochs: this.epochs, l2: this.l2, seed: this.seed, classes: this.classes,
      weights: this.weights, bias: this.bias, numFeatures: this.numFeatures,
    };
  }
  static fromJSON(data) {
    const model = new LogisticRegression(data);
    Object.assign(model, data);
    return model;
  }
}
export class LinearPerceptron {
  constructor(options = {}) {
    this.epochs = options.epochs ?? 20;
    this.learningRate = options.learningRate ?? 1;
    this.seed = options.seed ?? 42;
    this.classes = [];
    this.weights = [];
    this.bias = [];
    this.numFeatures = 0;
  }
  fit(vectors, labels) {
    this.classes = [...new Set(labels)];
    this.numFeatures = Math.max(0, ...vectors.flatMap((v) => [...v.keys()].map((k) => k + 1)));
    this.weights = zerosMatrix(this.classes.length, this.numFeatures);
    this.bias = zeros(this.classes.length);
    const rng = new SeededRNG(this.seed);
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      let mistakes = 0;
      for (const i of rng.shuffle(vectors.map((_, idx) => idx))) {
        const predicted = argmax(this.scores(vectors[i]));
        const target = this.classes.indexOf(labels[i]);
        if (predicted !== target) {
          mistakes++;
          for (const [feature, value] of vectors[i]) {
            this.weights[target][feature] += this.learningRate * value;
            this.weights[predicted][feature] -= this.learningRate * value;
          }
          this.bias[target] += this.learningRate;
          this.bias[predicted] -= this.learningRate;
        }
      }
      if (!mistakes) break;
    }
    return this;
  }
  scores(vector) {
    return this.classes.map((_, c) => {
      let score = this.bias[c];
      for (const [feature, value] of vector) {
        if (feature < this.numFeatures) score += this.weights[c][feature] * value;
      }
      return score;
    });
  }
  predictProba(vector) {
    return softmax(this.scores(vector));
  }
  predict(vector) {
    return this.classes[argmax(this.scores(vector))];
  }
  toJSON() {
    return {
      type: "perceptron", epochs: this.epochs, learningRate: this.learningRate,
      seed: this.seed, classes: this.classes, weights: this.weights,
      bias: this.bias, numFeatures: this.numFeatures,
    };
  }
  static fromJSON(data) {
    const model = new LinearPerceptron(data);
    Object.assign(model, data);
    return model;
  }
}
export class CentroidClassifier {
  constructor() {
    this.classes = [];
    this.centroids = [];
  }
  fit(vectors, labels) {
    this.classes = [...new Set(labels)];
    this.centroids = this.classes.map((label) => {
      const members = vectors.filter((_, i) => labels[i] === label);
      const centroid = new Map();
      for (const vector of members) {
        for (const [feature, value] of vector) {
          centroid.set(feature, (centroid.get(feature) || 0) + value / members.length);
        }
      }
      return centroid;
    });
    return this;
  }
  scores(vector) {
    return this.centroids.map((centroid) => sparseCosine(vector, centroid));
  }
  predictProba(vector) {
    return softmax(this.scores(vector).map((x) => x * 5));
  }
  predict(vector) {
    return this.classes[argmax(this.scores(vector))];
  }
  toJSON() {
    return {
      type: "centroid", classes: this.classes,
      centroids: this.centroids.map((c) => Object.fromEntries(c)),
    };
  }
  static fromJSON(data) {
    const model = new CentroidClassifier();
    model.classes = data.classes;
    model.centroids = data.centroids.map((c) => new Map(Object.entries(c).map(([k, v]) => [Number(k), v])));
    return model;
  }
}
export class KNNClassifier {
  constructor(options = {}) {
    this.k = options.k ?? 5;
    this.vectors = [];
    this.labels = [];
    this.classes = [];
  }
  fit(vectors, labels) {
    this.vectors = vectors;
    this.labels = labels;
    this.classes = [...new Set(labels)];
    return this;
  }
  neighbors(vector, k = this.k) {
    return this.vectors
      .map((candidate, i) => ({ index: i, label: this.labels[i], score: sparseCosine(vector, candidate) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }
  predictProba(vector) {
    const votes = new Counter();
    for (const neighbor of this.neighbors(vector)) votes.increment(neighbor.label, Math.max(0.01, neighbor.score));
    const total = votes.total() || 1;
    return this.classes.map((c) => votes.get(c) / total);
  }
  predict(vector) {
    return this.classes[argmax(this.predictProba(vector))];
  }
  toJSON() {
    return {
      type: "knn", k: this.k, labels: this.labels, classes: this.classes,
      vectors: this.vectors.map((v) => Object.fromEntries(v)),
    };
  }
  static fromJSON(data) {
    const model = new KNNClassifier(data);
    model.labels = data.labels;
    model.classes = data.classes;
    model.vectors = data.vectors.map((v) => new Map(Object.entries(v).map(([k, val]) => [Number(k), val])));
    return model;
  }
}
export class TextClassifier {
  constructor(options = {}) {
    this.vectorizerOptions = options.vectorizer || {};
    this.modelType = options.model || "logreg";
    this.modelOptions = options.modelOptions || {};
    this.vectorizer = options.vectorizerType === "count"
      ? new CountVectorizer(this.vectorizerOptions)
      : new TfidfVectorizer(this.vectorizerOptions);
    this.model = createClassifierModel(this.modelType, this.modelOptions);
  }
  fit(texts, labels) {
    const vectors = this.vectorizer.fitTransform(texts);
    this.model.fit(vectors, labels);
    return this;
  }
  predict(text) {
    return this.model.predict(this.vectorizer.transformOne(text));
  }
  predictProba(text) {
    const probs = this.model.predictProba(this.vectorizer.transformOne(text));
    return this.model.classes.map((label, i) => ({ label, prob: probs[i] }))
      .sort((a, b) => b.prob - a.prob);
  }
  predictAll(texts) {
    return texts.map((text) => this.predict(text));
  }
  score(texts, labels) {
    const predicted = this.predictAll(texts);
    const correct = predicted.filter((p, i) => p === labels[i]).length;
    return texts.length ? correct / texts.length : 0;
  }
  explain(text, k = 10) {
    const vector = this.vectorizer.transformOne(text);
    const predicted = this.predict(text);
    const terms = [...vector.entries()].map(([id, value]) => {
      let weight = 0;
      const c = this.model.classes.indexOf(predicted);
      if (this.model.weights) weight = this.model.weights[c]?.[id] || 0;
      if (this.model.featureLogProb) weight = this.model.featureLogProb[c]?.[id] || 0;
      return { term: this.vectorizer.featureNames[id], value, weight, contribution: value * weight };
    });
    return {
      label: predicted,
      probabilities: this.predictProba(text),
      topTerms: terms.sort((a, b) => b.contribution - a.contribution).slice(0, k),
    };
  }
  toJSON() {
    return {
      type: "text-classifier",
      modelType: this.modelType,
      vectorizer: this.vectorizer.toJSON(),
      model: this.model.toJSON(),
    };
  }
  static fromJSON(data) {
    const classifier = new TextClassifier({ model: data.modelType });
    classifier.vectorizer = data.vectorizer.type === "count-vectorizer"
      ? CountVectorizer.fromJSON(data.vectorizer)
      : TfidfVectorizer.fromJSON(data.vectorizer);
    classifier.model = classifierModelFromJSON(data.model);
    return classifier;
  }
}
export function createClassifierModel(type, options = {}) {
  if (type === "nb" || type === "multinomial-nb") return new MultinomialNaiveBayes(options);
  if (type === "complement-nb") return new ComplementNaiveBayes(options);
  if (type === "bernoulli-nb") return new BernoulliNaiveBayes(options);
  if (type === "perceptron") return new LinearPerceptron(options);
  if (type === "centroid") return new CentroidClassifier();
  if (type === "knn") return new KNNClassifier(options);
  return new LogisticRegression(options);
}
export function classifierModelFromJSON(data) {
  if (data.type === "multinomial-nb") return MultinomialNaiveBayes.fromJSON(data);
  if (data.type === "complement-nb") return ComplementNaiveBayes.fromJSON(data);
  if (data.type === "bernoulli-nb") return BernoulliNaiveBayes.fromJSON(data);
  if (data.type === "perceptron") return LinearPerceptron.fromJSON(data);
  if (data.type === "centroid") return CentroidClassifier.fromJSON(data);
  if (data.type === "knn") return KNNClassifier.fromJSON(data);
  return LogisticRegression.fromJSON(data);
}
export function crossValidate(texts, labels, options = {}) {
  const folds = options.folds ?? 5;
  const rng = new SeededRNG(options.seed ?? 42);
  const indices = rng.shuffle(texts.map((_, i) => i));
  const foldSize = Math.ceil(indices.length / folds);
  const scores = [];
  for (let fold = 0; fold < folds; fold++) {
    const testIndices = new Set(indices.slice(fold * foldSize, (fold + 1) * foldSize));
    if (!testIndices.size) continue;
    const trainTexts = [];
    const trainLabels = [];
    const testTexts = [];
    const testLabels = [];
    texts.forEach((text, i) => {
      if (testIndices.has(i)) {
        testTexts.push(text);
        testLabels.push(labels[i]);
      } else {
        trainTexts.push(text);
        trainLabels.push(labels[i]);
      }
    });
    const classifier = new TextClassifier(options);
    classifier.fit(trainTexts, trainLabels);
    scores.push(classifier.score(testTexts, testLabels));
  }
  return {
    scores,
    mean: scores.reduce((a, b) => a + b, 0) / Math.max(1, scores.length),
    folds: scores.length,
  };
}
export { ensureSparse };
export function denseCosine(a, b) {
  return cosineSimilarity(a, b);
}
export function linearScore(weights, vector, bias = 0) {
  if (Array.isArray(vector)) return dot(weights, vector) + bias;
  let score = bias;
  for (const [feature, value] of vector) score += (weights[feature] || 0) * value;
  return score;
}
export function vocabularyFromTexts(texts, options = {}) {
  const vocab = new Vocabulary();
  vocab.buildFromCorpus(texts.map((t) => tokenizeWords(t, options)), options);
  return vocab;
}
