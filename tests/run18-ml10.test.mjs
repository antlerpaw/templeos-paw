import test from "node:test";
import assert from "node:assert/strict";
import * as ml from "../src/ml10/index.mjs";

const corpus = [];
for (let i = 0; i < 30; i++) {
  corpus.push(
    "kot siedzi na macie i kot śpi",
    "pies siedzi na macie i pies śpi",
    "kot je rybę a pies je mięso",
    "ryba pływa w wodzie szybko",
  );
}
const classTexts = [
  "kot pies zwierzę domowe", "pies kot futro zwierzę",
  "samochód silnik droga koła", "auto silnik koła droga",
  "kot mruczy zwierzę futro", "samochód auto benzyna silnik",
];
const classLabels = ["zwierze", "zwierze", "auto", "auto", "zwierze", "auto"];

test("core: tokenizacja, zdania, stemming PL/EN", () => {
  assert.deepEqual(ml.tokenizeWords("Kot, pies! 123"), ["kot", "pies", "123"]);
  assert.equal(ml.splitSentences("Dr. Kowalski przyszedł. Kot śpi! Czy pies je?").length, 3);
  assert.equal(ml.stemEn("running"), "run");
  assert.ok(ml.stemPl("kotami").length <= 5);
  assert.equal(ml.stripDiacritics("zażółć gęślą"), "zazolc gesla");
  assert.ok(ml.removeStopwords(["kot", "i", "pies"], "pl").join() === "kot,pies");
});

test("core: RNG deterministyczny i matematyka wektorów", () => {
  const a = new ml.SeededRNG(42);
  const b = new ml.SeededRNG(42);
  assert.equal(a.next(), b.next());
  assert.ok(Math.abs(ml.cosineSimilarity([1, 0], [1, 0]) - 1) < 1e-9);
  assert.ok(Math.abs(ml.softmax([1, 1])[0] - 0.5) < 1e-9);
  assert.equal(ml.levenshtein("kot", "kit"), 1);
  const split = ml.stratifiedSplit(classTexts.map((t, i) => [t, classLabels[i]]), (x) => x[1]);
  assert.equal(split.train.length + split.test.length, 6);
});

test("BPE: trening, encode/decode roundtrip, checkpoint", () => {
  const tok = new ml.BPETokenizer().train(corpus, { vocabSize: 200 });
  assert.ok(tok.merges.length > 0);
  assert.equal(tok.decode(tok.encode("kot siedzi na macie")), "kot siedzi na macie");
  const restored = ml.BPETokenizer.fromJSON(JSON.parse(JSON.stringify(tok.toJSON())));
  assert.equal(restored.decode(restored.encode("pies śpi")), "pies śpi");
  assert.ok(ml.fertility(tok, corpus) >= 1);
});

test("WordPiece: greedy longest-match i decode", () => {
  const tok = new ml.WordPieceTokenizer().train(corpus, { vocabSize: 200 });
  assert.equal(tok.decode(tok.encode("kot siedzi")), "kot siedzi");
  assert.deepEqual(tok.encodeWord("xyzqq"), ["<unk>"]);
  const restored = ml.tokenizerFromJSON(JSON.parse(JSON.stringify(tok.toJSON())));
  assert.equal(restored.decode(restored.encode("ryba pływa")), "ryba pływa");
});

test("Unigram + char + regex tokenizery", () => {
  const uni = new ml.UnigramTokenizer().train(corpus, { vocabSize: 200 });
  assert.equal(uni.decode(uni.encode("kot siedzi")), "kot siedzi");
  const chars = new ml.CharTokenizer().train(["kot", "pies"]);
  assert.equal(chars.decode(chars.encode("kot")), "kot");
  const regex = new ml.RegexTokenizer().train(["Kot śpi.", "Pies je."]);
  assert.equal(regex.decode(regex.encode("kot śpi .")), "kot śpi.");
});

test("word2vec skip-gram: podobne słowa bliżej niż losowe", () => {
  const emb = ml.trainWord2Vec(corpus, { dim: 20, epochs: 20, window: 3 });
  assert.equal(emb.dim, 20);
  assert.ok(emb.similarity("kot", "pies") > emb.similarity("kot", "szybko"));
  assert.equal(emb.mostSimilar("kot", 1)[0].word, "pies");
  assert.ok(emb.trainingHistory.at(-1).loss < emb.trainingHistory[0].loss);
  const restored = ml.EmbeddingStore.fromJSON(JSON.parse(JSON.stringify(emb.toJSON())));
  assert.ok(Math.abs(restored.similarity("kot", "pies") - emb.similarity("kot", "pies")) < 1e-9);
  const fromText = ml.EmbeddingStore.fromText(emb.toText());
  assert.equal(fromText.size, emb.size);
});

test("CBOW, GloVe-lite, PPMI+SVD, FastText-lite OOV", () => {
  assert.ok(ml.trainCBOW(corpus, { dim: 10, epochs: 5 }).size > 5);
  const glove = ml.trainGloVeLite(corpus, { dim: 10, epochs: 15 });
  assert.ok(glove.trainingHistory.at(-1).loss <= glove.trainingHistory[0].loss + 1);
  assert.equal(ml.trainPPMIEmbeddings(corpus, { dim: 5 }).dim, 5);
  const ft = new ml.FastTextLite({ dim: 16 }).train(corpus, { epochs: 10 });
  assert.equal(ft.vectorFor("kotek").length, 16);
  assert.ok(ft.similarity("kot", "kotek") > ft.similarity("kot", "samochód"));
});

test("embeddingi: analogia, klastrowanie, dokument", () => {
  const store = new ml.EmbeddingStore(2);
  store.set("król", [1, 1]).set("królowa", [1, 2]).set("mężczyzna", [0, 1]).set("kobieta", [0, 2]);
  assert.equal(store.analogy("mężczyzna", "kobieta", "król", 1)[0].word, "królowa");
  assert.equal(store.documentVector("król królowa").length, 2);
  assert.ok(ml.clusterEmbeddings(store, 2).length === 2);
});

test("n-gram LM: wszystkie wygładzania, perplexity, generacja", () => {
  for (const smoothing of ["add-k", "stupid-backoff", "interpolated", "kneser-ney"]) {
    const lm = new ml.NGramLanguageModel({ order: 3, smoothing }).train(corpus);
    const ppl = lm.perplexity("kot siedzi na macie");
    assert.ok(Number.isFinite(ppl) && ppl > 1, smoothing);
    assert.ok(lm.probability("siedzi", ["<s>", "kot"]) > lm.probability("ryba", ["<s>", "kot"]));
  }
  const lm = new ml.NGramLanguageModel({ order: 3 }).train(corpus);
  assert.ok(lm.generate({ prompt: "kot", maxTokens: 5, seed: 1 }).startsWith("kot"));
  assert.ok(lm.predictNext("kot", 3).length === 3);
  const restored = ml.NGramLanguageModel.fromJSON(JSON.parse(JSON.stringify(lm.toJSON())));
  assert.ok(Math.abs(restored.perplexity("kot śpi") - lm.perplexity("kot śpi")) < 1e-9);
});

test("transformer-lite: loss spada, generacja i perplexity", () => {
  const model = ml.trainTransformerLite(corpus, {
    dim: 16, heads: 4, layers: 1, epochs: 15, learningRate: 0.15,
  });
  assert.ok(model.trainingHistory.at(-1).loss < model.trainingHistory[0].loss);
  assert.ok(model.parameterCount() > 1000);
  assert.ok(Number.isFinite(model.perplexity(corpus.slice(0, 4))));
  assert.ok(model.generate({ prompt: "kot", maxTokens: 4, greedy: true }).startsWith("kot"));
  assert.equal(model.encodeText("kot śpi").length, 16);
  const restored = ml.TransformerLite.fromJSON(JSON.parse(JSON.stringify(model.toJSON())));
  assert.equal(restored.predictNext("kot", 1)[0].token, model.predictNext("kot", 1)[0].token);
  const beam = ml.beamSearch(model, { prompt: "kot", maxTokens: 3, beamWidth: 2 });
  assert.ok(beam.length >= 1 && beam[0].text.startsWith("kot"));
});

test("TF-IDF: idf, top terms, n-gramy", () => {
  const vec = new ml.TfidfVectorizer({ ngramRange: [1, 2] });
  const vectors = vec.fitTransform(["kot kot pies", "pies samochód"]);
  assert.ok(vec.featureNames.includes("kot pies"));
  assert.equal(vec.topTerms("kot kot pies", 1)[0].term, "kot");
  assert.ok(vectors[0].size > 0);
  const restored = ml.TfidfVectorizer.fromJSON(JSON.parse(JSON.stringify(vec.toJSON())));
  assert.deepEqual([...restored.transformOne("kot pies")], [...vec.transformOne("kot pies")]);
});

test("klasyfikatory tekstu: NB/logreg/perceptron/centroid/knn", () => {
  for (const model of ["logreg", "nb", "complement-nb", "bernoulli-nb", "perceptron", "centroid", "knn"]) {
    const clf = new ml.TextClassifier({ model, modelOptions: { epochs: 80 } }).fit(classTexts, classLabels);
    assert.equal(clf.predict("kot futro"), "zwierze", model);
    assert.equal(clf.predict("silnik koła"), "auto", model);
    assert.equal(clf.score(classTexts, classLabels), 1, model);
    const probs = clf.predictProba("kot");
    assert.ok(Math.abs(probs.reduce((s, p) => s + p.prob, 0) - 1) < 1e-6, model);
    const restored = ml.TextClassifier.fromJSON(JSON.parse(JSON.stringify(clf.toJSON())));
    assert.equal(restored.predict("kot futro"), "zwierze", model);
  }
});

test("cross-validation i explain", () => {
  const cv = ml.crossValidate([...classTexts, ...classTexts], [...classLabels, ...classLabels], { folds: 3 });
  assert.equal(cv.folds, 3);
  assert.ok(cv.mean >= 0.8);
  const clf = new ml.TextClassifier().fit(classTexts, classLabels);
  const explanation = clf.explain("kot futro zwierzę");
  assert.equal(explanation.label, "zwierze");
  assert.ok(explanation.topTerms.length > 0);
});

test("sentyment PL/EN, negacja, intensyfikatory, aspekty", () => {
  const analyzer = new ml.SentimentAnalyzer();
  assert.equal(analyzer.analyze("To jest świetny i wspaniały film, bardzo polecam!").label, "positive");
  assert.equal(analyzer.analyze("Okropny, straszny i beznadziejny produkt").label, "negative");
  assert.equal(analyzer.analyze("This is not good at all").label, "negative");
  assert.equal(analyzer.analyze("The food was delicious but the service was rude and slow").hits.length >= 3, true);
  assert.equal(analyzer.analyze("Kot siedzi na macie").label, "neutral");
  const aspects = analyzer.aspectSentiment("Jedzenie było pyszne. Obsługa była niemiła i wolna.", ["jedzenie", "obsługa"]);
  assert.equal(aspects["jedzenie"].label, "positive");
  assert.equal(aspects["obsługa"].label, "negative");
});

test("NER: osoba, lokalizacja, email, pieniądze, data, BIO, redakcja", () => {
  const ner = new ml.NERExtractor();
  const entities = ner.extract("Jan Kowalski mieszka w Warszawie, email jan@example.com, zapłacił 100 zł 2026-12-27 o 10:30");
  const types = entities.map((e) => e.type);
  for (const type of ["PERSON", "LOCATION", "EMAIL", "MONEY", "DATE", "TIME"]) {
    assert.ok(types.includes(type), type);
  }
  const bio = ner.toBIO("Jan Kowalski śpi");
  assert.equal(bio[0].tag, "B-PERSON");
  assert.equal(bio[1].tag, "I-PERSON");
  assert.ok(!ner.redact("email jan@example.com koniec").includes("jan@example.com"));
});

test("detekcja języka i POS tagger HMM + regułowy", () => {
  assert.equal(ml.detectLanguage("Kot siedzi na macie i śpi w domu").language, "pl");
  assert.equal(ml.detectLanguage("The cat is sitting on the mat").language, "en");
  const hmm = new ml.HMMTagger().train([
    [["kot", "NOUN"], ["śpi", "VERB"]],
    [["pies", "NOUN"], ["śpi", "VERB"]],
    [["kot", "NOUN"], ["je", "VERB"]],
  ]);
  assert.deepEqual(hmm.tag(["kot", "śpi"]).map((x) => x.tag), ["NOUN", "VERB"]);
  assert.equal(ml.HMMTagger.fromJSON(JSON.parse(JSON.stringify(hmm.toJSON()))).tag(["pies", "je"])[0].tag, "NOUN");
  assert.equal(ml.ruleBasedPOSTag("The cat sits quickly")[0].tag, "DET");
});

test("summarizacja ekstrakcyjna: textrank/lexrank/centroid/MMR", () => {
  const doc = "Koty są małymi zwierzętami domowymi. Koty lubią spać przez większość dnia. "
    + "Psy są wiernymi zwierzętami. Koty mruczą gdy są zadowolone. "
    + "Samochody jeżdżą po drogach. Koty i psy są popularnymi zwierzętami domowymi.";
  for (const method of ["textrank", "lexrank", "centroid"]) {
    const result = ml.extractiveSummarize(doc, { sentences: 2, method });
    assert.equal(result.sentences.length, 2, method);
    assert.ok(result.compressionRatio < 1, method);
    assert.ok(result.summary.length > 0, method);
  }
  assert.equal(ml.extractiveSummarize(doc, { sentences: 2, mmr: true }).sentences.length, 2);
  assert.ok(ml.extractKeywords(doc, { k: 5 }).length > 0);
  assert.ok(ml.extractKeywords(doc, { method: "rake", k: 3 }).length > 0);
});

test("retrieval BM25/TF-IDF/hybrydowy i QA", () => {
  const docs = [
    "Warszawa jest stolicą Polski i dużym miastem nad Wisłą.",
    "Kraków jest dawną stolicą Polski i miastem nad Wisłą.",
    "Kot śpi na macie przez cały dzień w domu.",
  ];
  const bm25 = new ml.BM25Index().addDocuments(docs);
  assert.ok(bm25.search("stolica Polski", 2).length >= 1);
  const tfidf = new ml.TfidfRetriever().addDocuments(docs);
  assert.ok(tfidf.search("kot śpi", 1)[0].text.includes("Kot"));
  const hybrid = new ml.HybridRetriever().addDocuments(docs);
  assert.ok(hybrid.search("stolica Polski Wisła", 2).length >= 1);
  const qa = new ml.QAEngine().index(docs);
  const answer = qa.answer("Co jest stolicą Polski?");
  assert.ok(answer.sentence.includes("stolicą Polski"));
  assert.equal(ml.classifyQuestion("Kiedy powstała Warszawa?"), "when");
  assert.equal(ml.classifyQuestion("Who wrote this book?"), "who");
  const qaDate = new ml.QAEngine().index(["Spotkanie odbędzie się 2026-12-27 w Warszawie."]);
  assert.equal(qaDate.answer("Kiedy jest spotkanie?").answer, "2026-12-27");
});

test("metryki klasyfikacji i retrieval", () => {
  const yTrue = ["a", "b", "a", "b"];
  const yPred = ["a", "b", "b", "b"];
  assert.equal(ml.accuracy(yTrue, yPred), 0.75);
  const metrics = ml.precisionRecallF1(yTrue, yPred);
  assert.ok(metrics.macro.f1 > 0.7);
  assert.equal(ml.confusionMatrix(yTrue, yPred).matrix.flat().reduce((a, b) => a + b, 0), 4);
  assert.ok(ml.rocAuc([0, 0, 1, 1], [0.1, 0.4, 0.35, 0.8]) > 0.7);
  const retrieval = ml.retrievalMetrics([3, 1, 2], [1, 2], { k: 3 });
  assert.equal(retrieval.recallAtK, 1);
  assert.ok(retrieval.mrr > 0);
});

test("metryki generacji: BLEU/ROUGE/chrF/METEOR/perplexity/WER", () => {
  assert.ok(Math.abs(ml.bleuScore("kot siedzi na macie", "kot siedzi na macie") - 1) < 1e-9);
  assert.ok(ml.bleuScore("kot siedzi na macie", "pies je mięso") < 0.5);
  const rouge = ml.rouge("kot siedzi na macie", "kot siedzi");
  assert.equal(rouge.rouge1.recall, 0.5);
  assert.ok(rouge.rougeL.f1 > 0.6);
  assert.ok(Math.abs(ml.chrfScore("kot", "kot") - 1) < 1e-9);
  assert.ok(ml.meteorLite("the cat sits", "cat sits") > 0.4);
  assert.ok(Math.abs(ml.perplexityFromLogProbs([Math.log(0.5), Math.log(0.5)]) - 2) < 1e-9);
  assert.equal(ml.exactMatch("Kot śpi", "kot śpi"), 1);
  assert.ok(ml.tokenF1("kot śpi długo", "kot śpi").f1 > 0.7);
  assert.ok(ml.wordErrorRate("kot śpi", "kot je") === 0.5);
  assert.ok(ml.spanF1([{ start: 0, end: 3, type: "PERSON" }], [{ start: 0, end: 3, type: "PERSON" }]).f1 === 1);
});

test("checkpoint JSON: pipeline roundtrip i checksum", () => {
  const pipe = new ml.NLPPipeline()
    .trainClassifier(classTexts, classLabels)
    .trainLanguageModel(corpus)
    .setTokenizer(new ml.BPETokenizer().train(corpus, { vocabSize: 120 }));
  const json = pipe.saveCheckpoint({ name: "run18-ml10" });
  const loaded = ml.NLPPipeline.loadCheckpoint(json);
  assert.equal(loaded.classifier.predict("kot futro"), "zwierze");
  assert.ok(Number.isFinite(loaded.languageModel.perplexity("kot śpi")));
  assert.equal(loaded.tokenizer.decode(loaded.tokenizer.encode("kot śpi")), "kot śpi");
  const analysis = loaded.analyze("Świetny kot w Warszawie!");
  assert.equal(analysis.sentiment.label, "positive");
  assert.equal(analysis.language.language, "pl");
  assert.ok(ml.checkpointSize(json).bytes > 100);
  assert.throws(() => ml.parseCheckpoint(json.replace("zwierze", "autoxxx")), /checksum/);
});

test("pipeline: QA, streszczenie, generacja przez fasadę", () => {
  const pipe = new ml.NLPPipeline()
    .trainLanguageModel(corpus)
    .indexDocuments(["Warszawa jest stolicą Polski nad Wisłą.", "Kot śpi na macie."]);
  assert.ok(pipe.answer("Co jest stolicą Polski?").sentence.includes("Warszawa"));
  assert.ok(pipe.summarize("Kot śpi. Pies je. Kot mruczy głośno.", { sentences: 1 }).summary.length > 0);
  assert.ok(pipe.generate({ prompt: "kot", maxTokens: 4, seed: 3 }).startsWith("kot"));
});
