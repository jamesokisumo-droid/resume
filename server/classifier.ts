import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AlgorithmKind,
  CandidateResult,
  ClassMetricRow,
  ConfusionPair,
  EvalMetrics,
  HfDatasetSpec,
  ModelPredictionResponse,
  SplitSummary,
  TestPredictionSample,
  TrainRequestPayload,
  TrainedModelReport,
  TrainingRunHistoryItem,
} from '../src/types/model.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const BUNDLED_DATA_DIRS = [
  path.resolve(ROOT_DIR, 'data'),
  path.resolve(process.cwd(), 'data'),
];
const IS_VERCEL = Boolean(process.env.VERCEL);
const DATA_DIR = IS_VERCEL ? path.join(os.tmpdir(), 'docket-data') : BUNDLED_DATA_DIRS[0];
const CACHE_DIR = path.resolve(DATA_DIR, 'hf-cache');
const MODEL_FILE = path.resolve(DATA_DIR, 'trained-model.json');
const HISTORY_FILE = path.resolve(DATA_DIR, 'training-history.json');

const MAX_DOWNLOAD_BYTES = 120 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 45000;
const MAX_HISTORY_ITEMS = 12;

interface InternalDatasetConfig extends HfDatasetSpec {
  downloadUrl: string;
  cacheFileName: string;
  idColumn?: string;
}

const DATASET_CONFIGS: readonly InternalDatasetConfig[] = [
  {
    id: 'opensporks/resumes',
    label: 'OpenSporks Resumes (24 Categories)',
    description:
      'Public-domain corpus of 2,483 real-world resumes spanning 24 job disciplines including IT, Engineering, Finance, HR, Healthcare, and Sales.',
    license: 'CC0-1.0',
    language: 'English',
    approxRows: 2483,
    approxClasses: 24,
    cardUrl: 'https://huggingface.co/datasets/opensporks/resumes',
    downloadUrl: 'https://huggingface.co/datasets/opensporks/resumes/resolve/main/Resume/Resume.csv',
    cacheFileName: 'opensporks_resumes.csv',
    textColumn: 'Resume_str',
    labelColumn: 'Category',
    idColumn: 'ID',
  },
  {
    id: 'ahmedheakl/resume-atlas',
    label: 'Resume Atlas (43 Categories)',
    description:
      'Large MIT-licensed collection of 13,389 categorized resumes across 43 specialized technical, business, creative, and operations tracks.',
    license: 'MIT',
    language: 'English',
    approxRows: 13389,
    approxClasses: 43,
    cardUrl: 'https://huggingface.co/datasets/ahmedheakl/resume-atlas',
    downloadUrl: 'https://huggingface.co/datasets/ahmedheakl/resume-atlas/resolve/main/train.csv',
    cacheFileName: 'ahmedheakl_resume_atlas.csv',
    textColumn: 'Text',
    labelColumn: 'Category',
  },
  {
    id: 'AzharAli05/Resume-Screening-Dataset',
    label: 'Resume Screening Dataset (45 Roles)',
    description:
      '10,173 resumes labeled across 45 modern job roles such as Cloud Engineer, UX Designer, AI Researcher, and Mobile App Developer.',
    license: 'Public (HF Hub)',
    language: 'English',
    approxRows: 10173,
    approxClasses: 45,
    cardUrl: 'https://huggingface.co/datasets/AzharAli05/Resume-Screening-Dataset',
    downloadUrl:
      'https://huggingface.co/datasets/AzharAli05/Resume-Screening-Dataset/resolve/main/dataset.csv',
    cacheFileName: 'azharali05_resume_screening.csv',
    textColumn: 'Resume',
    labelColumn: 'Role',
  },
] as const;

export const ALLOWED_DATASETS: HfDatasetSpec[] = DATASET_CONFIGS.map((cfg) => ({
  id: cfg.id,
  label: cfg.label,
  description: cfg.description,
  license: cfg.license,
  language: cfg.language,
  approxRows: cfg.approxRows,
  approxClasses: cfg.approxClasses,
  cardUrl: cfg.cardUrl,
  textColumn: cfg.textColumn,
  labelColumn: cfg.labelColumn,
}));

export const DEFAULT_DATASET_ID = 'opensporks/resumes';

const DATASET_BY_ID = new Map<string, InternalDatasetConfig>(
  DATASET_CONFIGS.map((cfg) => [cfg.id, cfg])
);

const STOPWORDS = new Set<string>([
  'a', 'about', 'above', 'across', 'after', 'again', 'against', 'all', 'also', 'am', 'an', 'and',
  'any', 'are', 'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below', 'between', 'both',
  'but', 'by', 'can', 'city', 'company', 'could', 'current', 'date', 'did', 'do', 'does', 'doing',
  'down', 'during', 'each', 'etc', 'few', 'for', 'from', 'further', 'had', 'has', 'have', 'having',
  'he', 'her', 'here', 'hers', 'herself', 'him', 'himself', 'his', 'how', 'i', 'if', 'in', 'into',
  'is', 'it', 'its', 'itself', 'just', 'may', 'me', 'more', 'most', 'my', 'myself', 'name', 'new',
  'no', 'nor', 'not', 'now', 'of', 'off', 'on', 'once', 'one', 'only', 'or', 'other', 'our', 'ours',
  'ourselves', 'out', 'over', 'own', 'per', 'present', 'same', 'she', 'should', 'so', 'some',
  'state', 'such', 'than', 'that', 'the', 'their', 'theirs', 'them', 'themselves', 'then', 'there',
  'these', 'they', 'this', 'those', 'through', 'to', 'too', 'two', 'under', 'until', 'up', 'upon',
  'us', 'use', 'used', 'using', 'very', 'via', 'was', 'we', 'well', 'were', 'what', 'when', 'where',
  'which', 'while', 'who', 'whom', 'why', 'will', 'with', 'within', 'without', 'would', 'year',
  'years', 'you', 'your', 'yours', 'yourself', 'yourselves', 'jan', 'january', 'feb', 'february',
  'mar', 'march', 'apr', 'april', 'jun', 'june', 'jul', 'july', 'aug', 'august', 'sep', 'sept',
  'september', 'oct', 'october', 'nov', 'november', 'dec', 'december', 'month', 'months', 'day',
  'days', 'including', 'included', 'various', 'multiple', 'skills', 'experience', 'summary',
  'work', 'worked', 'working', 'job', 'responsibilities', 'duties', 'position', 'role',
]);

const ACRONYMS = new Set<string>([
  'HR', 'IT', 'BPO', 'UI', 'UX', 'AI', 'ML', 'QA', 'SEO', 'ERP', 'SAP', 'SQL', 'PR', 'ETL', 'BI',
  'IOS', 'PHP', 'AWS', 'CRM', 'CEO', 'CFO', 'CTO', 'COO', 'VP', 'R&D', 'NLP', 'API', 'SRE', 'DB',
]);

function normalizeCategoryLabel(raw: string): string {
  const cleaned = raw.replace(/[_/]+/g, ' / ').replace(/-+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .map((word) => {
      if (word === '/' || word === '&') return word;
      const upper = word.toUpperCase();
      if (ACRONYMS.has(upper)) return upper;
      if (word.toLowerCase() === 'devops') return 'DevOps';
      if (word.toLowerCase() === 'and' || word.toLowerCase() === 'of') return word.toLowerCase();
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

function assertInsideDir(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Resolved path escapes allowed data directory.');
  }
  return resolvedTarget;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleInPlace<T>(arr: T[], rand: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

function parseCsvSelected(
  content: string,
  textColName: string,
  labelColName: string,
  idColName?: string
): { rows: { id: string; text: string; label: string }[]; rawCount: number } {
  const n = content.length;
  let i = 0;
  // Strip UTF-8 BOM if present
  if (n > 0 && content.charCodeAt(0) === 0xfeff) i = 1;

  const readRow = (keepSet: Set<number> | null): string[] => {
    const out: string[] = [];
    let col = 0;
    while (i < n) {
      const keep = keepSet === null || keepSet.has(col);
      let val = '';
      if (content.charCodeAt(i) === 34) {
        i++;
        let start = i;
        while (i < n) {
          const q = content.indexOf('"', i);
          if (q === -1) {
            if (keep) val += content.slice(start);
            i = n;
            break;
          }
          if (content.charCodeAt(q + 1) === 34) {
            if (keep) val += content.slice(start, q) + '"';
            i = q + 2;
            start = i;
          } else {
            if (keep) val += content.slice(start, q);
            i = q + 1;
            break;
          }
        }
        while (i < n) {
          const ch = content.charCodeAt(i);
          if (ch === 44 || ch === 10 || ch === 13) break;
          i++;
        }
      } else {
        const start = i;
        while (i < n) {
          const ch = content.charCodeAt(i);
          if (ch === 44 || ch === 10 || ch === 13) break;
          i++;
        }
        if (keep) val = content.slice(start, i);
      }
      out.push(val);
      col++;
      if (i >= n) break;
      const sep = content.charCodeAt(i);
      if (sep === 44) {
        i++;
        continue;
      }
      if (sep === 13) {
        i++;
        if (i < n && content.charCodeAt(i) === 10) i++;
        break;
      }
      if (sep === 10) {
        i++;
        break;
      }
    }
    return out;
  };

  const header = readRow(null).map((h) => h.trim());
  const textIdx = header.indexOf(textColName);
  const labelIdx = header.indexOf(labelColName);
  const idIdx = idColName ? header.indexOf(idColName) : -1;

  if (textIdx === -1 || labelIdx === -1) {
    throw new Error(
      `Expected columns "${textColName}" and "${labelColName}" were not found in the dataset CSV.`
    );
  }

  const keepSet = new Set<number>([textIdx, labelIdx]);
  if (idIdx >= 0) keepSet.add(idIdx);

  const rows: { id: string; text: string; label: string }[] = [];
  let rawCount = 0;

  while (i < n) {
    const r = readRow(keepSet);
    if (r.length <= Math.max(textIdx, labelIdx)) continue;
    rawCount++;
    const rawId = idIdx >= 0 ? (r[idIdx] || '').trim() : '';
    const id = rawId ? `${rawId}` : `row_${rawCount}`;
    rows.push({
      id: `${id}_${rawCount}`,
      text: r[textIdx] || '',
      label: r[labelIdx] || '',
    });
  }

  return { rows, rawCount };
}

function tokenizeUnigrams(text: string): string[] {
  const lower = text.toLowerCase();
  const matches = lower.match(/[a-z][a-z0-9.+#-]{1,28}/g);
  if (!matches) return [];
  const tokens: string[] = [];
  for (let i = 0; i < matches.length; i++) {
    let tok = matches[i].replace(/^[.-]+|[.-]+$/g, '');
    if (tok.length < 2) continue;
    if (STOPWORDS.has(tok)) continue;
    if (/^\d+(\.\d+)?$/.test(tok)) continue;
    tokens.push(tok);
    if (tokens.length >= 1200) break;
  }
  return tokens;
}

function tokenizeFeatures(text: string, ngrams: 1 | 2): string[] {
  const uni = tokenizeUnigrams(text);
  if (ngrams === 1 || uni.length < 2) return uni;
  const out = uni.slice();
  const limit = Math.min(uni.length - 1, 600);
  for (let i = 0; i < limit; i++) {
    out.push(`${uni[i]} ${uni[i + 1]}`);
  }
  return out;
}

interface SparseDoc {
  indices: Int32Array;
  values: Float32Array;
  label: number;
}

interface Vectorizer {
  vocab: string[];
  vocabIndex: Map<string, number>;
  idf: Float32Array;
  ngrams: 1 | 2;
}

function fitVectorizer(
  tokenLists: string[][],
  ngrams: 1 | 2,
  minDf: number,
  maxDfRatio: number,
  maxFeatures: number
): Vectorizer {
  const nDocs = tokenLists.length;
  const df = new Map<string, number>();

  for (let d = 0; d < nDocs; d++) {
    const toks = tokenLists[d];
    const seen = new Set<string>();
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (!seen.has(t)) {
        seen.add(t);
        df.set(t, (df.get(t) ?? 0) + 1);
      }
    }
  }

  const maxDf = Math.max(minDf, Math.floor(nDocs * maxDfRatio));
  const candidates: [string, number][] = [];
  for (const [term, count] of df.entries()) {
    if (count >= minDf && count <= maxDf) {
      candidates.push([term, count]);
    }
  }

  // Prefer higher-frequency informative terms (deterministic tie-break by term)
  candidates.sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0] < b[0] ? -1 : 1));
  const selected = candidates.slice(0, maxFeatures);

  const vocab: string[] = new Array(selected.length);
  const idf = new Float32Array(selected.length);
  const vocabIndex = new Map<string, number>();
  for (let i = 0; i < selected.length; i++) {
    const [term, count] = selected[i];
    vocab[i] = term;
    vocabIndex.set(term, i);
    idf[i] = Math.log((1 + nDocs) / (1 + count)) + 1;
  }

  return { vocab, vocabIndex, idf, ngrams };
}

function transformTokens(
  toks: string[],
  vec: Vectorizer,
  label: number
): SparseDoc {
  const counts = new Map<number, number>();
  for (let i = 0; i < toks.length; i++) {
    const idx = vec.vocabIndex.get(toks[i]);
    if (idx !== undefined) {
      counts.set(idx, (counts.get(idx) ?? 0) + 1);
    }
  }

  const m = counts.size;
  const indices = new Int32Array(m);
  const values = new Float32Array(m);
  let k = 0;
  let normSq = 0;
  for (const [idx, tf] of counts.entries()) {
    const w = (1 + Math.log(tf)) * vec.idf[idx];
    indices[k] = idx;
    values[k] = w;
    normSq += w * w;
    k++;
  }

  if (normSq > 0) {
    const inv = 1 / Math.sqrt(normSq);
    for (let j = 0; j < m; j++) {
      values[j] *= inv;
    }
  }

  return { indices, values, label };
}

interface LinearModelWeights {
  weights: Float32Array; // shape: [numClasses * vocabSize]
  bias: Float32Array; // shape: [numClasses]
  numClasses: number;
  vocabSize: number;
}

function trainMultinomialNB(
  docs: SparseDoc[],
  numClasses: number,
  vocabSize: number,
  alpha: number
): LinearModelWeights {
  const classSums = new Float64Array(numClasses * vocabSize);
  const classTotals = new Float64Array(numClasses);
  const classCounts = new Int32Array(numClasses);

  for (let d = 0; d < docs.length; d++) {
    const doc = docs[d];
    const c = doc.label;
    classCounts[c]++;
    const base = c * vocabSize;
    let sum = 0;
    for (let i = 0; i < doc.indices.length; i++) {
      const v = doc.values[i];
      classSums[base + doc.indices[i]] += v;
      sum += v;
    }
    classTotals[c] += sum;
  }

  const weights = new Float32Array(numClasses * vocabSize);
  const bias = new Float32Array(numClasses);
  const totalDocs = Math.max(1, docs.length);

  for (let c = 0; c < numClasses; c++) {
    const base = c * vocabSize;
    const denom = Math.log(classTotals[c] + alpha * vocabSize);
    for (let j = 0; j < vocabSize; j++) {
      weights[base + j] = Math.log(classSums[base + j] + alpha) - denom;
    }
    bias[c] = Math.log((classCounts[c] + 1e-6) / totalDocs);
  }

  return { weights, bias, numClasses, vocabSize };
}

function trainComplementNB(
  docs: SparseDoc[],
  numClasses: number,
  vocabSize: number,
  alpha: number
): LinearModelWeights {
  const classSums = new Float64Array(numClasses * vocabSize);
  const totalPerFeature = new Float64Array(vocabSize);
  let grandTotal = 0;
  const classTotals = new Float64Array(numClasses);

  for (let d = 0; d < docs.length; d++) {
    const doc = docs[d];
    const base = doc.label * vocabSize;
    let sum = 0;
    for (let i = 0; i < doc.indices.length; i++) {
      const idx = doc.indices[i];
      const v = doc.values[i];
      classSums[base + idx] += v;
      totalPerFeature[idx] += v;
      sum += v;
    }
    classTotals[doc.label] += sum;
    grandTotal += sum;
  }

  const weights = new Float32Array(numClasses * vocabSize);
  const bias = new Float32Array(numClasses);

  for (let c = 0; c < numClasses; c++) {
    const base = c * vocabSize;
    const compTotal = grandTotal - classTotals[c] + alpha * vocabSize;
    const logDenom = Math.log(compTotal);
    let normSq = 0;
    for (let j = 0; j < vocabSize; j++) {
      const comp = totalPerFeature[j] - classSums[base + j] + alpha;
      // Negated log probability of complement class (Rennie et al. 2003)
      const w = logDenom - Math.log(comp);
      weights[base + j] = w;
      normSq += w * w;
    }
    // L2-normalize class weights for length-invariant scoring
    const inv = normSq > 0 ? 1 / Math.sqrt(normSq) : 1;
    for (let j = 0; j < vocabSize; j++) {
      weights[base + j] *= inv;
    }
    bias[c] = 0;
  }

  return { weights, bias, numClasses, vocabSize };
}

function trainLogisticRegressionSGD(
  docs: SparseDoc[],
  numClasses: number,
  vocabSize: number,
  l2Lambda: number,
  seed: number,
  epochs: number
): LinearModelWeights {
  const weights = new Float32Array(numClasses * vocabSize);
  const bias = new Float32Array(numClasses);
  const logits = new Float64Array(numClasses);
  const probs = new Float64Array(numClasses);
  const order = new Int32Array(docs.length);
  for (let i = 0; i < docs.length; i++) order[i] = i;

  const rand = mulberry32(seed ^ 0x9e3779b9);
  const baseLr = 2.2;
  const n = docs.length;
  const totalSteps = Math.max(1, epochs * n);

  // Lazy L2 scaling factor `scale` so we don't scan all C*V weights per sample
  let scale = 1.0;

  const applyScale = () => {
    if (scale === 1.0) return;
    for (let i = 0; i < weights.length; i++) {
      weights[i] *= scale;
    }
    scale = 1.0;
  };

  let step = 0;
  for (let ep = 0; ep < epochs; ep++) {
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = order[i];
      order[i] = order[j];
      order[j] = tmp;
    }

    for (let k = 0; k < n; k++) {
      const doc = docs[order[k]];
      const progress = step / totalSteps;
      const lr = baseLr * (0.5 * (1 + Math.cos(Math.PI * progress)) * 0.9 + 0.1);
      step++;

      const idxArr = doc.indices;
      const valArr = doc.values;
      const m = idxArr.length;

      let maxLogit = -Infinity;
      for (let c = 0; c < numClasses; c++) {
        const base = c * vocabSize;
        let dot = 0;
        for (let i = 0; i < m; i++) {
          dot += weights[base + idxArr[i]] * valArr[i];
        }
        const z = dot * scale + bias[c];
        logits[c] = z;
        if (z > maxLogit) maxLogit = z;
      }

      let sumExp = 0;
      for (let c = 0; c < numClasses; c++) {
        const e = Math.exp(logits[c] - maxLogit);
        probs[c] = e;
        sumExp += e;
      }
      const invSum = 1 / sumExp;

      // Apply L2 shrinkage lazily
      scale *= 1 - lr * l2Lambda;
      if (scale < 1e-4) applyScale();
      const invScale = 1 / scale;

      for (let c = 0; c < numClasses; c++) {
        const grad = probs[c] * invSum - (c === doc.label ? 1 : 0);
        if (grad === 0) continue;
        const stepGrad = -lr * grad;
        bias[c] += stepGrad * 0.25;
        const scaledStep = stepGrad * invScale;
        const base = c * vocabSize;
        for (let i = 0; i < m; i++) {
          weights[base + idxArr[i]] += scaledStep * valArr[i];
        }
      }
    }
  }

  applyScale();
  return { weights, bias, numClasses, vocabSize };
}

function computeLogits(doc: SparseDoc, model: LinearModelWeights, out: Float64Array): void {
  const { weights, bias, numClasses, vocabSize } = model;
  const idxArr = doc.indices;
  const valArr = doc.values;
  const m = idxArr.length;
  for (let c = 0; c < numClasses; c++) {
    const base = c * vocabSize;
    let sum = bias[c];
    for (let i = 0; i < m; i++) {
      sum += weights[base + idxArr[i]] * valArr[i];
    }
    out[c] = sum;
  }
}

function softmaxFromLogits(logits: Float64Array, temperature: number): number[] {
  const invT = 1 / Math.max(1e-3, temperature);
  let maxVal = -Infinity;
  for (let i = 0; i < logits.length; i++) {
    const s = logits[i] * invT;
    if (s > maxVal) maxVal = s;
  }
  const exps = new Array<number>(logits.length);
  let sum = 0;
  for (let i = 0; i < logits.length; i++) {
    const e = Math.exp(Math.max(-40, logits[i] * invT - maxVal));
    exps[i] = e;
    sum += e;
  }
  for (let i = 0; i < logits.length; i++) {
    exps[i] = sum > 0 ? exps[i] / sum : 1 / logits.length;
  }
  return exps;
}

function calibrateTemperature(docs: SparseDoc[], model: LinearModelWeights): number {
  if (docs.length === 0) return 1;
  const allLogits: Float64Array[] = new Array(docs.length);
  for (let i = 0; i < docs.length; i++) {
    const buf = new Float64Array(model.numClasses);
    computeLogits(docs[i], model, buf);
    allLogits[i] = buf;
  }

  // Log-spaced grid search for temperature minimizing validation NLL
  const temps = [
    0.05, 0.08, 0.12, 0.18, 0.25, 0.35, 0.5, 0.7, 1.0, 1.4, 2.0, 3.0, 5.0, 8.0, 12.0,
  ];
  let bestT = 1.0;
  let bestNll = Infinity;
  for (const t of temps) {
    let nll = 0;
    for (let i = 0; i < docs.length; i++) {
      const probs = softmaxFromLogits(allLogits[i], t);
      nll -= Math.log(Math.max(1e-12, probs[docs[i].label]));
    }
    if (nll < bestNll) {
      bestNll = nll;
      bestT = t;
    }
  }
  return bestT;
}

interface EvaluationDetail {
  metrics: EvalMetrics;
  tp: Int32Array;
  fp: Int32Array;
  fn: Int32Array;
  support: Int32Array;
  confusions: Map<string, number>;
}

function evaluateModel(docs: SparseDoc[], model: LinearModelWeights): EvaluationDetail {
  const C = model.numClasses;
  const tp = new Int32Array(C);
  const fp = new Int32Array(C);
  const fn = new Int32Array(C);
  const support = new Int32Array(C);
  const confusions = new Map<string, number>();
  const logits = new Float64Array(C);

  let correct = 0;
  let top3Correct = 0;

  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    const actual = doc.label;
    support[actual]++;
    computeLogits(doc, model, logits);

    // Find top-3 indices
    let b1 = -1;
    let b2 = -1;
    let b3 = -1;
    let v1 = -Infinity;
    let v2 = -Infinity;
    let v3 = -Infinity;
    for (let c = 0; c < C; c++) {
      const v = logits[c];
      if (v > v1) {
        v3 = v2; b3 = b2;
        v2 = v1; b2 = b1;
        v1 = v; b1 = c;
      } else if (v > v2) {
        v3 = v2; b3 = b2;
        v2 = v; b2 = c;
      } else if (v > v3) {
        v3 = v; b3 = c;
      }
    }

    if (b1 === actual) {
      correct++;
      tp[actual]++;
    } else {
      fn[actual]++;
      if (b1 >= 0) {
        fp[b1]++;
        const key = `${actual}:${b1}`;
        confusions.set(key, (confusions.get(key) ?? 0) + 1);
      }
    }
    if (b1 === actual || b2 === actual || b3 === actual) {
      top3Correct++;
    }
  }

  let sumP = 0;
  let sumR = 0;
  let sumF1 = 0;
  let weightedF1 = 0;
  let activeClasses = 0;
  const total = Math.max(1, docs.length);

  for (let c = 0; c < C; c++) {
    if (support[c] === 0) continue;
    activeClasses++;
    const p = tp[c] + fp[c] > 0 ? tp[c] / (tp[c] + fp[c]) : 0;
    const r = tp[c] + fn[c] > 0 ? tp[c] / (tp[c] + fn[c]) : 0;
    const f1 = p + r > 0 ? (2 * p * r) / (p + r) : 0;
    sumP += p;
    sumR += r;
    sumF1 += f1;
    weightedF1 += f1 * (support[c] / total);
  }

  const denomC = Math.max(1, activeClasses);
  return {
    metrics: {
      accuracy: round4(correct / total),
      top3Accuracy: round4(top3Correct / total),
      macroPrecision: round4(sumP / denomC),
      macroRecall: round4(sumR / denomC),
      macroF1: round4(sumF1 / denomC),
      weightedF1: round4(weightedF1),
    },
    tp,
    fp,
    fn,
    support,
    confusions,
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function extractTopTermsForClass(
  classIdx: number,
  model: LinearModelWeights,
  classMeanWeights: Float32Array,
  vocab: string[],
  limit = 6
): string[] {
  const { weights, vocabSize } = model;
  const base = classIdx * vocabSize;
  const scored: [number, number][] = [];
  for (let j = 0; j < vocabSize; j++) {
    const delta = weights[base + j] - classMeanWeights[j];
    if (delta > 0) scored.push([j, delta]);
  }
  scored.sort((a, b) => b[1] - a[1]);
  return scored.slice(0, limit).map(([idx]) => vocab[idx]);
}

function float32ToBase64(arr: Float32Array): string {
  return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('base64');
}

function base64ToFloat32(b64: string): Float32Array {
  const buf = Buffer.from(b64, 'base64');
  const ab = new ArrayBuffer(buf.byteLength);
  new Uint8Array(ab).set(buf);
  return new Float32Array(ab);
}

interface PersistedModelArtifact {
  version: 1;
  report: TrainedModelReport;
  classes: string[];
  ngrams: 1 | 2;
  vocab: string[];
  idfBase64: string;
  weightsBase64: string;
  biasBase64: string;
  calibrationTemperature: number;
}

interface LoadedModel {
  report: TrainedModelReport;
  classes: string[];
  vectorizer: Vectorizer;
  weights: LinearModelWeights;
  classMeanWeights: Float32Array;
  calibrationTemperature: number;
}

function computeClassMeanWeights(model: LinearModelWeights): Float32Array {
  const means = new Float32Array(model.vocabSize);
  for (let j = 0; j < model.vocabSize; j++) {
    let sum = 0;
    for (let c = 0; c < model.numClasses; c++) {
      sum += model.weights[c * model.vocabSize + j];
    }
    means[j] = model.numClasses > 0 ? sum / model.numClasses : 0;
  }
  return means;
}

function allocateStratifiedCounts(
  count: number,
  trainRatio: number,
  valRatio: number
): [number, number, number] {
  const exactTrain = (count * trainRatio) / 100;
  const exactVal = (count * valRatio) / 100;
  const exactTest = count - exactTrain - exactVal;

  let tr = Math.floor(exactTrain);
  let va = Math.floor(exactVal);
  let te = Math.floor(exactTest);
  let rem = count - (tr + va + te);

  const remainders: [0 | 1 | 2, number][] = [
    [0, exactTrain - tr],
    [1, exactVal - va],
    [2, exactTest - te],
  ];
  remainders.sort((a, b) => b[1] - a[1]);
  for (let i = 0; i < rem; i++) {
    const slot = remainders[i][0];
    if (slot === 0) tr++;
    else if (slot === 1) va++;
    else te++;
  }

  // Ensure every class keeps at least 1 training example
  if (tr === 0 && count >= 1) {
    tr = 1;
    if (va > te && va > 0) va--;
    else if (te > 0) te--;
  }
  return [tr, va, te];
}

async function fetchDatasetCsv(
  cfg: InternalDatasetConfig,
  forceRefresh: boolean
): Promise<{ csv: string; source: 'huggingface_live' | 'huggingface_cache' }> {
  await fs.mkdir(CACHE_DIR, { recursive: true });
  const cachePath = assertInsideDir(CACHE_DIR, path.join(CACHE_DIR, cfg.cacheFileName));

  if (!forceRefresh) {
    try {
      const stat = await fs.stat(cachePath);
      if (stat.isFile() && stat.size > 1000 && stat.size <= MAX_DOWNLOAD_BYTES) {
        const csv = await fs.readFile(cachePath, 'utf8');
        return { csv, source: 'huggingface_cache' };
      }
    } catch {
      // Cache miss — fetch from Hugging Face
    }
  }

  // Double-check allowlisted origin
  const parsedUrl = new URL(cfg.downloadUrl);
  if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 'huggingface.co') {
    throw new Error('Dataset URL is outside the allowed Hugging Face host.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(cfg.downloadUrl, {
      signal: controller.signal,
      headers: { 'User-Agent': 'docket-resume-trainer/1.0' },
    });
    if (!res.ok) {
      throw new Error(`Hugging Face returned HTTP ${res.status} for ${cfg.id}.`);
    }
    const contentLength = Number(res.headers.get('content-length') || '0');
    if (contentLength > MAX_DOWNLOAD_BYTES) {
      throw new Error('Dataset file exceeds the maximum allowed size (120 MB).');
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > MAX_DOWNLOAD_BYTES) {
      throw new Error('Downloaded dataset file is empty or exceeds size limits.');
    }
    const csv = buf.toString('utf8');
    await fs.writeFile(cachePath, csv, 'utf8');
    return { csv, source: 'huggingface_live' };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Downloading the dataset from Hugging Face timed out. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

interface CandidateSpec {
  id: string;
  label: string;
  algorithm: AlgorithmKind;
  ngrams: 1 | 2;
  param: number;
  maxFeatures: number;
  epochs?: number;
}

function buildCandidateSweep(trainCount: number, classCount: number): CandidateSpec[] {
  const scale = trainCount * classCount;
  const lrEpochs = scale > 250000 ? 8 : scale > 100000 ? 12 : 18;
  const maxFeatBi = trainCount > 6000 ? 6000 : 8000;
  const maxFeatUni = 5000;
  return [
    {
      id: 'cnb_uni_05',
      label: 'Complement NB (unigram, α=0.5)',
      algorithm: 'complement_nb',
      ngrams: 1,
      param: 0.5,
      maxFeatures: maxFeatUni,
    },
    {
      id: 'cnb_bi_03',
      label: 'Complement NB (1–2 gram, α=0.3)',
      algorithm: 'complement_nb',
      ngrams: 2,
      param: 0.3,
      maxFeatures: maxFeatBi,
    },
    {
      id: 'mnb_bi_01',
      label: 'Multinomial NB (1–2 gram, α=0.1)',
      algorithm: 'multinomial_nb',
      ngrams: 2,
      param: 0.1,
      maxFeatures: maxFeatBi,
    },
    {
      id: 'lr_uni_5e5',
      label: 'Logistic Regression (unigram, L2=5e-5)',
      algorithm: 'logistic_regression',
      ngrams: 1,
      param: 5e-5,
      maxFeatures: maxFeatUni,
      epochs: lrEpochs,
    },
    {
      id: 'lr_bi_15e6',
      label: 'Logistic Regression (1–2 gram, L2=1.5e-5)',
      algorithm: 'logistic_regression',
      ngrams: 2,
      param: 1.5e-5,
      maxFeatures: maxFeatBi,
      epochs: lrEpochs,
    },
    {
      id: 'lr_bi_5e5',
      label: 'Logistic Regression (1–2 gram, L2=5e-5)',
      algorithm: 'logistic_regression',
      ngrams: 2,
      param: 5e-5,
      maxFeatures: maxFeatBi,
      epochs: lrEpochs,
    },
    {
      id: 'lr_bi_2e4',
      label: 'Logistic Regression (1–2 gram, L2=2e-4)',
      algorithm: 'logistic_regression',
      ngrams: 2,
      param: 2e-4,
      maxFeatures: maxFeatBi,
      epochs: lrEpochs,
    },
  ];
}

function makeSnippet(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= 220) return collapsed;
  return `${collapsed.slice(0, 217).trimEnd()}...`;
}

let activeModel: LoadedModel | null = null;
let trainingHistory: TrainingRunHistoryItem[] = [];
let initialized = false;
let trainingInProgress = false;

export function isTrainingActive(): boolean {
  return trainingInProgress;
}

async function readFirstExisting(filePaths: string[]): Promise<string> {
  let lastErr: unknown;
  const seen = new Set<string>();
  for (const filePath of filePaths) {
    if (seen.has(filePath)) continue;
    seen.add(filePath);
    try {
      return await fs.readFile(filePath, 'utf8');
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error('File not found.');
}

export async function initializeClassifierStore(): Promise<void> {
  if (initialized) return;
  initialized = true;
  try {
    const raw = await readFirstExisting([
      MODEL_FILE,
      ...BUNDLED_DATA_DIRS.map((dir) => path.resolve(dir, 'trained-model.json')),
    ]);
    const artifact = JSON.parse(raw) as PersistedModelArtifact;
    if (artifact && artifact.version === 1 && Array.isArray(artifact.vocab) && Array.isArray(artifact.classes)) {
      const vocabIndex = new Map<string, number>();
      for (let i = 0; i < artifact.vocab.length; i++) {
        vocabIndex.set(artifact.vocab[i], i);
      }
      const idf = base64ToFloat32(artifact.idfBase64);
      const weightsArr = base64ToFloat32(artifact.weightsBase64);
      const biasArr = base64ToFloat32(artifact.biasBase64);
      const numClasses = artifact.classes.length;
      const vocabSize = artifact.vocab.length;
      if (
        idf.length === vocabSize &&
        weightsArr.length === numClasses * vocabSize &&
        biasArr.length === numClasses
      ) {
        const modelWeights: LinearModelWeights = {
          weights: weightsArr,
          bias: biasArr,
          numClasses,
          vocabSize,
        };
        activeModel = {
          report: artifact.report,
          classes: artifact.classes,
          vectorizer: { vocab: artifact.vocab, vocabIndex, idf, ngrams: artifact.ngrams },
          weights: modelWeights,
          classMeanWeights: computeClassMeanWeights(modelWeights),
          calibrationTemperature: artifact.calibrationTemperature || 1,
        };
      }
    }
  } catch {
    activeModel = null;
  }

  try {
    const rawHist = await readFirstExisting([
      HISTORY_FILE,
      ...BUNDLED_DATA_DIRS.map((dir) => path.resolve(dir, 'training-history.json')),
    ]);
    const parsed = JSON.parse(rawHist);
    if (Array.isArray(parsed)) {
      trainingHistory = parsed.slice(0, MAX_HISTORY_ITEMS);
    }
  } catch {
    trainingHistory = activeModel ? [toHistoryItem(activeModel.report)] : [];
  }
}

function toHistoryItem(report: TrainedModelReport): TrainingRunHistoryItem {
  const { train, val, test } = report.split.requestedRatio;
  return {
    modelId: report.modelId,
    trainedAt: report.trainedAt,
    datasetId: report.dataset.id,
    datasetLabel: report.dataset.label,
    ratioLabel: `${train} / ${val} / ${test}`,
    seed: report.split.seed,
    usedTotal: report.split.counts.usedTotal,
    classCount: report.split.classCount,
    winningLabel: report.winningModel.label,
    valMacroF1: report.validationMetrics.macroF1,
    testAccuracy: report.testMetrics.accuracy,
    testMacroF1: report.testMetrics.macroF1,
    testTop3Accuracy: report.testMetrics.top3Accuracy,
    durationMs: report.durationMs,
  };
}

export async function getClassifierStatus() {
  await initializeClassifierStore();
  return {
    hasModel: activeModel !== null,
    isTraining: trainingInProgress,
    activeReport: activeModel ? activeModel.report : null,
    history: trainingHistory,
    datasets: ALLOWED_DATASETS,
  };
}

export function validateTrainRequest(body: unknown): TrainRequestPayload {
  const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const datasetId = typeof obj.datasetId === 'string' && obj.datasetId.trim()
    ? obj.datasetId.trim()
    : DEFAULT_DATASET_ID;

  if (!DATASET_BY_ID.has(datasetId)) {
    throw Object.assign(new Error('Unsupported dataset selection.'), { statusCode: 400 });
  }

  const trainRatio = Math.round(Number(obj.trainRatio ?? 70));
  const valRatio = Math.round(Number(obj.valRatio ?? 20));
  const testRatio = Math.round(Number(obj.testRatio ?? 10));

  if (
    !Number.isFinite(trainRatio) ||
    !Number.isFinite(valRatio) ||
    !Number.isFinite(testRatio) ||
    trainRatio < 40 || trainRatio > 90 ||
    valRatio < 5 || valRatio > 40 ||
    testRatio < 5 || testRatio > 40 ||
    trainRatio + valRatio + testRatio !== 100
  ) {
    throw Object.assign(
      new Error('Split ratios must be whole numbers summing to 100% (e.g. 70 / 20 / 10).'),
      { statusCode: 400 }
    );
  }

  const rawSeed = Number(obj.seed ?? 42);
  const seed = Number.isFinite(rawSeed)
    ? Math.max(1, Math.min(999999, Math.round(rawSeed)))
    : 42;

  const rawMax = obj.maxSamples !== undefined ? Number(obj.maxSamples) : undefined;
  const maxSamples =
    rawMax !== undefined && Number.isFinite(rawMax)
      ? Math.max(500, Math.min(15000, Math.round(rawMax)))
      : undefined;

  const forceRefresh = obj.forceRefresh === true;

  return { datasetId, trainRatio, valRatio, testRatio, seed, maxSamples, forceRefresh };
}

export async function trainClassifier(payload: TrainRequestPayload): Promise<TrainedModelReport> {
  await initializeClassifierStore();
  if (trainingInProgress) {
    throw Object.assign(new Error('A training run is already in progress. Please wait for it to finish.'), {
      statusCode: 409,
    });
  }

  const cfg = DATASET_BY_ID.get(payload.datasetId);
  if (!cfg) {
    throw Object.assign(new Error('Unsupported dataset selection.'), { statusCode: 400 });
  }

  trainingInProgress = true;
  const startedAt = Date.now();

  try {
    const { csv, source } = await fetchDatasetCsv(cfg, Boolean(payload.forceRefresh));
    const { rows, rawCount } = parseCsvSelected(csv, cfg.textColumn, cfg.labelColumn, cfg.idColumn);

    // 1. Clean & deduplicate strictly BEFORE splitting (prevents duplicate leakage across splits)
    const seenHashes = new Set<string>();
    let shortOrInvalidRemoved = 0;
    let duplicatesRemoved = 0;

    interface CleanRow {
      id: string;
      text: string;
      category: string;
      label: number;
    }

    const byCategory = new Map<string, { id: string; text: string; category: string }[]>();

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const text = r.text.trim();
      const category = normalizeCategoryLabel(r.label);
      if (text.length < 40 || !category) {
        shortOrInvalidRemoved++;
        continue;
      }
      const normKey = text.toLowerCase().replace(/\s+/g, ' ').slice(0, 1000);
      const hash = crypto.createHash('sha1').update(normKey).digest('hex');
      if (seenHashes.has(hash)) {
        duplicatesRemoved++;
        continue;
      }
      seenHashes.add(hash);
      const bucket = byCategory.get(category);
      const item = { id: r.id, text, category };
      if (bucket) bucket.push(item);
      else byCategory.set(category, [item]);
    }

    // Remove ultra-rare classes (< 5 samples) so every class appears meaningfully
    let rareClassRemoved = 0;
    const classes: string[] = [];
    for (const [cat, bucket] of byCategory.entries()) {
      if (bucket.length < 5) {
        rareClassRemoved += bucket.length;
        byCategory.delete(cat);
      } else {
        classes.push(cat);
      }
    }
    classes.sort((a, b) => a.localeCompare(b));
    if (classes.length < 2) {
      throw new Error('Dataset does not contain enough labeled categories after cleaning.');
    }

    // Optional deterministic stratified cap for very large datasets
    const rand = mulberry32(payload.seed);
    let totalClean = 0;
    for (const c of classes) {
      const bucket = byCategory.get(c)!;
      shuffleInPlace(bucket, rand);
      totalClean += bucket.length;
    }

    if (payload.maxSamples && totalClean > payload.maxSamples) {
      const keepFrac = payload.maxSamples / totalClean;
      for (const c of classes) {
        const bucket = byCategory.get(c)!;
        const target = Math.max(5, Math.round(bucket.length * keepFrac));
        if (bucket.length > target) bucket.length = target;
      }
    }

    // 2. Stratified 70% train / 20% val / 10% test split
    const trainRows: CleanRow[] = [];
    const valRows: CleanRow[] = [];
    const testRows: CleanRow[] = [];
    const perClassTrainCount = new Int32Array(classes.length);
    const perClassValCount = new Int32Array(classes.length);
    const perClassTestCount = new Int32Array(classes.length);

    for (let cIdx = 0; cIdx < classes.length; cIdx++) {
      const cat = classes[cIdx];
      const bucket = byCategory.get(cat)!;
      const [nTr, nVa, nTe] = allocateStratifiedCounts(
        bucket.length,
        payload.trainRatio,
        payload.valRatio
      );
      perClassTrainCount[cIdx] = nTr;
      perClassValCount[cIdx] = nVa;
      perClassTestCount[cIdx] = nTe;

      for (let k = 0; k < nTr; k++) {
        trainRows.push({ ...bucket[k], label: cIdx });
      }
      for (let k = nTr; k < nTr + nVa; k++) {
        valRows.push({ ...bucket[k], label: cIdx });
      }
      for (let k = nTr + nVa; k < nTr + nVa + nTe; k++) {
        testRows.push({ ...bucket[k], label: cIdx });
      }
    }

    // Explicit disjointness verification (0 leakage guarantee)
    const trainIdSet = new Set(trainRows.map((r) => r.id));
    const valIdSet = new Set(valRows.map((r) => r.id));
    let overlap = false;
    for (const r of valRows) if (trainIdSet.has(r.id)) overlap = true;
    for (const r of testRows) if (trainIdSet.has(r.id) || valIdSet.has(r.id)) overlap = true;
    if (overlap) {
      throw new Error('Internal split integrity check failed: overlapping IDs detected.');
    }

    // 3. Pre-tokenize unigrams & bigrams once
    const trainUni = trainRows.map((r) => tokenizeFeatures(r.text, 1));
    const valUni = valRows.map((r) => tokenizeFeatures(r.text, 1));
    const testUni = testRows.map((r) => tokenizeFeatures(r.text, 1));

    const trainBi = trainRows.map((r) => tokenizeFeatures(r.text, 2));
    const valBi = valRows.map((r) => tokenizeFeatures(r.text, 2));
    const testBi = testRows.map((r) => tokenizeFeatures(r.text, 2));

    // Cache vectorizers fit strictly on the 70% training split
    const vecCache = new Map<
      string,
      { vec: Vectorizer; trainDocs: SparseDoc[]; valDocs: SparseDoc[] }
    >();

    const getVectorized = (ngrams: 1 | 2, maxFeatures: number) => {
      const key = `${ngrams}:${maxFeatures}`;
      const existing = vecCache.get(key);
      if (existing) return existing;
      const trToks = ngrams === 1 ? trainUni : trainBi;
      const vaToks = ngrams === 1 ? valUni : valBi;
      const minDf = trainRows.length > 4000 ? 3 : 2;
      const vec = fitVectorizer(trToks, ngrams, minDf, 0.85, maxFeatures);
      const trainDocs = trToks.map((t, idx) => transformTokens(t, vec, trainRows[idx].label));
      const valDocs = vaToks.map((t, idx) => transformTokens(t, vec, valRows[idx].label));
      const bundle = { vec, trainDocs, valDocs };
      vecCache.set(key, bundle);
      return bundle;
    };

    // 4. Train candidates strictly on 70% train split, select winner strictly on 20% val split
    const sweepSpecs = buildCandidateSweep(trainRows.length, classes.length);
    const sweepResults: CandidateResult[] = [];
    let bestScore = -1;
    let bestTieBreak = -1;
    let bestIdx = 0;
    let bestWeights: LinearModelWeights | null = null;
    let bestVec: Vectorizer | null = null;
    let bestValDocs: SparseDoc[] = [];

    for (let s = 0; s < sweepSpecs.length; s++) {
      const spec = sweepSpecs[s];
      const { vec, trainDocs, valDocs } = getVectorized(spec.ngrams, spec.maxFeatures);
      const t0 = Date.now();
      let model: LinearModelWeights;
      if (spec.algorithm === 'complement_nb') {
        model = trainComplementNB(trainDocs, classes.length, vec.vocab.length, spec.param);
      } else if (spec.algorithm === 'multinomial_nb') {
        model = trainMultinomialNB(trainDocs, classes.length, vec.vocab.length, spec.param);
      } else {
        model = trainLogisticRegressionSGD(
          trainDocs,
          classes.length,
          vec.vocab.length,
          spec.param,
          payload.seed + s * 17,
          spec.epochs ?? 16
        );
      }
      const trainTimeMs = Date.now() - t0;
      const valEval = evaluateModel(valDocs, model);

      sweepResults.push({
        id: spec.id,
        label: spec.label,
        algorithm: spec.algorithm,
        ngrams: spec.ngrams,
        regularizationOrAlpha: spec.param,
        maxFeatures: vec.vocab.length,
        trainTimeMs,
        valAccuracy: valEval.metrics.accuracy,
        valMacroF1: valEval.metrics.macroF1,
        valTop3Accuracy: valEval.metrics.top3Accuracy,
        selected: false,
      });

      if (
        valEval.metrics.macroF1 > bestScore ||
        (valEval.metrics.macroF1 === bestScore && valEval.metrics.accuracy > bestTieBreak)
      ) {
        bestScore = valEval.metrics.macroF1;
        bestTieBreak = valEval.metrics.accuracy;
        bestIdx = s;
        bestWeights = model;
        bestVec = vec;
        bestValDocs = valDocs;
      }
    }

    if (!bestWeights || !bestVec) {
      throw new Error('Failed to train any candidate classifier.');
    }
    sweepResults[bestIdx].selected = true;
    const winningSpec = sweepSpecs[bestIdx];

    // 5. Calibrate softmax temperature strictly on the 20% validation split
    const temperature = calibrateTemperature(bestValDocs, bestWeights);
    const valFinalEval = evaluateModel(bestValDocs, bestWeights);

    // 6. Final unbiased evaluation ONCE on the held-out 10% test split
    const teToks = bestVec.ngrams === 1 ? testUni : testBi;
    const testDocs = teToks.map((t, idx) => transformTokens(t, bestVec!, testRows[idx].label));
    const testEval = evaluateModel(testDocs, bestWeights);

    // Per-class report (using precomputed class mean weights for O(C*V) speed)
    const meanWeights = computeClassMeanWeights(bestWeights);
    const perClass: ClassMetricRow[] = classes.map((cat, c) => {
      const tp = testEval.tp[c];
      const fp = testEval.fp[c];
      const fn = testEval.fn[c];
      const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
      const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
      const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
      return {
        category: cat,
        trainCount: perClassTrainCount[c],
        valCount: perClassValCount[c],
        testCount: perClassTestCount[c],
        precision: round4(precision),
        recall: round4(recall),
        f1: round4(f1),
        topTerms: extractTopTermsForClass(c, bestWeights!, meanWeights, bestVec!.vocab, 6),
      };
    });
    perClass.sort((a, b) => b.f1 - a.f1 || b.testCount - a.testCount);

    // Top confusion pairs on the 10% test set
    const topConfusions: ConfusionPair[] = Array.from(testEval.confusions.entries())
      .map(([key, count]) => {
        const [aStr, pStr] = key.split(':');
        return {
          actual: classes[Number(aStr)],
          predicted: classes[Number(pStr)],
          count,
        };
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

    // Sample up to 60 held-out 10% test predictions (deterministic mix of correct & errors)
    const sampleIndices = testRows.map((_, idx) => idx);
    shuffleInPlace(sampleIndices, mulberry32(payload.seed ^ 0x517cc1b7));
    const chosenIndices = sampleIndices.slice(0, 60);
    const logitBuf = new Float64Array(classes.length);

    const testSamples: TestPredictionSample[] = chosenIndices.map((idx) => {
      const row = testRows[idx];
      const doc = testDocs[idx];
      computeLogits(doc, bestWeights!, logitBuf);
      const probs = softmaxFromLogits(logitBuf, temperature);
      const ranked = probs
        .map((probability, cIdx) => ({ category: classes[cIdx], probability: round4(probability) }))
        .sort((a, b) => b.probability - a.probability);
      const top = ranked[0];
      return {
        id: row.id,
        snippet: makeSnippet(row.text),
        actual: row.category,
        predicted: top.category,
        confidence: top.probability,
        correct: top.category === row.category,
        top3: ranked.slice(0, 3),
      };
    });

    const usedTotal = trainRows.length + valRows.length + testRows.length;
    const actualTrainPct = Math.round((trainRows.length / usedTotal) * 1000) / 10;
    const actualValPct = Math.round((valRows.length / usedTotal) * 1000) / 10;
    const actualTestPct = Math.round((100 - actualTrainPct - actualValPct) * 10) / 10;

    const splitSummary: SplitSummary = {
      requestedRatio: {
        train: payload.trainRatio,
        val: payload.valRatio,
        test: payload.testRatio,
      },
      actualRatio: {
        train: actualTrainPct,
        val: actualValPct,
        test: actualTestPct,
      },
      counts: {
        rawRows: rawCount,
        duplicatesRemoved,
        shortOrInvalidRemoved,
        rareClassRemoved,
        usedTotal,
        train: trainRows.length,
        val: valRows.length,
        test: testRows.length,
      },
      overlapVerifiedZero: true,
      seed: payload.seed,
      stratified: true,
      classCount: classes.length,
    };

    const datasetSpec: HfDatasetSpec = {
      id: cfg.id,
      label: cfg.label,
      description: cfg.description,
      license: cfg.license,
      language: cfg.language,
      approxRows: cfg.approxRows,
      approxClasses: cfg.approxClasses,
      cardUrl: cfg.cardUrl,
      textColumn: cfg.textColumn,
      labelColumn: cfg.labelColumn,
    };

    const report: TrainedModelReport = {
      modelId: `mdl_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      trainedAt: new Date().toISOString(),
      dataset: datasetSpec,
      dataSource: source,
      durationMs: Date.now() - startedAt,
      vocabularySize: bestVec.vocab.length,
      winningModel: {
        label: winningSpec.label,
        algorithm: winningSpec.algorithm,
        ngrams: bestVec.ngrams,
        regularizationOrAlpha: winningSpec.param,
        maxFeatures: bestVec.vocab.length,
        calibrationTemperature: temperature,
      },
      split: splitSummary,
      validationMetrics: valFinalEval.metrics,
      testMetrics: testEval.metrics,
      validationSweep: sweepResults,
      perClass,
      topConfusions,
      testSamples,
    };

    // Persist compact trained artifact & run history
    await fs.mkdir(DATA_DIR, { recursive: true });
    const artifact: PersistedModelArtifact = {
      version: 1,
      report,
      classes,
      ngrams: bestVec.ngrams,
      vocab: bestVec.vocab,
      idfBase64: float32ToBase64(bestVec.idf),
      weightsBase64: float32ToBase64(bestWeights.weights),
      biasBase64: float32ToBase64(bestWeights.bias),
      calibrationTemperature: temperature,
    };
    const modelPath = assertInsideDir(DATA_DIR, MODEL_FILE);
    const historyPath = assertInsideDir(DATA_DIR, HISTORY_FILE);
    await fs.writeFile(modelPath, JSON.stringify(artifact), 'utf8');

    trainingHistory = [toHistoryItem(report), ...trainingHistory].slice(0, MAX_HISTORY_ITEMS);
    await fs.writeFile(historyPath, JSON.stringify(trainingHistory, null, 2), 'utf8');

    activeModel = {
      report,
      classes,
      vectorizer: bestVec,
      weights: bestWeights,
      classMeanWeights: meanWeights,
      calibrationTemperature: temperature,
    };

    return report;
  } finally {
    trainingInProgress = false;
  }
}

export async function predictResumeCategory(text: string): Promise<ModelPredictionResponse> {
  await initializeClassifierStore();
  if (!activeModel) {
    throw Object.assign(
      new Error('No trained model is available yet. Train a model from the Model tab first.'),
      { statusCode: 404 }
    );
  }

  const trimmed = text.trim().slice(0, 60000);
  if (trimmed.length < 10) {
    throw Object.assign(new Error('Provide at least 10 characters of resume text to classify.'), {
      statusCode: 400,
    });
  }

  const { vectorizer, weights, classes, calibrationTemperature, classMeanWeights, report } =
    activeModel;
  const tokens = tokenizeFeatures(trimmed, vectorizer.ngrams);
  const doc = transformTokens(tokens, vectorizer, 0);
  const logits = new Float64Array(classes.length);
  computeLogits(doc, weights, logits);
  const probs = softmaxFromLogits(logits, calibrationTemperature);

  const ranked = probs
    .map((probability, idx) => ({
      idx,
      category: classes[idx],
      probability: round4(probability),
    }))
    .sort((a, b) => b.probability - a.probability);

  const top = ranked[0];
  const base = top.idx * weights.vocabSize;
  const contributions: { term: string; weight: number }[] = [];
  for (let i = 0; i < doc.indices.length; i++) {
    const featIdx = doc.indices[i];
    const tfidfVal = doc.values[i];
    const delta = weights.weights[base + featIdx] - classMeanWeights[featIdx];
    const contrib = tfidfVal * delta;
    if (contrib > 0) {
      contributions.push({
        term: vectorizer.vocab[featIdx],
        weight: round4(contrib),
      });
    }
  }
  contributions.sort((a, b) => b.weight - a.weight);

  return {
    modelId: report.modelId,
    datasetId: report.dataset.id,
    datasetLabel: report.dataset.label,
    winningLabel: report.winningModel.label,
    topCategory: top.category,
    confidence: top.probability,
    tokenCount: doc.indices.length,
    predictions: ranked.slice(0, 5).map(({ category, probability }) => ({ category, probability })),
    matchedTerms: contributions.slice(0, 10),
  };
}
