/**
 * TNT-LLM phase 2b: the lightweight classifier. The paper trains logistic
 * regression on embeddings of LLM-labeled conversations and uses it to label
 * the rest of the corpus cheaply. Here the features are TF-IDF over word
 * unigrams and bigrams of the axis summary (no embedding service needed), and
 * the model is multinomial logistic regression trained by gradient descent.
 */

export function tokens(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
  const out = [...words];
  for (let i = 1; i < words.length; i++) out.push(`${words[i - 1]}_${words[i]}`);
  return out;
}

type Sparse = Map<number, number>;

export class TextClassifier {
  private vocab = new Map<string, number>();
  private idf: number[] = [];
  private classes: string[] = [];
  private weights: number[][] = [];
  private bias: number[] = [];

  private vector(text: string): Sparse {
    const counts = new Map<number, number>();
    for (const token of tokens(text)) {
      const index = this.vocab.get(token);
      if (index !== undefined) counts.set(index, (counts.get(index) ?? 0) + 1);
    }
    let norm = 0;
    for (const [index, count] of counts) {
      const value = (1 + Math.log(count)) * this.idf[index];
      counts.set(index, value);
      norm += value * value;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [index, value] of counts) counts.set(index, value / norm);
    return counts;
  }

  fit(texts: string[], labels: string[], options: { epochs?: number; rate?: number; l2?: number } = {}): this {
    const df = new Map<string, number>();
    for (const text of texts) for (const token of new Set(tokens(text))) df.set(token, (df.get(token) ?? 0) + 1);
    this.vocab = new Map();
    this.idf = [];
    for (const [token, count] of df) {
      this.vocab.set(token, this.idf.length);
      this.idf.push(Math.log((1 + texts.length) / (1 + count)) + 1);
    }
    this.classes = [...new Set(labels)].sort();
    const k = this.classes.length;
    const d = this.idf.length;
    this.weights = Array.from({ length: k }, () => new Array<number>(d).fill(0));
    this.bias = new Array<number>(k).fill(0);
    const xs = texts.map((t) => this.vector(t));
    const ys = labels.map((l) => this.classes.indexOf(l));
    const epochs = options.epochs ?? 200;
    const rate = options.rate ?? 0.5;
    const l2 = options.l2 ?? 1e-3;
    for (let epoch = 0; epoch < epochs; epoch++) {
      for (let n = 0; n < xs.length; n++) {
        const p = this.probabilities(xs[n]);
        for (let c = 0; c < k; c++) {
          const g = p[c] - (ys[n] === c ? 1 : 0);
          this.bias[c] -= rate * g;
          const w = this.weights[c];
          for (const [index, value] of xs[n]) w[index] -= rate * (g * value + l2 * w[index]);
        }
      }
    }
    return this;
  }

  private probabilities(x: Sparse): number[] {
    const scores = this.weights.map((w, c) => {
      let s = this.bias[c];
      for (const [index, value] of x) s += w[index] * value;
      return s;
    });
    const max = Math.max(...scores);
    const exps = scores.map((s) => Math.exp(s - max));
    const sum = exps.reduce((a, b) => a + b, 0);
    return exps.map((e) => e / sum);
  }

  predict(text: string): string {
    if (!this.classes.length) throw new Error("The classifier has not been trained.");
    const p = this.probabilities(this.vector(text));
    return this.classes[p.indexOf(Math.max(...p))];
  }
}

/**
 * Accuracy of the classifier against the LLM's labels on a held-out fifth,
 * the paper's check that the cheap labeler agrees with the expensive one.
 * Null when there are too few labels to hold any out.
 */
export function heldOutAgreement(texts: string[], labels: string[]): number | null {
  if (texts.length < 10 || new Set(labels).size < 2) return null;
  const test: number[] = [];
  const train: number[] = [];
  texts.forEach((_, i) => (i % 5 === 4 ? test : train).push(i));
  const model = new TextClassifier().fit(
    train.map((i) => texts[i]),
    train.map((i) => labels[i]),
  );
  const hits = test.filter((i) => model.predict(texts[i]) === labels[i]).length;
  return hits / test.length;
}
