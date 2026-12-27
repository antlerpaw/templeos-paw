import { fnvChecksum, splitSentences, tokenizeWords } from "./core.mjs";
import { tokenizerFromJSON } from "./tokenizers.mjs";
import { EmbeddingStore, FastTextLite } from "./embeddings.mjs";
import { NGramLanguageModel, TransformerLite } from "./language-model.mjs";
import { TextClassifier } from "./classifiers.mjs";
import { NERExtractor, SentimentAnalyzer, detectLanguage } from "./ner-sentiment.mjs";
import { BM25Index, QAEngine, TfidfRetriever, extractKeywords, extractiveSummarize } from "./summarization-qa.mjs";

export const CHECKPOINT_VERSION = 1;
export function serializeModel(model) {
  if (!model || typeof model.toJSON !== "function") {
    throw new Error("model must implement toJSON()");
  }
  return model.toJSON();
}
export function deserializeModel(data) {
  if (!data || typeof data !== "object") throw new Error("invalid checkpoint data");
  switch (data.type) {
    case "bpe":
    case "wordpiece":
    case "unigram":
    case "char":
    case "whitespace":
    case "regex":
      return tokenizerFromJSON(data);
    case "ngram":
      return NGramLanguageModel.fromJSON(data);
    case "transformer-lite":
      return TransformerLite.fromJSON(data);
    case "text-classifier":
      return TextClassifier.fromJSON(data);
    case "bm25":
      return BM25Index.fromJSON(data);
    case "tfidf-retriever":
      return TfidfRetriever.fromJSON(data);
    default:
      if (data.vectors && data.dim) return EmbeddingStore.fromJSON(data);
      if (data.wordVectors) return FastTextLite.fromJSON(data);
      throw new Error(`unknown model type: ${data.type || "missing"}`);
  }
}
export function createCheckpoint(models, metadata = {}) {
  const serialized = {};
  for (const [name, model] of Object.entries(models)) {
    serialized[name] = serializeModel(model);
  }
  const payload = {
    format: "templeos-paw-ml10-checkpoint",
    version: CHECKPOINT_VERSION,
    createdAt: new Date().toISOString(),
    metadata,
    models: serialized,
  };
  const body = JSON.stringify(payload);
  return { ...payload, checksum: fnvChecksum(body) };
}
export function checkpointToJSON(models, metadata = {}) {
  return JSON.stringify(createCheckpoint(models, metadata));
}
export function parseCheckpoint(json) {
  const data = typeof json === "string" ? JSON.parse(json) : json;
  if (data.format !== "templeos-paw-ml10-checkpoint") {
    throw new Error("invalid checkpoint format");
  }
  if (data.version > CHECKPOINT_VERSION) {
    throw new Error(`checkpoint version ${data.version} newer than supported ${CHECKPOINT_VERSION}`);
  }
  if (data.checksum) {
    const { checksum, ...rest } = data;
    const expected = fnvChecksum(JSON.stringify(rest));
    if (expected !== checksum) throw new Error("checkpoint checksum mismatch");
  }
  return data;
}
export function loadCheckpoint(json) {
  const data = parseCheckpoint(json);
  const models = {};
  for (const [name, modelData] of Object.entries(data.models || {})) {
    models[name] = deserializeModel(modelData);
  }
  return { models, metadata: data.metadata || {}, version: data.version, createdAt: data.createdAt };
}
export function checkpointSize(json) {
  const text = typeof json === "string" ? json : JSON.stringify(json);
  return { bytes: new TextEncoder().encode(text).length, characters: text.length };
}
export class NLPPipeline {
  constructor(options = {}) {
    this.options = options;
    this.classifier = null;
    this.languageModel = null;
    this.transformer = null;
    this.embeddings = null;
    this.tokenizer = null;
    this.sentiment = new SentimentAnalyzer(options.sentiment);
    this.ner = new NERExtractor(options.ner);
    this.qa = null;
  }
  setClassifier(classifier) {
    this.classifier = classifier;
    return this;
  }
  setLanguageModel(model) {
    this.languageModel = model;
    return this;
  }
  setTransformer(model) {
    this.transformer = model;
    return this;
  }
  setEmbeddings(store) {
    this.embeddings = store;
    return this;
  }
  setTokenizer(tokenizer) {
    this.tokenizer = tokenizer;
    return this;
  }
  trainClassifier(texts, labels, options = {}) {
    this.classifier = new TextClassifier(options);
    this.classifier.fit(texts, labels);
    return this;
  }
  trainLanguageModel(corpus, options = {}) {
    this.languageModel = new NGramLanguageModel(options);
    this.languageModel.train(corpus, options);
    return this;
  }
  indexDocuments(documents, options = {}) {
    this.qa = new QAEngine(options);
    this.qa.index(documents);
    return this;
  }
  analyze(text) {
    const tokens = this.tokenizer ? this.tokenizer.tokenize(text) : tokenizeWords(text);
    const result = {
      text,
      language: detectLanguage(text),
      tokens,
      tokenCount: tokens.length,
      sentences: splitSentences(text),
      sentiment: this.sentiment.analyze(text),
      entities: this.ner.extract(text),
      keywords: extractKeywords(text, { k: 8 }),
    };
    if (this.classifier) {
      result.classification = {
        label: this.classifier.predict(text),
        probabilities: this.classifier.predictProba(text),
      };
    }
    if (this.languageModel) {
      result.perplexity = this.languageModel.perplexity(text);
      result.nextTokens = this.languageModel.predictNext(text, 5);
    }
    if (this.embeddings) {
      result.documentVector = this.embeddings.documentVector(text, { normalize: true });
    }
    return result;
  }
  summarize(text, options = {}) {
    return extractiveSummarize(text, options);
  }
  answer(question, options = {}) {
    if (!this.qa) throw new Error("QA index not built; call indexDocuments first");
    return this.qa.answer(question, options);
  }
  generate(options = {}) {
    if (this.transformer) return this.transformer.generate(options);
    if (this.languageModel) return this.languageModel.generate(options);
    throw new Error("no language model configured");
  }
  saveCheckpoint(metadata = {}) {
    const models = {};
    if (this.classifier) models.classifier = this.classifier;
    if (this.languageModel) models.languageModel = this.languageModel;
    if (this.transformer) models.transformer = this.transformer;
    if (this.embeddings) models.embeddings = this.embeddings;
    if (this.tokenizer) models.tokenizer = this.tokenizer;
    return checkpointToJSON(models, metadata);
  }
  static loadCheckpoint(json) {
    const { models } = loadCheckpoint(json);
    const pipeline = new NLPPipeline();
    if (models.classifier) pipeline.classifier = models.classifier;
    if (models.languageModel) pipeline.languageModel = models.languageModel;
    if (models.transformer) pipeline.transformer = models.transformer;
    if (models.embeddings) pipeline.embeddings = models.embeddings;
    if (models.tokenizer) pipeline.tokenizer = models.tokenizer;
    return pipeline;
  }
}
export function modelSummary(model) {
  const data = serializeModel(model);
  const json = JSON.stringify(data);
  return {
    type: data.type || "unknown",
    bytes: new TextEncoder().encode(json).length,
    keys: Object.keys(data),
  };
}
