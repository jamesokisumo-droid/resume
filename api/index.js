// server/app.ts
import "dotenv/config";
import express from "express";
import path3 from "node:path";
import multer from "multer";
import { GoogleGenAI } from "@google/genai";

// src/types/resume.ts
var SENIORITY_LEVELS = [
  "Intern",
  "Junior",
  "Mid-Level",
  "Senior",
  "Lead",
  "Executive",
  "Unspecified"
];
var SKILL_CATEGORIES = [
  "Technical",
  "Tools",
  "Domain",
  "Languages",
  "Soft Skills"
];
var SUPPORTED_LANGUAGES = ["en", "es", "fr"];
var DETECTED_LANGUAGES = ["en", "es", "fr", "other"];

// src/lib/validation.ts
var RESUME_LIMITS = {
  idPattern: /^[a-zA-Z0-9_\-]+$/,
  maxIdLength: 128,
  maxFileName: 200,
  maxMimeType: 120,
  maxFileSize: 10 * 1024 * 1024,
  // 10485760 bytes
  maxFullName: 120,
  maxHeadline: 200,
  maxEmail: 200,
  maxPhone: 60,
  maxLocation: 160,
  maxLinks: 5,
  maxLinkLength: 300,
  maxSummary: 2e3,
  maxYearsExperience: 70,
  maxSkills: 40,
  maxSkillName: 80,
  maxSkillYears: 50,
  maxExperience: 20,
  maxCompany: 140,
  maxRole: 140,
  maxExpLocation: 120,
  maxDateStr: 40,
  maxDurationMonths: 840,
  maxHighlights: 8,
  maxHighlightLength: 400,
  maxEducation: 10,
  maxInstitution: 160,
  maxDegree: 140,
  maxField: 140,
  maxCertifications: 15,
  maxCertificationLength: 160,
  maxSpokenLanguages: 10,
  maxSpokenLanguageLength: 60,
  maxNotes: 4e3,
  maxPastedText: 15e4
};
var SUPPORTED_RESUME_EXTENSIONS = [
  ".pdf",
  ".docx",
  ".odt",
  ".rtf",
  ".html",
  ".htm",
  ".txt",
  ".md",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp"
];
var SUPPORTED_EXT_SET = new Set(SUPPORTED_RESUME_EXTENSIONS);
function cleanString(value, maxLen) {
  if (typeof value !== "string") return "";
  return value.replace(/\u0000/g, "").trim().slice(0, maxLen);
}
function clampNumber(value, min, max, decimals = 1) {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return min;
  const clamped = Math.min(max, Math.max(min, num));
  const factor = Math.pow(10, decimals);
  return Math.round(clamped * factor) / factor;
}
function sanitizeHttpUrl(value) {
  const raw = cleanString(value, RESUME_LIMITS.maxLinkLength);
  if (!raw) return "";
  const withScheme = /^https?:\/\//i.test(raw) ? raw : /^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(raw) ? `https://${raw}` : "";
  if (!withScheme) return "";
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.toString().slice(0, RESUME_LIMITS.maxLinkLength);
  } catch {
    return "";
  }
}
function normalizeSeniority(value) {
  if (typeof value === "string" && SENIORITY_LEVELS.includes(value)) {
    return value;
  }
  return "Unspecified";
}
function normalizeSkillCategory(value) {
  if (typeof value === "string" && SKILL_CATEGORIES.includes(value)) {
    return value;
  }
  return "Technical";
}
function normalizeSupportedLanguage(value) {
  if (typeof value === "string" && SUPPORTED_LANGUAGES.includes(value)) {
    return value;
  }
  return null;
}
function normalizeDetectedLanguage(value) {
  if (typeof value === "string" && DETECTED_LANGUAGES.includes(value)) {
    return value;
  }
  return "other";
}
function normalizeSourceHint(value) {
  if (value === "auto") return "auto";
  return normalizeSupportedLanguage(value) ?? "auto";
}
function normalizeTargetLanguage(value) {
  if (value === "original") return "original";
  return normalizeSupportedLanguage(value) ?? "original";
}
function deriveSkillNames(skills) {
  const seen = /* @__PURE__ */ new Set();
  const names = [];
  for (const skill of skills) {
    const key = cleanString(skill.name, RESUME_LIMITS.maxSkillName).toLowerCase();
    if (key && !seen.has(key)) {
      seen.add(key);
      names.push(key);
      if (names.length >= RESUME_LIMITS.maxSkills) break;
    }
  }
  return names;
}
function sanitizeParsedResume(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const linksSeen = /* @__PURE__ */ new Set();
  const links = [];
  if (Array.isArray(obj.links)) {
    for (const item of obj.links) {
      const safe = sanitizeHttpUrl(item);
      if (safe && !linksSeen.has(safe.toLowerCase())) {
        linksSeen.add(safe.toLowerCase());
        links.push(safe);
        if (links.length >= RESUME_LIMITS.maxLinks) break;
      }
    }
  }
  const skillSeen = /* @__PURE__ */ new Set();
  const skills = [];
  if (Array.isArray(obj.skills)) {
    for (const item of obj.skills) {
      if (!item || typeof item !== "object") continue;
      const s = item;
      const name = cleanString(s.name, RESUME_LIMITS.maxSkillName);
      if (!name) continue;
      const key = name.toLowerCase();
      if (skillSeen.has(key)) continue;
      skillSeen.add(key);
      skills.push({
        name,
        category: normalizeSkillCategory(s.category),
        yearsMentioned: clampNumber(s.yearsMentioned, 0, RESUME_LIMITS.maxSkillYears, 1)
      });
      if (skills.length >= RESUME_LIMITS.maxSkills) break;
    }
  }
  const experience = [];
  if (Array.isArray(obj.experience)) {
    for (const item of obj.experience) {
      if (!item || typeof item !== "object") continue;
      const e = item;
      const company = cleanString(e.company, RESUME_LIMITS.maxCompany);
      const role = cleanString(e.role, RESUME_LIMITS.maxRole);
      if (!company && !role) continue;
      const highlights = [];
      if (Array.isArray(e.highlights)) {
        for (const h of e.highlights) {
          const text = cleanString(h, RESUME_LIMITS.maxHighlightLength);
          if (text) {
            highlights.push(text);
            if (highlights.length >= RESUME_LIMITS.maxHighlights) break;
          }
        }
      }
      experience.push({
        company,
        role,
        location: cleanString(e.location, RESUME_LIMITS.maxExpLocation),
        startDate: cleanString(e.startDate, RESUME_LIMITS.maxDateStr),
        endDate: cleanString(e.endDate, RESUME_LIMITS.maxDateStr),
        isCurrent: Boolean(e.isCurrent),
        durationMonths: clampNumber(e.durationMonths, 0, RESUME_LIMITS.maxDurationMonths, 0),
        highlights
      });
      if (experience.length >= RESUME_LIMITS.maxExperience) break;
    }
  }
  const education = [];
  if (Array.isArray(obj.education)) {
    for (const item of obj.education) {
      if (!item || typeof item !== "object") continue;
      const ed = item;
      const institution = cleanString(ed.institution, RESUME_LIMITS.maxInstitution);
      const degree = cleanString(ed.degree, RESUME_LIMITS.maxDegree);
      if (!institution && !degree) continue;
      education.push({
        institution,
        degree,
        field: cleanString(ed.field, RESUME_LIMITS.maxField),
        graduationDate: cleanString(ed.graduationDate, RESUME_LIMITS.maxDateStr)
      });
      if (education.length >= RESUME_LIMITS.maxEducation) break;
    }
  }
  const certifications = [];
  if (Array.isArray(obj.certifications)) {
    const seen = /* @__PURE__ */ new Set();
    for (const c of obj.certifications) {
      const text = cleanString(c, RESUME_LIMITS.maxCertificationLength);
      if (text && !seen.has(text.toLowerCase())) {
        seen.add(text.toLowerCase());
        certifications.push(text);
        if (certifications.length >= RESUME_LIMITS.maxCertifications) break;
      }
    }
  }
  const spokenLanguages = [];
  if (Array.isArray(obj.spokenLanguages)) {
    const seen = /* @__PURE__ */ new Set();
    for (const l of obj.spokenLanguages) {
      const text = cleanString(l, RESUME_LIMITS.maxSpokenLanguageLength);
      if (text && !seen.has(text.toLowerCase())) {
        seen.add(text.toLowerCase());
        spokenLanguages.push(text);
        if (spokenLanguages.length >= RESUME_LIMITS.maxSpokenLanguages) break;
      }
    }
  }
  const fullName = cleanString(obj.fullName, RESUME_LIMITS.maxFullName) || "Unnamed Candidate";
  const sourceLanguage = normalizeDetectedLanguage(obj.sourceLanguage ?? obj.detectedLanguage);
  const rawContentLang = obj.contentLanguage;
  const contentLanguage = rawContentLang !== void 0 ? normalizeDetectedLanguage(rawContentLang) : sourceLanguage;
  return {
    fullName,
    headline: cleanString(obj.headline, RESUME_LIMITS.maxHeadline),
    email: cleanString(obj.email, RESUME_LIMITS.maxEmail),
    phone: cleanString(obj.phone, RESUME_LIMITS.maxPhone),
    location: cleanString(obj.location, RESUME_LIMITS.maxLocation),
    links,
    summary: cleanString(obj.summary, RESUME_LIMITS.maxSummary),
    totalYearsExperience: clampNumber(obj.totalYearsExperience, 0, RESUME_LIMITS.maxYearsExperience, 1),
    seniorityLevel: normalizeSeniority(obj.seniorityLevel),
    skills,
    skillNames: deriveSkillNames(skills),
    experience,
    education,
    certifications,
    spokenLanguages,
    sourceLanguage,
    contentLanguage
  };
}
function sanitizeTranslationContent(raw) {
  const full = sanitizeParsedResume(raw);
  return {
    headline: full.headline,
    location: full.location,
    summary: full.summary,
    skills: full.skills,
    skillNames: full.skillNames,
    experience: full.experience,
    education: full.education,
    certifications: full.certifications,
    spokenLanguages: full.spokenLanguages
  };
}

// server/classifier.ts
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var ROOT_DIR = path.resolve(__dirname, "..");
var BUNDLED_DATA_DIRS = [
  path.resolve(ROOT_DIR, "data"),
  path.resolve(process.cwd(), "data")
];
var IS_VERCEL = Boolean(process.env.VERCEL);
var DATA_DIR = IS_VERCEL ? path.join(os.tmpdir(), "docket-data") : BUNDLED_DATA_DIRS[0];
var CACHE_DIR = path.resolve(DATA_DIR, "hf-cache");
var MODEL_FILE = path.resolve(DATA_DIR, "trained-model.json");
var HISTORY_FILE = path.resolve(DATA_DIR, "training-history.json");
var MAX_DOWNLOAD_BYTES = 120 * 1024 * 1024;
var FETCH_TIMEOUT_MS = 45e3;
var MAX_HISTORY_ITEMS = 12;
var DATASET_CONFIGS = [
  {
    id: "opensporks/resumes",
    label: "OpenSporks Resumes (24 Categories)",
    description: "Public-domain corpus of 2,483 real-world resumes spanning 24 job disciplines including IT, Engineering, Finance, HR, Healthcare, and Sales.",
    license: "CC0-1.0",
    language: "English",
    approxRows: 2483,
    approxClasses: 24,
    cardUrl: "https://huggingface.co/datasets/opensporks/resumes",
    downloadUrl: "https://huggingface.co/datasets/opensporks/resumes/resolve/main/Resume/Resume.csv",
    cacheFileName: "opensporks_resumes.csv",
    textColumn: "Resume_str",
    labelColumn: "Category",
    idColumn: "ID"
  },
  {
    id: "ahmedheakl/resume-atlas",
    label: "Resume Atlas (43 Categories)",
    description: "Large MIT-licensed collection of 13,389 categorized resumes across 43 specialized technical, business, creative, and operations tracks.",
    license: "MIT",
    language: "English",
    approxRows: 13389,
    approxClasses: 43,
    cardUrl: "https://huggingface.co/datasets/ahmedheakl/resume-atlas",
    downloadUrl: "https://huggingface.co/datasets/ahmedheakl/resume-atlas/resolve/main/train.csv",
    cacheFileName: "ahmedheakl_resume_atlas.csv",
    textColumn: "Text",
    labelColumn: "Category"
  },
  {
    id: "AzharAli05/Resume-Screening-Dataset",
    label: "Resume Screening Dataset (45 Roles)",
    description: "10,173 resumes labeled across 45 modern job roles such as Cloud Engineer, UX Designer, AI Researcher, and Mobile App Developer.",
    license: "Public (HF Hub)",
    language: "English",
    approxRows: 10173,
    approxClasses: 45,
    cardUrl: "https://huggingface.co/datasets/AzharAli05/Resume-Screening-Dataset",
    downloadUrl: "https://huggingface.co/datasets/AzharAli05/Resume-Screening-Dataset/resolve/main/dataset.csv",
    cacheFileName: "azharali05_resume_screening.csv",
    textColumn: "Resume",
    labelColumn: "Role"
  }
];
var ALLOWED_DATASETS = DATASET_CONFIGS.map((cfg) => ({
  id: cfg.id,
  label: cfg.label,
  description: cfg.description,
  license: cfg.license,
  language: cfg.language,
  approxRows: cfg.approxRows,
  approxClasses: cfg.approxClasses,
  cardUrl: cfg.cardUrl,
  textColumn: cfg.textColumn,
  labelColumn: cfg.labelColumn
}));
var DEFAULT_DATASET_ID = "opensporks/resumes";
var DATASET_BY_ID = new Map(
  DATASET_CONFIGS.map((cfg) => [cfg.id, cfg])
);
var STOPWORDS = /* @__PURE__ */ new Set([
  "a",
  "about",
  "above",
  "across",
  "after",
  "again",
  "against",
  "all",
  "also",
  "am",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "because",
  "been",
  "before",
  "being",
  "below",
  "between",
  "both",
  "but",
  "by",
  "can",
  "city",
  "company",
  "could",
  "current",
  "date",
  "did",
  "do",
  "does",
  "doing",
  "down",
  "during",
  "each",
  "etc",
  "few",
  "for",
  "from",
  "further",
  "had",
  "has",
  "have",
  "having",
  "he",
  "her",
  "here",
  "hers",
  "herself",
  "him",
  "himself",
  "his",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "itself",
  "just",
  "may",
  "me",
  "more",
  "most",
  "my",
  "myself",
  "name",
  "new",
  "no",
  "nor",
  "not",
  "now",
  "of",
  "off",
  "on",
  "once",
  "one",
  "only",
  "or",
  "other",
  "our",
  "ours",
  "ourselves",
  "out",
  "over",
  "own",
  "per",
  "present",
  "same",
  "she",
  "should",
  "so",
  "some",
  "state",
  "such",
  "than",
  "that",
  "the",
  "their",
  "theirs",
  "them",
  "themselves",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "through",
  "to",
  "too",
  "two",
  "under",
  "until",
  "up",
  "upon",
  "us",
  "use",
  "used",
  "using",
  "very",
  "via",
  "was",
  "we",
  "well",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "who",
  "whom",
  "why",
  "will",
  "with",
  "within",
  "without",
  "would",
  "year",
  "years",
  "you",
  "your",
  "yours",
  "yourself",
  "yourselves",
  "jan",
  "january",
  "feb",
  "february",
  "mar",
  "march",
  "apr",
  "april",
  "jun",
  "june",
  "jul",
  "july",
  "aug",
  "august",
  "sep",
  "sept",
  "september",
  "oct",
  "october",
  "nov",
  "november",
  "dec",
  "december",
  "month",
  "months",
  "day",
  "days",
  "including",
  "included",
  "various",
  "multiple",
  "skills",
  "experience",
  "summary",
  "work",
  "worked",
  "working",
  "job",
  "responsibilities",
  "duties",
  "position",
  "role"
]);
var ACRONYMS = /* @__PURE__ */ new Set([
  "HR",
  "IT",
  "BPO",
  "UI",
  "UX",
  "AI",
  "ML",
  "QA",
  "SEO",
  "ERP",
  "SAP",
  "SQL",
  "PR",
  "ETL",
  "BI",
  "IOS",
  "PHP",
  "AWS",
  "CRM",
  "CEO",
  "CFO",
  "CTO",
  "COO",
  "VP",
  "R&D",
  "NLP",
  "API",
  "SRE",
  "DB"
]);
function normalizeCategoryLabel(raw) {
  const cleaned = raw.replace(/[_/]+/g, " / ").replace(/-+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  return cleaned.split(" ").map((word) => {
    if (word === "/" || word === "&") return word;
    const upper = word.toUpperCase();
    if (ACRONYMS.has(upper)) return upper;
    if (word.toLowerCase() === "devops") return "DevOps";
    if (word.toLowerCase() === "and" || word.toLowerCase() === "of") return word.toLowerCase();
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  }).join(" ");
}
function assertInsideDir(baseDir, targetPath) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error("Resolved path escapes allowed data directory.");
  }
  return resolvedTarget;
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 1831565813 >>> 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function shuffleInPlace(arr, rand) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}
function parseCsvSelected(content, textColName, labelColName, idColName) {
  const n = content.length;
  let i = 0;
  if (n > 0 && content.charCodeAt(0) === 65279) i = 1;
  const readRow = (keepSet2) => {
    const out = [];
    let col = 0;
    while (i < n) {
      const keep = keepSet2 === null || keepSet2.has(col);
      let val = "";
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
  const keepSet = /* @__PURE__ */ new Set([textIdx, labelIdx]);
  if (idIdx >= 0) keepSet.add(idIdx);
  const rows = [];
  let rawCount = 0;
  while (i < n) {
    const r = readRow(keepSet);
    if (r.length <= Math.max(textIdx, labelIdx)) continue;
    rawCount++;
    const rawId = idIdx >= 0 ? (r[idIdx] || "").trim() : "";
    const id = rawId ? `${rawId}` : `row_${rawCount}`;
    rows.push({
      id: `${id}_${rawCount}`,
      text: r[textIdx] || "",
      label: r[labelIdx] || ""
    });
  }
  return { rows, rawCount };
}
function tokenizeUnigrams(text) {
  const lower = text.toLowerCase();
  const matches = lower.match(/[a-z][a-z0-9.+#-]{1,28}/g);
  if (!matches) return [];
  const tokens = [];
  for (let i = 0; i < matches.length; i++) {
    let tok = matches[i].replace(/^[.-]+|[.-]+$/g, "");
    if (tok.length < 2) continue;
    if (STOPWORDS.has(tok)) continue;
    if (/^\d+(\.\d+)?$/.test(tok)) continue;
    tokens.push(tok);
    if (tokens.length >= 1200) break;
  }
  return tokens;
}
function tokenizeFeatures(text, ngrams) {
  const uni = tokenizeUnigrams(text);
  if (ngrams === 1 || uni.length < 2) return uni;
  const out = uni.slice();
  const limit = Math.min(uni.length - 1, 600);
  for (let i = 0; i < limit; i++) {
    out.push(`${uni[i]} ${uni[i + 1]}`);
  }
  return out;
}
function fitVectorizer(tokenLists, ngrams, minDf, maxDfRatio, maxFeatures) {
  const nDocs = tokenLists.length;
  const df = /* @__PURE__ */ new Map();
  for (let d = 0; d < nDocs; d++) {
    const toks = tokenLists[d];
    const seen = /* @__PURE__ */ new Set();
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (!seen.has(t)) {
        seen.add(t);
        df.set(t, (df.get(t) ?? 0) + 1);
      }
    }
  }
  const maxDf = Math.max(minDf, Math.floor(nDocs * maxDfRatio));
  const candidates = [];
  for (const [term, count] of df.entries()) {
    if (count >= minDf && count <= maxDf) {
      candidates.push([term, count]);
    }
  }
  candidates.sort((a, b) => b[1] !== a[1] ? b[1] - a[1] : a[0] < b[0] ? -1 : 1);
  const selected = candidates.slice(0, maxFeatures);
  const vocab = new Array(selected.length);
  const idf = new Float32Array(selected.length);
  const vocabIndex = /* @__PURE__ */ new Map();
  for (let i = 0; i < selected.length; i++) {
    const [term, count] = selected[i];
    vocab[i] = term;
    vocabIndex.set(term, i);
    idf[i] = Math.log((1 + nDocs) / (1 + count)) + 1;
  }
  return { vocab, vocabIndex, idf, ngrams };
}
function transformTokens(toks, vec, label) {
  const counts = /* @__PURE__ */ new Map();
  for (let i = 0; i < toks.length; i++) {
    const idx = vec.vocabIndex.get(toks[i]);
    if (idx !== void 0) {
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
function trainMultinomialNB(docs, numClasses, vocabSize, alpha) {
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
function trainComplementNB(docs, numClasses, vocabSize, alpha) {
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
      const w = logDenom - Math.log(comp);
      weights[base + j] = w;
      normSq += w * w;
    }
    const inv = normSq > 0 ? 1 / Math.sqrt(normSq) : 1;
    for (let j = 0; j < vocabSize; j++) {
      weights[base + j] *= inv;
    }
    bias[c] = 0;
  }
  return { weights, bias, numClasses, vocabSize };
}
function trainLogisticRegressionSGD(docs, numClasses, vocabSize, l2Lambda, seed, epochs) {
  const weights = new Float32Array(numClasses * vocabSize);
  const bias = new Float32Array(numClasses);
  const logits = new Float64Array(numClasses);
  const probs = new Float64Array(numClasses);
  const order = new Int32Array(docs.length);
  for (let i = 0; i < docs.length; i++) order[i] = i;
  const rand = mulberry32(seed ^ 2654435769);
  const baseLr = 2.2;
  const n = docs.length;
  const totalSteps = Math.max(1, epochs * n);
  let scale = 1;
  const applyScale = () => {
    if (scale === 1) return;
    for (let i = 0; i < weights.length; i++) {
      weights[i] *= scale;
    }
    scale = 1;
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
function computeLogits(doc, model, out) {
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
function softmaxFromLogits(logits, temperature) {
  const invT = 1 / Math.max(1e-3, temperature);
  let maxVal = -Infinity;
  for (let i = 0; i < logits.length; i++) {
    const s = logits[i] * invT;
    if (s > maxVal) maxVal = s;
  }
  const exps = new Array(logits.length);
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
function calibrateTemperature(docs, model) {
  if (docs.length === 0) return 1;
  const allLogits = new Array(docs.length);
  for (let i = 0; i < docs.length; i++) {
    const buf = new Float64Array(model.numClasses);
    computeLogits(docs[i], model, buf);
    allLogits[i] = buf;
  }
  const temps = [
    0.05,
    0.08,
    0.12,
    0.18,
    0.25,
    0.35,
    0.5,
    0.7,
    1,
    1.4,
    2,
    3,
    5,
    8,
    12
  ];
  let bestT = 1;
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
function evaluateModel(docs, model) {
  const C = model.numClasses;
  const tp = new Int32Array(C);
  const fp = new Int32Array(C);
  const fn = new Int32Array(C);
  const support = new Int32Array(C);
  const confusions = /* @__PURE__ */ new Map();
  const logits = new Float64Array(C);
  let correct = 0;
  let top3Correct = 0;
  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    const actual = doc.label;
    support[actual]++;
    computeLogits(doc, model, logits);
    let b1 = -1;
    let b2 = -1;
    let b3 = -1;
    let v1 = -Infinity;
    let v2 = -Infinity;
    let v3 = -Infinity;
    for (let c = 0; c < C; c++) {
      const v = logits[c];
      if (v > v1) {
        v3 = v2;
        b3 = b2;
        v2 = v1;
        b2 = b1;
        v1 = v;
        b1 = c;
      } else if (v > v2) {
        v3 = v2;
        b3 = b2;
        v2 = v;
        b2 = c;
      } else if (v > v3) {
        v3 = v;
        b3 = c;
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
    const f1 = p + r > 0 ? 2 * p * r / (p + r) : 0;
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
      weightedF1: round4(weightedF1)
    },
    tp,
    fp,
    fn,
    support,
    confusions
  };
}
function round4(n) {
  return Math.round(n * 1e4) / 1e4;
}
function extractTopTermsForClass(classIdx, model, classMeanWeights, vocab, limit = 6) {
  const { weights, vocabSize } = model;
  const base = classIdx * vocabSize;
  const scored = [];
  for (let j = 0; j < vocabSize; j++) {
    const delta = weights[base + j] - classMeanWeights[j];
    if (delta > 0) scored.push([j, delta]);
  }
  scored.sort((a, b) => b[1] - a[1]);
  return scored.slice(0, limit).map(([idx]) => vocab[idx]);
}
function float32ToBase64(arr) {
  return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString("base64");
}
function base64ToFloat32(b64) {
  const buf = Buffer.from(b64, "base64");
  const ab = new ArrayBuffer(buf.byteLength);
  new Uint8Array(ab).set(buf);
  return new Float32Array(ab);
}
function computeClassMeanWeights(model) {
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
function allocateStratifiedCounts(count, trainRatio, valRatio) {
  const exactTrain = count * trainRatio / 100;
  const exactVal = count * valRatio / 100;
  const exactTest = count - exactTrain - exactVal;
  let tr = Math.floor(exactTrain);
  let va = Math.floor(exactVal);
  let te = Math.floor(exactTest);
  let rem = count - (tr + va + te);
  const remainders = [
    [0, exactTrain - tr],
    [1, exactVal - va],
    [2, exactTest - te]
  ];
  remainders.sort((a, b) => b[1] - a[1]);
  for (let i = 0; i < rem; i++) {
    const slot = remainders[i][0];
    if (slot === 0) tr++;
    else if (slot === 1) va++;
    else te++;
  }
  if (tr === 0 && count >= 1) {
    tr = 1;
    if (va > te && va > 0) va--;
    else if (te > 0) te--;
  }
  return [tr, va, te];
}
async function fetchDatasetCsv(cfg, forceRefresh) {
  await fs.mkdir(CACHE_DIR, { recursive: true });
  const cachePath = assertInsideDir(CACHE_DIR, path.join(CACHE_DIR, cfg.cacheFileName));
  if (!forceRefresh) {
    try {
      const stat = await fs.stat(cachePath);
      if (stat.isFile() && stat.size > 1e3 && stat.size <= MAX_DOWNLOAD_BYTES) {
        const csv = await fs.readFile(cachePath, "utf8");
        return { csv, source: "huggingface_cache" };
      }
    } catch {
    }
  }
  const parsedUrl = new URL(cfg.downloadUrl);
  if (parsedUrl.protocol !== "https:" || parsedUrl.hostname !== "huggingface.co") {
    throw new Error("Dataset URL is outside the allowed Hugging Face host.");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(cfg.downloadUrl, {
      signal: controller.signal,
      headers: { "User-Agent": "docket-resume-trainer/1.0" }
    });
    if (!res.ok) {
      throw new Error(`Hugging Face returned HTTP ${res.status} for ${cfg.id}.`);
    }
    const contentLength = Number(res.headers.get("content-length") || "0");
    if (contentLength > MAX_DOWNLOAD_BYTES) {
      throw new Error("Dataset file exceeds the maximum allowed size (120 MB).");
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > MAX_DOWNLOAD_BYTES) {
      throw new Error("Downloaded dataset file is empty or exceeds size limits.");
    }
    const csv = buf.toString("utf8");
    await fs.writeFile(cachePath, csv, "utf8");
    return { csv, source: "huggingface_live" };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("Downloading the dataset from Hugging Face timed out. Please try again.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
function buildCandidateSweep(trainCount, classCount) {
  const scale = trainCount * classCount;
  const lrEpochs = scale > 25e4 ? 8 : scale > 1e5 ? 12 : 18;
  const maxFeatBi = trainCount > 6e3 ? 6e3 : 8e3;
  const maxFeatUni = 5e3;
  return [
    {
      id: "cnb_uni_05",
      label: "Complement NB (unigram, \u03B1=0.5)",
      algorithm: "complement_nb",
      ngrams: 1,
      param: 0.5,
      maxFeatures: maxFeatUni
    },
    {
      id: "cnb_bi_03",
      label: "Complement NB (1\u20132 gram, \u03B1=0.3)",
      algorithm: "complement_nb",
      ngrams: 2,
      param: 0.3,
      maxFeatures: maxFeatBi
    },
    {
      id: "mnb_bi_01",
      label: "Multinomial NB (1\u20132 gram, \u03B1=0.1)",
      algorithm: "multinomial_nb",
      ngrams: 2,
      param: 0.1,
      maxFeatures: maxFeatBi
    },
    {
      id: "lr_uni_5e5",
      label: "Logistic Regression (unigram, L2=5e-5)",
      algorithm: "logistic_regression",
      ngrams: 1,
      param: 5e-5,
      maxFeatures: maxFeatUni,
      epochs: lrEpochs
    },
    {
      id: "lr_bi_15e6",
      label: "Logistic Regression (1\u20132 gram, L2=1.5e-5)",
      algorithm: "logistic_regression",
      ngrams: 2,
      param: 15e-6,
      maxFeatures: maxFeatBi,
      epochs: lrEpochs
    },
    {
      id: "lr_bi_5e5",
      label: "Logistic Regression (1\u20132 gram, L2=5e-5)",
      algorithm: "logistic_regression",
      ngrams: 2,
      param: 5e-5,
      maxFeatures: maxFeatBi,
      epochs: lrEpochs
    },
    {
      id: "lr_bi_2e4",
      label: "Logistic Regression (1\u20132 gram, L2=2e-4)",
      algorithm: "logistic_regression",
      ngrams: 2,
      param: 2e-4,
      maxFeatures: maxFeatBi,
      epochs: lrEpochs
    }
  ];
}
function makeSnippet(text) {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= 220) return collapsed;
  return `${collapsed.slice(0, 217).trimEnd()}...`;
}
var activeModel = null;
var trainingHistory = [];
var initialized = false;
var trainingInProgress = false;
async function readFirstExisting(filePaths) {
  let lastErr;
  const seen = /* @__PURE__ */ new Set();
  for (const filePath of filePaths) {
    if (seen.has(filePath)) continue;
    seen.add(filePath);
    try {
      return await fs.readFile(filePath, "utf8");
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error("File not found.");
}
async function initializeClassifierStore() {
  if (initialized) return;
  initialized = true;
  try {
    const raw = await readFirstExisting([
      MODEL_FILE,
      ...BUNDLED_DATA_DIRS.map((dir) => path.resolve(dir, "trained-model.json"))
    ]);
    const artifact = JSON.parse(raw);
    if (artifact && artifact.version === 1 && Array.isArray(artifact.vocab) && Array.isArray(artifact.classes)) {
      const vocabIndex = /* @__PURE__ */ new Map();
      for (let i = 0; i < artifact.vocab.length; i++) {
        vocabIndex.set(artifact.vocab[i], i);
      }
      const idf = base64ToFloat32(artifact.idfBase64);
      const weightsArr = base64ToFloat32(artifact.weightsBase64);
      const biasArr = base64ToFloat32(artifact.biasBase64);
      const numClasses = artifact.classes.length;
      const vocabSize = artifact.vocab.length;
      if (idf.length === vocabSize && weightsArr.length === numClasses * vocabSize && biasArr.length === numClasses) {
        const modelWeights = {
          weights: weightsArr,
          bias: biasArr,
          numClasses,
          vocabSize
        };
        activeModel = {
          report: artifact.report,
          classes: artifact.classes,
          vectorizer: { vocab: artifact.vocab, vocabIndex, idf, ngrams: artifact.ngrams },
          weights: modelWeights,
          classMeanWeights: computeClassMeanWeights(modelWeights),
          calibrationTemperature: artifact.calibrationTemperature || 1
        };
      }
    }
  } catch {
    activeModel = null;
  }
  try {
    const rawHist = await readFirstExisting([
      HISTORY_FILE,
      ...BUNDLED_DATA_DIRS.map((dir) => path.resolve(dir, "training-history.json"))
    ]);
    const parsed = JSON.parse(rawHist);
    if (Array.isArray(parsed)) {
      trainingHistory = parsed.slice(0, MAX_HISTORY_ITEMS);
    }
  } catch {
    trainingHistory = activeModel ? [toHistoryItem(activeModel.report)] : [];
  }
}
function toHistoryItem(report) {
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
    durationMs: report.durationMs
  };
}
async function getClassifierStatus() {
  await initializeClassifierStore();
  return {
    hasModel: activeModel !== null,
    isTraining: trainingInProgress,
    activeReport: activeModel ? activeModel.report : null,
    history: trainingHistory,
    datasets: ALLOWED_DATASETS
  };
}
function validateTrainRequest(body) {
  const obj = body && typeof body === "object" ? body : {};
  const datasetId = typeof obj.datasetId === "string" && obj.datasetId.trim() ? obj.datasetId.trim() : DEFAULT_DATASET_ID;
  if (!DATASET_BY_ID.has(datasetId)) {
    throw Object.assign(new Error("Unsupported dataset selection."), { statusCode: 400 });
  }
  const trainRatio = Math.round(Number(obj.trainRatio ?? 70));
  const valRatio = Math.round(Number(obj.valRatio ?? 20));
  const testRatio = Math.round(Number(obj.testRatio ?? 10));
  if (!Number.isFinite(trainRatio) || !Number.isFinite(valRatio) || !Number.isFinite(testRatio) || trainRatio < 40 || trainRatio > 90 || valRatio < 5 || valRatio > 40 || testRatio < 5 || testRatio > 40 || trainRatio + valRatio + testRatio !== 100) {
    throw Object.assign(
      new Error("Split ratios must be whole numbers summing to 100% (e.g. 70 / 20 / 10)."),
      { statusCode: 400 }
    );
  }
  const rawSeed = Number(obj.seed ?? 42);
  const seed = Number.isFinite(rawSeed) ? Math.max(1, Math.min(999999, Math.round(rawSeed))) : 42;
  const rawMax = obj.maxSamples !== void 0 ? Number(obj.maxSamples) : void 0;
  const maxSamples = rawMax !== void 0 && Number.isFinite(rawMax) ? Math.max(500, Math.min(15e3, Math.round(rawMax))) : void 0;
  const forceRefresh = obj.forceRefresh === true;
  return { datasetId, trainRatio, valRatio, testRatio, seed, maxSamples, forceRefresh };
}
async function trainClassifier(payload) {
  await initializeClassifierStore();
  if (trainingInProgress) {
    throw Object.assign(new Error("A training run is already in progress. Please wait for it to finish."), {
      statusCode: 409
    });
  }
  const cfg = DATASET_BY_ID.get(payload.datasetId);
  if (!cfg) {
    throw Object.assign(new Error("Unsupported dataset selection."), { statusCode: 400 });
  }
  trainingInProgress = true;
  const startedAt = Date.now();
  try {
    const { csv, source } = await fetchDatasetCsv(cfg, Boolean(payload.forceRefresh));
    const { rows, rawCount } = parseCsvSelected(csv, cfg.textColumn, cfg.labelColumn, cfg.idColumn);
    const seenHashes = /* @__PURE__ */ new Set();
    let shortOrInvalidRemoved = 0;
    let duplicatesRemoved = 0;
    const byCategory = /* @__PURE__ */ new Map();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const text = r.text.trim();
      const category = normalizeCategoryLabel(r.label);
      if (text.length < 40 || !category) {
        shortOrInvalidRemoved++;
        continue;
      }
      const normKey = text.toLowerCase().replace(/\s+/g, " ").slice(0, 1e3);
      const hash = crypto.createHash("sha1").update(normKey).digest("hex");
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
    let rareClassRemoved = 0;
    const classes = [];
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
      throw new Error("Dataset does not contain enough labeled categories after cleaning.");
    }
    const rand = mulberry32(payload.seed);
    let totalClean = 0;
    for (const c of classes) {
      const bucket = byCategory.get(c);
      shuffleInPlace(bucket, rand);
      totalClean += bucket.length;
    }
    if (payload.maxSamples && totalClean > payload.maxSamples) {
      const keepFrac = payload.maxSamples / totalClean;
      for (const c of classes) {
        const bucket = byCategory.get(c);
        const target = Math.max(5, Math.round(bucket.length * keepFrac));
        if (bucket.length > target) bucket.length = target;
      }
    }
    const trainRows = [];
    const valRows = [];
    const testRows = [];
    const perClassTrainCount = new Int32Array(classes.length);
    const perClassValCount = new Int32Array(classes.length);
    const perClassTestCount = new Int32Array(classes.length);
    for (let cIdx = 0; cIdx < classes.length; cIdx++) {
      const cat = classes[cIdx];
      const bucket = byCategory.get(cat);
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
    const trainIdSet = new Set(trainRows.map((r) => r.id));
    const valIdSet = new Set(valRows.map((r) => r.id));
    let overlap = false;
    for (const r of valRows) if (trainIdSet.has(r.id)) overlap = true;
    for (const r of testRows) if (trainIdSet.has(r.id) || valIdSet.has(r.id)) overlap = true;
    if (overlap) {
      throw new Error("Internal split integrity check failed: overlapping IDs detected.");
    }
    const trainUni = trainRows.map((r) => tokenizeFeatures(r.text, 1));
    const valUni = valRows.map((r) => tokenizeFeatures(r.text, 1));
    const testUni = testRows.map((r) => tokenizeFeatures(r.text, 1));
    const trainBi = trainRows.map((r) => tokenizeFeatures(r.text, 2));
    const valBi = valRows.map((r) => tokenizeFeatures(r.text, 2));
    const testBi = testRows.map((r) => tokenizeFeatures(r.text, 2));
    const vecCache = /* @__PURE__ */ new Map();
    const getVectorized = (ngrams, maxFeatures) => {
      const key = `${ngrams}:${maxFeatures}`;
      const existing = vecCache.get(key);
      if (existing) return existing;
      const trToks = ngrams === 1 ? trainUni : trainBi;
      const vaToks = ngrams === 1 ? valUni : valBi;
      const minDf = trainRows.length > 4e3 ? 3 : 2;
      const vec = fitVectorizer(trToks, ngrams, minDf, 0.85, maxFeatures);
      const trainDocs = trToks.map((t, idx) => transformTokens(t, vec, trainRows[idx].label));
      const valDocs = vaToks.map((t, idx) => transformTokens(t, vec, valRows[idx].label));
      const bundle = { vec, trainDocs, valDocs };
      vecCache.set(key, bundle);
      return bundle;
    };
    const sweepSpecs = buildCandidateSweep(trainRows.length, classes.length);
    const sweepResults = [];
    let bestScore = -1;
    let bestTieBreak = -1;
    let bestIdx = 0;
    let bestWeights = null;
    let bestVec = null;
    let bestValDocs = [];
    for (let s = 0; s < sweepSpecs.length; s++) {
      const spec = sweepSpecs[s];
      const { vec, trainDocs, valDocs } = getVectorized(spec.ngrams, spec.maxFeatures);
      const t0 = Date.now();
      let model;
      if (spec.algorithm === "complement_nb") {
        model = trainComplementNB(trainDocs, classes.length, vec.vocab.length, spec.param);
      } else if (spec.algorithm === "multinomial_nb") {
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
        selected: false
      });
      if (valEval.metrics.macroF1 > bestScore || valEval.metrics.macroF1 === bestScore && valEval.metrics.accuracy > bestTieBreak) {
        bestScore = valEval.metrics.macroF1;
        bestTieBreak = valEval.metrics.accuracy;
        bestIdx = s;
        bestWeights = model;
        bestVec = vec;
        bestValDocs = valDocs;
      }
    }
    if (!bestWeights || !bestVec) {
      throw new Error("Failed to train any candidate classifier.");
    }
    sweepResults[bestIdx].selected = true;
    const winningSpec = sweepSpecs[bestIdx];
    const temperature = calibrateTemperature(bestValDocs, bestWeights);
    const valFinalEval = evaluateModel(bestValDocs, bestWeights);
    const teToks = bestVec.ngrams === 1 ? testUni : testBi;
    const testDocs = teToks.map((t, idx) => transformTokens(t, bestVec, testRows[idx].label));
    const testEval = evaluateModel(testDocs, bestWeights);
    const meanWeights = computeClassMeanWeights(bestWeights);
    const perClass = classes.map((cat, c) => {
      const tp = testEval.tp[c];
      const fp = testEval.fp[c];
      const fn = testEval.fn[c];
      const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
      const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
      const f1 = precision + recall > 0 ? 2 * precision * recall / (precision + recall) : 0;
      return {
        category: cat,
        trainCount: perClassTrainCount[c],
        valCount: perClassValCount[c],
        testCount: perClassTestCount[c],
        precision: round4(precision),
        recall: round4(recall),
        f1: round4(f1),
        topTerms: extractTopTermsForClass(c, bestWeights, meanWeights, bestVec.vocab, 6)
      };
    });
    perClass.sort((a, b) => b.f1 - a.f1 || b.testCount - a.testCount);
    const topConfusions = Array.from(testEval.confusions.entries()).map(([key, count]) => {
      const [aStr, pStr] = key.split(":");
      return {
        actual: classes[Number(aStr)],
        predicted: classes[Number(pStr)],
        count
      };
    }).sort((a, b) => b.count - a.count).slice(0, 12);
    const sampleIndices = testRows.map((_, idx) => idx);
    shuffleInPlace(sampleIndices, mulberry32(payload.seed ^ 1367130551));
    const chosenIndices = sampleIndices.slice(0, 60);
    const logitBuf = new Float64Array(classes.length);
    const testSamples = chosenIndices.map((idx) => {
      const row = testRows[idx];
      const doc = testDocs[idx];
      computeLogits(doc, bestWeights, logitBuf);
      const probs = softmaxFromLogits(logitBuf, temperature);
      const ranked = probs.map((probability, cIdx) => ({ category: classes[cIdx], probability: round4(probability) })).sort((a, b) => b.probability - a.probability);
      const top = ranked[0];
      return {
        id: row.id,
        snippet: makeSnippet(row.text),
        actual: row.category,
        predicted: top.category,
        confidence: top.probability,
        correct: top.category === row.category,
        top3: ranked.slice(0, 3)
      };
    });
    const usedTotal = trainRows.length + valRows.length + testRows.length;
    const actualTrainPct = Math.round(trainRows.length / usedTotal * 1e3) / 10;
    const actualValPct = Math.round(valRows.length / usedTotal * 1e3) / 10;
    const actualTestPct = Math.round((100 - actualTrainPct - actualValPct) * 10) / 10;
    const splitSummary = {
      requestedRatio: {
        train: payload.trainRatio,
        val: payload.valRatio,
        test: payload.testRatio
      },
      actualRatio: {
        train: actualTrainPct,
        val: actualValPct,
        test: actualTestPct
      },
      counts: {
        rawRows: rawCount,
        duplicatesRemoved,
        shortOrInvalidRemoved,
        rareClassRemoved,
        usedTotal,
        train: trainRows.length,
        val: valRows.length,
        test: testRows.length
      },
      overlapVerifiedZero: true,
      seed: payload.seed,
      stratified: true,
      classCount: classes.length
    };
    const datasetSpec = {
      id: cfg.id,
      label: cfg.label,
      description: cfg.description,
      license: cfg.license,
      language: cfg.language,
      approxRows: cfg.approxRows,
      approxClasses: cfg.approxClasses,
      cardUrl: cfg.cardUrl,
      textColumn: cfg.textColumn,
      labelColumn: cfg.labelColumn
    };
    const report = {
      modelId: `mdl_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
      trainedAt: (/* @__PURE__ */ new Date()).toISOString(),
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
        calibrationTemperature: temperature
      },
      split: splitSummary,
      validationMetrics: valFinalEval.metrics,
      testMetrics: testEval.metrics,
      validationSweep: sweepResults,
      perClass,
      topConfusions,
      testSamples
    };
    await fs.mkdir(DATA_DIR, { recursive: true });
    const artifact = {
      version: 1,
      report,
      classes,
      ngrams: bestVec.ngrams,
      vocab: bestVec.vocab,
      idfBase64: float32ToBase64(bestVec.idf),
      weightsBase64: float32ToBase64(bestWeights.weights),
      biasBase64: float32ToBase64(bestWeights.bias),
      calibrationTemperature: temperature
    };
    const modelPath = assertInsideDir(DATA_DIR, MODEL_FILE);
    const historyPath = assertInsideDir(DATA_DIR, HISTORY_FILE);
    await fs.writeFile(modelPath, JSON.stringify(artifact), "utf8");
    trainingHistory = [toHistoryItem(report), ...trainingHistory].slice(0, MAX_HISTORY_ITEMS);
    await fs.writeFile(historyPath, JSON.stringify(trainingHistory, null, 2), "utf8");
    activeModel = {
      report,
      classes,
      vectorizer: bestVec,
      weights: bestWeights,
      classMeanWeights: meanWeights,
      calibrationTemperature: temperature
    };
    return report;
  } finally {
    trainingInProgress = false;
  }
}
async function predictResumeCategory(text) {
  await initializeClassifierStore();
  if (!activeModel) {
    throw Object.assign(
      new Error("No trained model is available yet. Train a model from the Model tab first."),
      { statusCode: 404 }
    );
  }
  const trimmed = text.trim().slice(0, 6e4);
  if (trimmed.length < 10) {
    throw Object.assign(new Error("Provide at least 10 characters of resume text to classify."), {
      statusCode: 400
    });
  }
  const { vectorizer, weights, classes, calibrationTemperature, classMeanWeights, report } = activeModel;
  const tokens = tokenizeFeatures(trimmed, vectorizer.ngrams);
  const doc = transformTokens(tokens, vectorizer, 0);
  const logits = new Float64Array(classes.length);
  computeLogits(doc, weights, logits);
  const probs = softmaxFromLogits(logits, calibrationTemperature);
  const ranked = probs.map((probability, idx) => ({
    idx,
    category: classes[idx],
    probability: round4(probability)
  })).sort((a, b) => b.probability - a.probability);
  const top = ranked[0];
  const base = top.idx * weights.vocabSize;
  const contributions = [];
  for (let i = 0; i < doc.indices.length; i++) {
    const featIdx = doc.indices[i];
    const tfidfVal = doc.values[i];
    const delta = weights.weights[base + featIdx] - classMeanWeights[featIdx];
    const contrib = tfidfVal * delta;
    if (contrib > 0) {
      contributions.push({
        term: vectorizer.vocab[featIdx],
        weight: round4(contrib)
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
    matchedTerms: contributions.slice(0, 10)
  };
}

// server/documentInspector.ts
import path2 from "node:path";
import zlib from "node:zlib";
import mammoth from "mammoth";
var MAX_ZIP_ENTRIES = 200;
var MAX_ZIP_ENTRY_UNCOMPRESSED = 10 * 1024 * 1024;
function hasPrefix(buf, bytes) {
  if (buf.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) {
    if (buf[i] !== bytes[i]) return false;
  }
  return true;
}
function readZipTextEntry(buf, wantedEntry) {
  if (buf.length < 22) return null;
  const maxCommentSearch = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= maxCommentSearch; i--) {
    if (buf[i] === 80 && buf[i + 1] === 75 && buf[i + 2] === 5 && buf[i + 3] === 6) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return null;
  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (entryCount > MAX_ZIP_ENTRIES || cdOffset + cdSize > buf.length) return null;
  let pos = cdOffset;
  for (let idx = 0; idx < entryCount; idx++) {
    if (pos + 46 > buf.length) return null;
    if (buf.readUInt32LE(pos) !== 33639248) return null;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    if (pos + 46 + nameLen > buf.length) return null;
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;
    if (name.includes("..") || name.startsWith("/") || name.includes("\\")) continue;
    if (name !== wantedEntry) continue;
    if (uncompSize > MAX_ZIP_ENTRY_UNCOMPRESSED || compSize > buf.length) return null;
    if (localHeaderOffset + 30 > buf.length) return null;
    if (buf.readUInt32LE(localHeaderOffset) !== 67324752) return null;
    const lNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    if (dataStart + compSize > buf.length) return null;
    const compressed = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) {
      return compressed.toString("utf8");
    }
    if (method === 8) {
      const inflated = zlib.inflateRawSync(compressed, {
        maxOutputLength: MAX_ZIP_ENTRY_UNCOMPRESSED
      });
      return inflated.toString("utf8");
    }
    return null;
  }
  return null;
}
function decodeXmlEntities(text) {
  return text.replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&apos;|&#39;/gi, "'").replace(/&#(\d{1,6});/g, (_, num) => {
    const code = Number(num);
    return code >= 32 && code <= 1114111 ? String.fromCodePoint(code) : " ";
  }).replace(/&#x([0-9a-f]{1,5});/gi, (_, hex) => {
    const code = parseInt(hex, 16);
    return code >= 32 && code <= 1114111 ? String.fromCodePoint(code) : " ";
  });
}
function extractTextFromHtml(raw) {
  const tableCount = (raw.match(/<table\b/gi) || []).length;
  const imageCount = (raw.match(/<img\b|<svg\b/gi) || []).length;
  const stripped = raw.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|noscript|svg|head)\b[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<li\b[^>]*>/gi, "\n- ").replace(/<(br|hr)\b[^>]*\/?>/gi, "\n").replace(/<\/(p|div|li|tr|h1|h2|h3|h4|h5|h6|section|article|header|footer)>/gi, "\n").replace(/<\/(td|th)>/gi, " | ").replace(/<[^>]+>/g, " ");
  const decoded = decodeXmlEntities(stripped).replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
  return { text: decoded, tableCount, imageCount };
}
function extractTextFromOdtXml(xml) {
  const tableCount = (xml.match(/<table:table(?=[\s>/])/g) || []).length;
  const textBoxCount = (xml.match(/<draw:text-box(?=[\s>/])/g) || []).length;
  const drawingCount = (xml.match(/<draw:frame(?=[\s>/])|<draw:image(?=[\s>/])/g) || []).length;
  const bodyMatch = xml.match(/<office:body[\s\S]*<\/office:body>/);
  const body = bodyMatch ? bodyMatch[0] : xml;
  const stripped = body.replace(/<text:tab\b[^>]*\/>/g, " ").replace(/<text:line-break\b[^>]*\/>/g, "\n").replace(/<text:s\b[^>]*\/>/g, " ").replace(/<text:list-item\b[^>]*>/g, "\n- ").replace(/<\/(text:p|text:h|text:list-item|table:table-row)>/g, "\n").replace(/<\/table:table-cell>/g, " | ").replace(/<[^>]+>/g, "");
  const decoded = decodeXmlEntities(stripped).replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
  return { text: decoded, tableCount, textBoxCount, drawingCount };
}
function extractTextFromRtf(rtf) {
  const skipGroups = /* @__PURE__ */ new Set([
    "fonttbl",
    "colortbl",
    "stylesheet",
    "info",
    "pict",
    "object",
    "header",
    "footer",
    "headerl",
    "headerr",
    "footerl",
    "footerr",
    "listtable",
    "listoverridetable",
    "revtbl",
    "rsidtbl",
    "mmathPr",
    "themedata",
    "colorschememapping",
    "latentstyles",
    "datastore"
  ]);
  const out = [];
  const stack = [];
  let skipDepth = 0;
  let tableCount = 0;
  let imageCount = 0;
  let ucSkip = 1;
  const n = rtf.length;
  let i = 0;
  while (i < n && out.length < RESUME_LIMITS.maxPastedText * 2) {
    const ch = rtf[i];
    if (ch === "{") {
      stack.push(skipDepth > 0);
      if (skipDepth > 0) skipDepth++;
      i++;
      continue;
    }
    if (ch === "}") {
      const wasSkipping = stack.pop();
      if (skipDepth > 0 && wasSkipping !== void 0) skipDepth--;
      i++;
      continue;
    }
    if (ch === "\\") {
      i++;
      if (i >= n) break;
      const next = rtf[i];
      if (next === "\\" || next === "{" || next === "}") {
        if (skipDepth === 0) out.push(next);
        i++;
        continue;
      }
      if (next === "~") {
        if (skipDepth === 0) out.push(" ");
        i++;
        continue;
      }
      if (next === "-" || next === "_") {
        if (skipDepth === 0) out.push(next === "_" ? "-" : "");
        i++;
        continue;
      }
      if (next === "\r" || next === "\n") {
        if (skipDepth === 0) out.push("\n");
        i++;
        continue;
      }
      if (next === "*") {
        if (skipDepth === 0) skipDepth = 1;
        i++;
        continue;
      }
      if (next === "'" && i + 2 < n) {
        const hex = rtf.slice(i + 1, i + 3);
        const code = parseInt(hex, 16);
        if (skipDepth === 0 && Number.isFinite(code)) {
          out.push(String.fromCharCode(code));
        }
        i += 3;
        continue;
      }
      const start = i;
      while (i < n && /[a-zA-Z]/.test(rtf[i])) i++;
      const word = rtf.slice(start, i);
      let paramStr = "";
      if (i < n && (rtf[i] === "-" || /\d/.test(rtf[i]))) {
        const pStart = i;
        i++;
        while (i < n && /\d/.test(rtf[i])) i++;
        paramStr = rtf.slice(pStart, i);
      }
      if (i < n && rtf[i] === " ") i++;
      if (word === "pict") imageCount++;
      if (word === "trowd") tableCount++;
      if (skipGroups.has(word)) {
        if (skipDepth === 0) skipDepth = 1;
        continue;
      }
      if (skipDepth > 0) continue;
      if (word === "uc" && paramStr) {
        ucSkip = Math.max(0, Math.min(8, parseInt(paramStr, 10) || 1));
      } else if (word === "u" && paramStr) {
        let code = parseInt(paramStr, 10);
        if (code < 0) code += 65536;
        if (code >= 32 && code <= 1114111) out.push(String.fromCharCode(code));
        i = Math.min(n, i + ucSkip);
      } else if (word === "par" || word === "line" || word === "row") {
        out.push("\n");
      } else if (word === "tab" || word === "cell") {
        out.push(" ");
      } else if (word === "bullet") {
        out.push("- ");
      } else if (word === "endash" || word === "emdash") {
        out.push(" - ");
      }
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      i++;
      continue;
    }
    if (skipDepth === 0) out.push(ch);
    i++;
  }
  const text = out.join("").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
  return { text, tableCount, imageCount };
}
function probePdfStructure(buf) {
  const sample = buf.subarray(0, Math.min(buf.length, 4 * 1024 * 1024)).toString("latin1");
  const fontHits = (sample.match(/\/Type\s*\/Font\b|\/FontName\b|\/BaseFont\b/g) || []).length;
  const textOpHits = (sample.match(/\bBT\b[\s\S]{1,400}?\b(Tj|TJ|')\b/g) || []).length;
  const toUnicodeHits = (sample.match(/\/ToUnicode\b/g) || []).length;
  const imageCount = (sample.match(/\/Subtype\s*\/Image\b/g) || []).length;
  const hasSelectableText = fontHits > 0 || textOpHits > 0 || toUnicodeHits > 0;
  return { hasSelectableText, imageCount };
}
function validateUploadedFile(fileName, mimeType, buf) {
  const ext = path2.extname(fileName || "").toLowerCase();
  const normalizedMime = (mimeType || "").split(";")[0].trim().toLowerCase();
  const hasUnknownExt = !ext || ext === ".bin" || ext === ".tmp";
  if (!buf || buf.length === 0) return null;
  const isPdfMime = normalizedMime === "application/pdf" || normalizedMime === "application/x-pdf" || normalizedMime === "application/acrobat" || normalizedMime === "application/vnd.pdf" || normalizedMime === "text/pdf" || normalizedMime === "text/x-pdf";
  const hasPdfSignature = buf.subarray(0, Math.min(buf.length, 1024)).includes("%PDF-");
  if ((ext === ".pdf" || isPdfMime || hasUnknownExt) && hasPdfSignature) {
    return { kind: "pdf", mimeType: "application/pdf", formatLabel: "PDF" };
  }
  if (hasPrefix(buf, [80, 75, 3, 4])) {
    if (ext === ".odt" || normalizedMime === "application/vnd.oasis.opendocument.text" || hasUnknownExt && readZipTextEntry(buf, "mimetype")?.trim() === "application/vnd.oasis.opendocument.text") {
      return {
        kind: "odt",
        mimeType: "application/vnd.oasis.opendocument.text",
        formatLabel: "ODT (ODF)"
      };
    }
    if (ext === ".docx" || normalizedMime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || hasUnknownExt && readZipTextEntry(buf, "word/document.xml") !== null) {
      return {
        kind: "docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        formatLabel: "DOCX"
      };
    }
  }
  if ((ext === ".rtf" || normalizedMime === "application/rtf" || normalizedMime === "text/rtf" || hasUnknownExt) && hasPrefix(buf, [123, 92, 114, 116, 102])) {
    return { kind: "rtf", mimeType: "application/rtf", formatLabel: "RTF" };
  }
  if (ext === ".html" || ext === ".htm" || normalizedMime === "text/html") {
    const sample = buf.subarray(0, Math.min(buf.length, 4096));
    if (sample.includes(0)) return null;
    return { kind: "html", mimeType: "text/html", formatLabel: "HTML" };
  }
  if ((ext === ".png" || normalizedMime === "image/png" || hasUnknownExt) && hasPrefix(buf, [137, 80, 78, 71, 13, 10, 26, 10])) {
    return { kind: "image", mimeType: "image/png", formatLabel: "PNG image" };
  }
  if ((ext === ".jpg" || ext === ".jpeg" || normalizedMime === "image/jpeg" || normalizedMime === "image/jpg" || hasUnknownExt) && hasPrefix(buf, [255, 216, 255])) {
    return { kind: "image", mimeType: "image/jpeg", formatLabel: "JPEG image" };
  }
  if ((ext === ".webp" || normalizedMime === "image/webp" || hasUnknownExt) && buf.length >= 12 && hasPrefix(buf, [82, 73, 70, 70]) && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return { kind: "image", mimeType: "image/webp", formatLabel: "WEBP image" };
  }
  if (ext === ".txt" || ext === ".md" || normalizedMime === "text/plain" || normalizedMime === "text/markdown") {
    const sample = buf.subarray(0, Math.min(buf.length, 4096));
    if (sample.includes(0)) return null;
    return {
      kind: "text",
      mimeType: ext === ".md" ? "text/markdown" : "text/plain",
      formatLabel: ext === ".md" ? "Markdown" : "Plain text"
    };
  }
  return null;
}
var SECTION_PATTERNS = [
  {
    key: "experience",
    label: "Experience",
    regex: /^(?:work\s+|professional\s+)?(?:experience|employment|career\s+history|experiencia(?:\s+laboral|\s+profesional)?|exp[eé]riences?(?:\s+professionnelles?)?)\b/i
  },
  {
    key: "education",
    label: "Education",
    regex: /^(?:education|academic\s+background|qualifications|educaci[oó]n|formaci[oó]n(?:\s+acad[eé]mica)?|[eé]ducation|formation)\b/i
  },
  {
    key: "skills",
    label: "Skills",
    regex: /^(?:technical\s+|core\s+|key\s+)?(?:skills|competencies|technologies|habilidades|competencias|conocimientos|aptitudes|comp[eé]tences)\b/i
  },
  {
    key: "summary",
    label: "Summary",
    regex: /^(?:professional\s+|executive\s+)?(?:summary|profile|objective|about|resumen|perfil(?:\s+profesional)?|objetivo|r[eé]sum[eé]|profil|[àa]\s+propos)\b/i
  },
  {
    key: "contact",
    label: "Contact",
    regex: /^(?:contact(?:\s+details|\s+information)?|contacto|datos\s+personales|coordonn[eé]es)\b/i
  }
];
var REFERENCES_HEADER_REGEX = /^(?:references?|referencias?(?:\s+laborales|\s+personales)?|r[eé]f[eé]rences?)(?:\s*:)?$/i;
var EMAIL_REGEX = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g;
var PHONE_REGEX = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)?\d{3,4}[\s.-]?\d{3,4}\b/g;
function detectSimpleLanguage(text) {
  const lower = ` ${text.toLowerCase()} `;
  const count = (words) => {
    let total = 0;
    for (const w of words) {
      if (lower.includes(` ${w} `)) total++;
    }
    return total;
  };
  const en = count(["experience", "education", "skills", "summary", "present", "developed", "managed", "with", "and", "the"]);
  const es = count(["experiencia", "educaci\xF3n", "educacion", "habilidades", "formaci\xF3n", "actualidad", "desarrollo", "gesti\xF3n", "con", "para"]);
  const fr = count(["exp\xE9rience", "experience", "comp\xE9tences", "formation", "pr\xE9sent", "d\xE9veloppement", "gestion", "avec", "pour", "des"]);
  const max = Math.max(en, es, fr);
  if (max < 2) return "other";
  if (es > en && es > fr) return "es";
  if (fr > en && fr >= es) return "fr";
  return "en";
}
function stripReferencesSection(text) {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const cleaned = lines[i].replace(/^[#*_:\-\s]+|[#*_:\-\s]+$/g, "").trim();
    if (REFERENCES_HEADER_REGEX.test(cleaned) && i >= Math.floor(lines.length * 0.4)) {
      return { mainText: lines.slice(0, i).join("\n").trim(), hasReferences: true };
    }
  }
  return { mainText: text, hasReferences: false };
}
function buildReadinessReport(fileName, fileSize, validated, text, layout, allowOcr) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const nonEmptyLines = lines.filter((l) => l.length > 0);
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  let bulletCount = 0;
  let longParagraphCount = 0;
  const foundKeys = /* @__PURE__ */ new Set();
  let hasReferencesSection = false;
  for (const line of nonEmptyLines) {
    if (/^(?:[-*•▪◦‣–—]|\d+[.)])\s+/.test(line)) {
      bulletCount++;
    } else if (line.length > 480) {
      longParagraphCount++;
    }
    const headerCandidate = line.replace(/^[#*_:\-\s]+|[#*_:\-\s]+$/g, "").trim();
    if (headerCandidate.length > 0 && headerCandidate.length <= 48) {
      if (REFERENCES_HEADER_REGEX.test(headerCandidate)) {
        hasReferencesSection = true;
      }
      for (const spec of SECTION_PATTERNS) {
        if (spec.regex.test(headerCandidate)) {
          foundKeys.add(spec.key);
        }
      }
    }
  }
  const emails = new Set((text.match(EMAIL_REGEX) || []).map((e) => e.toLowerCase()));
  const phoneMatches = (text.match(PHONE_REGEX) || []).filter(
    (p) => p.replace(/\D/g, "").length >= 8 && p.replace(/\D/g, "").length <= 15
  );
  const phones = new Set(phoneMatches.map((p) => p.replace(/\D/g, "")));
  if (emails.size > 0 || phones.size > 0) {
    foundKeys.add("contact");
  }
  const coreSections = ["contact", "experience", "education", "skills"];
  const labelMap = {
    contact: "Contact",
    experience: "Experience",
    education: "Education",
    skills: "Skills",
    summary: "Summary"
  };
  const sectionsFound = Array.from(foundKeys).map((k) => labelMap[k] || k);
  const sectionsMissing = coreSections.filter((k) => !foundKeys.has(k)).map((k) => labelMap[k]);
  const dateFormats = /* @__PURE__ */ new Set();
  if (/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|ene|abr|ago|dic|f[eé]v|avr|mai|juin|juil|ao[uû]|d[eé]c)[a-z.]*\s+(?:19|20)\d{2}\b/i.test(
    text
  )) {
    dateFormats.add("Month Year");
  }
  if (/\b(?:0?[1-9]|1[0-2])\/(?:19|20)\d{2}\b/.test(text)) {
    dateFormats.add("MM/YYYY");
  }
  if (/\b(?:19|20)\d{2}-(?:0[1-9]|1[0-2])\b/.test(text)) {
    dateFormats.add("YYYY-MM");
  }
  if (/\b(?:19|20)\d{2}\s*(?:[-–—]|to|a|à)\s*(?:(?:19|20)\d{2}|present|current|actualidad|pr[eé]sent)\b/i.test(text)) {
    if (dateFormats.size === 0) dateFormats.add("YYYY\u2013YYYY");
  }
  const dateFormatsFound = Array.from(dateFormats);
  const checks = [];
  let canParse = true;
  let blockingReason;
  if (layout.requiresOcr) {
    if (allowOcr) {
      checks.push({
        id: "format",
        label: "Format & selectable text",
        status: "warn",
        detail: validated.kind === "image" ? `${validated.formatLabel} contains no selectable text. OCR is enabled, so AI/Hybrid mode can read it.` : "PDF appears to be a scanned image without embedded fonts. OCR is enabled, so AI/Hybrid mode will read it."
      });
    } else {
      canParse = false;
      blockingReason = `${validated.formatLabel} requires OCR, which is currently disabled. Enable OCR or upload a selectable DOCX, PDF, ODT, RTF, HTML, or TXT file.`;
      checks.push({
        id: "format",
        label: "Format & selectable text",
        status: "fail",
        detail: blockingReason
      });
    }
  } else {
    checks.push({
      id: "format",
      label: "Format & selectable text",
      status: "pass",
      detail: `${validated.formatLabel} contains directly readable text.`
    });
  }
  if (layout.tableCount > 0 || layout.textBoxCount > 0 || layout.imageOrDrawingCount > 0) {
    const bits = [];
    if (layout.tableCount > 0) bits.push(`${layout.tableCount} table${layout.tableCount === 1 ? "" : "s"}`);
    if (layout.textBoxCount > 0) bits.push(`${layout.textBoxCount} text box${layout.textBoxCount === 1 ? "" : "es"}`);
    if (layout.imageOrDrawingCount > 0) bits.push(`${layout.imageOrDrawingCount} embedded graphic${layout.imageOrDrawingCount === 1 ? "" : "s"}`);
    checks.push({
      id: "layout",
      label: "Layout & reading order",
      status: "warn",
      detail: `Detected ${bits.join(", ")}. Complex columns or text boxes can scramble reading order in rule-based parsers; AI or Hybrid mode handles them best.`
    });
  } else {
    checks.push({
      id: "layout",
      label: "Layout & reading order",
      status: "pass",
      detail: "No tables, floating text boxes, or embedded graphics detected."
    });
  }
  const hasTextToInspect = text.trim().length >= 30;
  if (hasTextToInspect) {
    if (sectionsMissing.length === 0) {
      checks.push({
        id: "sections",
        label: "Predictable section headers",
        status: "pass",
        detail: `Found core sections: ${sectionsFound.join(", ")}.`
      });
    } else if (sectionsMissing.length <= 2) {
      checks.push({
        id: "sections",
        label: "Predictable section headers",
        status: "warn",
        detail: `Found ${sectionsFound.length > 0 ? sectionsFound.join(", ") : "none"}. Missing standard labels: ${sectionsMissing.join(", ")}.`
      });
    } else {
      checks.push({
        id: "sections",
        label: "Predictable section headers",
        status: "fail",
        detail: `Most standard section headers are missing (${sectionsMissing.join(", ")}). Clear labels help split fields reliably.`
      });
    }
    if (dateFormatsFound.length <= 1) {
      checks.push({
        id: "dates",
        label: "Consistent date formatting",
        status: "pass",
        detail: dateFormatsFound.length === 1 ? `Consistent ${dateFormatsFound[0]} format detected.` : "No conflicting date formats detected."
      });
    } else {
      checks.push({
        id: "dates",
        label: "Consistent date formatting",
        status: "warn",
        detail: `Mixed date formats detected (${dateFormatsFound.join(", ")}). Normalization will standardize them to Month Year.`
      });
    }
    if (bulletCount >= 3 && longParagraphCount === 0) {
      checks.push({
        id: "bullets",
        label: "Bullet & paragraph structure",
        status: "pass",
        detail: `${bulletCount} concise bullet lines detected with no dense prose blocks.`
      });
    } else if (longParagraphCount > 0) {
      checks.push({
        id: "bullets",
        label: "Bullet & paragraph structure",
        status: "warn",
        detail: `Found ${longParagraphCount} dense paragraph${longParagraphCount === 1 ? "" : "s"} over 480 characters (${bulletCount} bullets). Shorter bullets improve extraction accuracy.`
      });
    } else {
      checks.push({
        id: "bullets",
        label: "Bullet & paragraph structure",
        status: "warn",
        detail: `Only ${bulletCount} bullet line${bulletCount === 1 ? "" : "s"} detected. Structured bullet points make role highlights easier to extract.`
      });
    }
    if (hasReferencesSection || emails.size > 1 || phones.size > 1) {
      const reasons = [];
      if (hasReferencesSection) reasons.push("a References section");
      if (emails.size > 1) reasons.push(`${emails.size} email addresses`);
      if (phones.size > 1) reasons.push(`${phones.size} phone numbers`);
      checks.push({
        id: "contacts",
        label: "Single candidate contact block",
        status: "warn",
        detail: `Found ${reasons.join(" and ")}. Docket isolates reference sections so they do not overwrite the candidate's own contact info.`
      });
    } else {
      checks.push({
        id: "contacts",
        label: "Single candidate contact block",
        status: "pass",
        detail: "No duplicate contact details or trailing References section detected."
      });
    }
  } else if (validated.kind === "pdf" || validated.kind === "image") {
    checks.push({
      id: "sections",
      label: "Predictable section headers",
      status: "pass",
      detail: "Evaluated during multimodal extraction (binary PDF/image layout)."
    });
  } else {
    canParse = false;
    blockingReason = "This file appears empty or contains fewer than 30 readable characters.";
    checks.push({
      id: "content",
      label: "Readable text length",
      status: "fail",
      detail: blockingReason
    });
  }
  const passCount = checks.filter((c) => c.status === "pass").length;
  const warnCount = checks.filter((c) => c.status === "warn").length;
  const failCount = checks.filter((c) => c.status === "fail").length;
  const overall = failCount > 0 ? "fail" : warnCount > 0 ? "warn" : "pass";
  const stats = {
    format: validated.formatLabel,
    mimeType: validated.mimeType,
    hasSelectableText: layout.hasSelectableText,
    requiresOcr: layout.requiresOcr,
    charCount: text.length,
    wordCount: words,
    lineCount: nonEmptyLines.length,
    bulletCount,
    longParagraphCount,
    tableCount: layout.tableCount,
    textBoxCount: layout.textBoxCount,
    imageOrDrawingCount: layout.imageOrDrawingCount,
    sectionsFound,
    sectionsMissing,
    dateFormatsFound,
    emailCount: emails.size,
    phoneCount: phones.size,
    hasReferencesSection,
    detectedLanguageHint: hasTextToInspect ? detectSimpleLanguage(text) : "other"
  };
  return {
    fileName,
    fileSize,
    overall,
    passCount,
    warnCount,
    failCount,
    canParse,
    blockingReason,
    stats,
    checks,
    textPreview: text.slice(0, 1200)
  };
}
async function prepareUploadedDocument(fileName, mimeType, buf, allowOcr) {
  const validated = validateUploadedFile(fileName, mimeType, buf);
  if (!validated) {
    throw Object.assign(
      new Error(
        "Unsupported or corrupted file. Upload a valid PDF, DOCX, ODT, RTF, HTML, TXT, MD, PNG, JPG, or WEBP resume."
      ),
      { statusCode: 400 }
    );
  }
  let extractedText = "";
  let layout = {
    tableCount: 0,
    textBoxCount: 0,
    imageOrDrawingCount: 0,
    hasSelectableText: true,
    requiresOcr: false
  };
  if (validated.kind === "docx") {
    const extracted = await mammoth.extractRawText({ buffer: buf });
    extractedText = cleanString(extracted.value, RESUME_LIMITS.maxPastedText);
    const docXml = readZipTextEntry(buf, "word/document.xml") || "";
    layout = {
      tableCount: (docXml.match(/<w:tbl(?=[\s>/])/g) || []).length,
      textBoxCount: (docXml.match(/<w:txbxContent(?=[\s>/])/g) || []).length,
      imageOrDrawingCount: (docXml.match(/<w:drawing(?=[\s>/])|<v:shape(?=[\s>/])/g) || []).length,
      hasSelectableText: extractedText.length >= 20,
      requiresOcr: extractedText.length < 20
    };
  } else if (validated.kind === "odt") {
    const contentXml = readZipTextEntry(buf, "content.xml");
    if (!contentXml) {
      throw Object.assign(new Error("Could not read content.xml inside this ODT archive."), {
        statusCode: 400
      });
    }
    const res = extractTextFromOdtXml(contentXml);
    extractedText = cleanString(res.text, RESUME_LIMITS.maxPastedText);
    layout = {
      tableCount: res.tableCount,
      textBoxCount: res.textBoxCount,
      imageOrDrawingCount: res.drawingCount,
      hasSelectableText: extractedText.length >= 20,
      requiresOcr: extractedText.length < 20
    };
  } else if (validated.kind === "rtf") {
    const res = extractTextFromRtf(buf.toString("latin1"));
    extractedText = cleanString(res.text, RESUME_LIMITS.maxPastedText);
    layout = {
      tableCount: res.tableCount,
      textBoxCount: 0,
      imageOrDrawingCount: res.imageCount,
      hasSelectableText: extractedText.length >= 20,
      requiresOcr: extractedText.length < 20
    };
  } else if (validated.kind === "html") {
    const res = extractTextFromHtml(buf.toString("utf8"));
    extractedText = cleanString(res.text, RESUME_LIMITS.maxPastedText);
    layout = {
      tableCount: res.tableCount,
      textBoxCount: 0,
      imageOrDrawingCount: res.imageCount,
      hasSelectableText: extractedText.length >= 20,
      requiresOcr: extractedText.length < 20
    };
  } else if (validated.kind === "text") {
    extractedText = cleanString(buf.toString("utf8"), RESUME_LIMITS.maxPastedText);
    layout = {
      tableCount: 0,
      textBoxCount: 0,
      imageOrDrawingCount: 0,
      hasSelectableText: extractedText.length >= 20,
      requiresOcr: false
    };
  } else if (validated.kind === "pdf") {
    const probe = probePdfStructure(buf);
    layout = {
      tableCount: 0,
      textBoxCount: 0,
      imageOrDrawingCount: probe.imageCount,
      hasSelectableText: probe.hasSelectableText,
      requiresOcr: !probe.hasSelectableText
    };
  } else {
    layout = {
      tableCount: 0,
      textBoxCount: 0,
      imageOrDrawingCount: 1,
      hasSelectableText: false,
      requiresOcr: true
    };
  }
  const safeName = cleanString(path2.basename(fileName || "resume"), RESUME_LIMITS.maxFileName) || "resume";
  const readiness = buildReadinessReport(safeName, buf.length, validated, extractedText, layout, allowOcr);
  return { validated, extractedText, layout, readiness };
}
var SKILL_ALIASES = {
  "js": "JavaScript",
  "javascript": "JavaScript",
  "ts": "TypeScript",
  "typescript": "TypeScript",
  "react.js": "React",
  "reactjs": "React",
  "react": "React",
  "next.js": "Next.js",
  "nextjs": "Next.js",
  "vue.js": "Vue.js",
  "vuejs": "Vue.js",
  "node.js": "Node.js",
  "nodejs": "Node.js",
  "node": "Node.js",
  "express.js": "Express",
  "expressjs": "Express",
  "postgres": "PostgreSQL",
  "postgresql": "PostgreSQL",
  "mysql": "MySQL",
  "mongo": "MongoDB",
  "mongodb": "MongoDB",
  "k8s": "Kubernetes",
  "kubernetes": "Kubernetes",
  "docker": "Docker",
  "aws": "AWS",
  "amazon web services": "AWS",
  "gcp": "Google Cloud",
  "google cloud platform": "Google Cloud",
  "azure": "Microsoft Azure",
  "ms azure": "Microsoft Azure",
  "ms excel": "Microsoft Excel",
  "excel": "Microsoft Excel",
  "powerbi": "Power BI",
  "power bi": "Power BI",
  "ml": "Machine Learning",
  "machine learning": "Machine Learning",
  "dl": "Deep Learning",
  "nlp": "NLP",
  "ai": "Artificial Intelligence",
  "pytorch": "PyTorch",
  "tensorflow": "TensorFlow",
  "scikit-learn": "scikit-learn",
  "sklearn": "scikit-learn",
  "ci/cd": "CI/CD",
  "cicd": "CI/CD",
  "rest": "REST API",
  "restful": "REST API",
  "rest api": "REST API",
  "graphql": "GraphQL",
  "sql": "SQL",
  "python": "Python",
  "java": "Java",
  "c#": "C#",
  "c++": "C++",
  "golang": "Go",
  "html5": "HTML",
  "css3": "CSS",
  "tailwindcss": "Tailwind CSS",
  "tailwind": "Tailwind CSS",
  "git": "Git",
  "github": "GitHub",
  "jira": "Jira",
  "figma": "Figma",
  "sap": "SAP",
  "quickbooks": "QuickBooks",
  "salesforce": "Salesforce",
  "gaap": "GAAP",
  "cpa": "CPA",
  "hipaa": "HIPAA",
  "hris": "HRIS"
};
var DEGREE_ALIASES = [
  [/^b\.?\s?sc\.?$/i, "B.S."],
  [/^b\.?\s?s\.?$/i, "B.S."],
  [/^bachelor of science$/i, "B.S."],
  [/^b\.?\s?a\.?$/i, "B.A."],
  [/^bachelor of arts$/i, "B.A."],
  [/^m\.?\s?sc\.?$/i, "M.S."],
  [/^m\.?\s?s\.?$/i, "M.S."],
  [/^master of science$/i, "M.S."],
  [/^m\.?\s?a\.?$/i, "M.A."],
  [/^m\.?\s?b\.?\s?a\.?$/i, "MBA"],
  [/^ph\.?\s?d\.?$/i, "Ph.D."]
];
var MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var MONTH_LOOKUP = {
  jan: 0,
  january: 0,
  ene: 0,
  enero: 0,
  janv: 0,
  janvier: 0,
  feb: 1,
  february: 1,
  febrero: 1,
  fev: 1,
  "f\xE9v": 1,
  "f\xE9vr": 1,
  fevrier: 1,
  "f\xE9vrier": 1,
  mar: 2,
  march: 2,
  marzo: 2,
  mars: 2,
  apr: 3,
  april: 3,
  abr: 3,
  abril: 3,
  avr: 3,
  avril: 3,
  may: 4,
  mayo: 4,
  mai: 4,
  jun: 5,
  june: 5,
  junio: 5,
  juin: 5,
  jul: 6,
  july: 6,
  julio: 6,
  juil: 6,
  juillet: 6,
  aug: 7,
  august: 7,
  ago: 7,
  agosto: 7,
  aout: 7,
  "ao\xFBt": 7,
  sep: 8,
  sept: 8,
  september: 8,
  septiembre: 8,
  septembre: 8,
  oct: 9,
  october: 9,
  octubre: 9,
  octobre: 9,
  nov: 10,
  november: 10,
  noviembre: 10,
  novembre: 10,
  dec: 11,
  december: 11,
  dic: 11,
  diciembre: 11,
  "d\xE9c": 11,
  decembre: 11,
  "d\xE9cembre": 11
};
var PRESENT_WORDS = /^(?:present|current|now|ongoing|presente|actual|actualidad|pr[eé]sent|aujourd'hui|actuel)$/i;
function parseMonthYear(raw) {
  const s = raw.trim();
  if (!s) return null;
  if (PRESENT_WORDS.test(s)) return { year: 2026, month: 11, isPresent: true };
  let m = s.match(/^([a-zA-Zéûà]+)\.?\s+((?:19|20)\d{2})$/);
  if (m) {
    const mo = MONTH_LOOKUP[m[1].toLowerCase()];
    if (mo !== void 0) return { year: Number(m[2]), month: mo };
  }
  m = s.match(/^(0?[1-9]|1[0-2])[/-]((?:19|20)\d{2})$/);
  if (m) return { year: Number(m[2]), month: Number(m[1]) - 1 };
  m = s.match(/^((?:19|20)\d{2})[/-](0?[1-9]|1[0-2])(?:[/-]\d{1,2})?$/);
  if (m) return { year: Number(m[1]), month: Number(m[2]) - 1 };
  m = s.match(/^((?:19|20)\d{2})$/);
  if (m) return { year: Number(m[1]), month: 0 };
  return null;
}
function normalizeDateString(raw, preserveNonEnglish) {
  const s = raw.trim();
  if (!s) return "";
  if (PRESENT_WORDS.test(s)) return preserveNonEnglish ? s : "Present";
  const parsed = parseMonthYear(s);
  if (!parsed) return s;
  if (/^(?:19|20)\d{2}$/.test(s)) return s;
  if (preserveNonEnglish) return s;
  return `${MONTHS_SHORT[parsed.month]} ${parsed.year}`;
}
function computeNonOverlappingYears(experience) {
  const intervals = [];
  for (const exp of experience) {
    const start = parseMonthYear(exp.startDate);
    const end = exp.isCurrent ? { year: 2026, month: 11 } : parseMonthYear(exp.endDate);
    if (!start || !end) continue;
    const sIdx = start.year * 12 + start.month;
    const eIdx = end.year * 12 + end.month + 1;
    if (eIdx > sIdx && eIdx - sIdx <= 840) {
      intervals.push([sIdx, eIdx]);
    }
  }
  if (intervals.length === 0) return 0;
  intervals.sort((a, b) => a[0] - b[0]);
  let totalMonths = 0;
  let [curS, curE] = intervals[0];
  for (let i = 1; i < intervals.length; i++) {
    const [s, e] = intervals[i];
    if (s <= curE) curE = Math.max(curE, e);
    else {
      totalMonths += curE - curS;
      curS = s;
      curE = e;
    }
  }
  totalMonths += curE - curS;
  return Math.round(totalMonths / 12 * 10) / 10;
}
function normalizeParsedResume(data, locationOverride) {
  const preserveNonEnglish = data.contentLanguage === "es" || data.contentLanguage === "fr";
  const skillMap = /* @__PURE__ */ new Map();
  for (const s of data.skills) {
    const key = s.name.trim().toLowerCase();
    const canonical = SKILL_ALIASES[key] || s.name.trim();
    const canonKey = canonical.toLowerCase();
    const existing = skillMap.get(canonKey);
    if (existing) {
      if (s.yearsMentioned > existing.yearsMentioned) {
        existing.yearsMentioned = s.yearsMentioned;
      }
    } else {
      skillMap.set(canonKey, {
        name: canonical,
        category: s.category,
        yearsMentioned: s.yearsMentioned
      });
    }
  }
  const skills = Array.from(skillMap.values()).slice(0, RESUME_LIMITS.maxSkills);
  const experience = data.experience.map((exp) => {
    const startDate = normalizeDateString(exp.startDate, preserveNonEnglish);
    const endDate = exp.isCurrent ? preserveNonEnglish && exp.endDate ? exp.endDate : "Present" : normalizeDateString(exp.endDate, preserveNonEnglish);
    let durationMonths = exp.durationMonths;
    if (durationMonths === 0) {
      const s = parseMonthYear(exp.startDate);
      const e = exp.isCurrent ? { year: 2026, month: 11 } : parseMonthYear(exp.endDate);
      if (s && e) {
        const diff = e.year * 12 + e.month - (s.year * 12 + s.month) + 1;
        if (diff > 0 && diff <= 840) durationMonths = diff;
      }
    }
    return { ...exp, startDate, endDate, durationMonths };
  });
  const education = data.education.map((edu) => {
    let degree = edu.degree.trim();
    if (!preserveNonEnglish) {
      for (const [rx, repl] of DEGREE_ALIASES) {
        if (rx.test(degree)) {
          degree = repl;
          break;
        }
      }
    }
    return {
      ...edu,
      degree,
      graduationDate: normalizeDateString(edu.graduationDate, preserveNonEnglish)
    };
  });
  let totalYearsExperience = data.totalYearsExperience;
  if (totalYearsExperience === 0 && experience.length > 0) {
    totalYearsExperience = computeNonOverlappingYears(experience);
  }
  const email = data.email.trim().toLowerCase();
  const cleanOverride = locationOverride ? cleanString(locationOverride, RESUME_LIMITS.maxLocation) : "";
  return sanitizeParsedResume({
    ...data,
    email,
    location: cleanOverride || data.location,
    totalYearsExperience,
    skills,
    experience,
    education
  });
}
function normalizeParseMode(value) {
  if (value === "ai" || value === "hybrid" || value === "rules") return value;
  return "hybrid";
}
var LEXICON = [
  ["Python", "Technical"],
  ["JavaScript", "Technical"],
  ["TypeScript", "Technical"],
  ["Java", "Technical"],
  ["C#", "Technical"],
  ["C++", "Technical"],
  ["Go", "Technical"],
  ["Rust", "Technical"],
  ["Ruby", "Technical"],
  ["PHP", "Technical"],
  ["Swift", "Technical"],
  ["Kotlin", "Technical"],
  ["SQL", "Technical"],
  ["R", "Technical"],
  ["Scala", "Technical"],
  ["React", "Technical"],
  ["Next.js", "Technical"],
  ["Vue.js", "Technical"],
  ["Angular", "Technical"],
  ["Node.js", "Technical"],
  ["Express", "Technical"],
  ["Django", "Technical"],
  ["Flask", "Technical"],
  ["FastAPI", "Technical"],
  ["Spring Boot", "Technical"],
  ["HTML", "Technical"],
  ["CSS", "Technical"],
  ["Tailwind CSS", "Technical"],
  ["GraphQL", "Technical"],
  ["REST API", "Technical"],
  ["PostgreSQL", "Technical"],
  ["MySQL", "Technical"],
  ["MongoDB", "Technical"],
  ["Redis", "Technical"],
  ["Snowflake", "Technical"],
  ["BigQuery", "Technical"],
  ["Spark", "Technical"],
  ["Kafka", "Technical"],
  ["Machine Learning", "Technical"],
  ["Deep Learning", "Technical"],
  ["NLP", "Technical"],
  ["PyTorch", "Technical"],
  ["TensorFlow", "Technical"],
  ["scikit-learn", "Technical"],
  ["Pandas", "Technical"],
  ["NumPy", "Technical"],
  ["Linux", "Technical"],
  ["Networking", "Technical"],
  ["AWS", "Tools"],
  ["Google Cloud", "Tools"],
  ["Microsoft Azure", "Tools"],
  ["Docker", "Tools"],
  ["Kubernetes", "Tools"],
  ["Terraform", "Tools"],
  ["Git", "Tools"],
  ["GitHub", "Tools"],
  ["CI/CD", "Tools"],
  ["Jenkins", "Tools"],
  ["Jira", "Tools"],
  ["Confluence", "Tools"],
  ["Figma", "Tools"],
  ["Tableau", "Tools"],
  ["Power BI", "Tools"],
  ["Microsoft Excel", "Tools"],
  ["SAP", "Tools"],
  ["QuickBooks", "Tools"],
  ["Salesforce", "Tools"],
  ["HubSpot", "Tools"],
  ["Workday", "Tools"],
  ["ADP", "Tools"],
  ["AutoCAD", "Tools"],
  ["dbt", "Tools"],
  ["VMware", "Tools"],
  ["Active Directory", "Tools"],
  ["Epic", "Tools"],
  ["Photoshop", "Tools"],
  ["Financial Reporting", "Domain"],
  ["GAAP", "Domain"],
  ["Accounting", "Domain"],
  ["Auditing", "Domain"],
  ["Tax Preparation", "Domain"],
  ["Budgeting", "Domain"],
  ["Forecasting", "Domain"],
  ["Recruiting", "Domain"],
  ["Onboarding", "Domain"],
  ["Payroll", "Domain"],
  ["Benefits Administration", "Domain"],
  ["HRIS", "Domain"],
  ["Compliance", "Domain"],
  ["HIPAA", "Domain"],
  ["Patient Care", "Domain"],
  ["Project Management", "Domain"],
  ["Agile", "Domain"],
  ["Scrum", "Domain"],
  ["Product Management", "Domain"],
  ["UX Design", "Domain"],
  ["UI Design", "Domain"],
  ["SEO", "Domain"],
  ["Digital Marketing", "Domain"],
  ["Supply Chain", "Domain"],
  ["Data Analysis", "Domain"],
  ["Cybersecurity", "Domain"],
  ["Cloud Architecture", "Domain"],
  ["Microservices", "Domain"],
  ["Sales", "Domain"],
  ["CRM", "Domain"],
  ["Leadership", "Soft Skills"],
  ["Communication", "Soft Skills"],
  ["Problem Solving", "Soft Skills"],
  ["Teamwork", "Soft Skills"],
  ["Collaboration", "Soft Skills"],
  ["Mentoring", "Soft Skills"],
  ["Negotiation", "Soft Skills"],
  ["Public Speaking", "Soft Skills"],
  ["Stakeholder Management", "Soft Skills"]
];
var DATE_RANGE_REGEX = /((?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|ene|abr|ago|dic|f[eé]v|avr|mai|juin|juil|ao[uû]|d[eé]c)[a-z.]*\s+|\d{1,2}\/)?(?:19|20)\d{2})\s*(?:[-–—]|to|a|à)\s*((?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|ene|abr|ago|dic|f[eé]v|avr|mai|juin|juil|ao[uû]|d[eé]c)[a-z.]*\s+|\d{1,2}\/)?(?:19|20)\d{2}|present|current|now|presente|actualidad|pr[eé]sent)/i;
function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function stripReferencesForPrompt(text) {
  return stripReferencesSection(text).mainText;
}
function parseResumeRuleBased(rawText, locationOverride) {
  const { mainText } = stripReferencesSection(rawText);
  const lines = mainText.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  const sections = { header: [] };
  let current = "header";
  for (const line of lines) {
    const candidate = line.replace(/^[#*_:\-\s]+|[#*_:\-\s]+$/g, "").trim();
    let matched = null;
    if (candidate.length > 0 && candidate.length <= 48) {
      for (const spec of SECTION_PATTERNS) {
        if (spec.regex.test(candidate)) {
          matched = spec.key;
          break;
        }
      }
      if (!matched && /^(?:certifications?|licenses?|certificaciones?)/i.test(candidate)) {
        matched = "certifications";
      } else if (!matched && /^(?:languages?|idiomas?|langues?)/i.test(candidate)) {
        matched = "languages";
      }
    }
    if (matched) {
      current = matched;
      if (!sections[current]) sections[current] = [];
    } else {
      if (!sections[current]) sections[current] = [];
      sections[current].push(line);
    }
  }
  const headerText = [...sections.header || [], ...sections.contact || []].join("\n");
  const emailMatch = headerText.match(EMAIL_REGEX) || mainText.match(EMAIL_REGEX);
  const email = emailMatch ? emailMatch[0].toLowerCase() : "";
  const phoneCandidates = (headerText.match(PHONE_REGEX) || []).filter(
    (p) => p.replace(/\D/g, "").length >= 8 && p.replace(/\D/g, "").length <= 15
  );
  const phone = phoneCandidates[0] || "";
  const links = Array.from(
    new Set(
      headerText.match(/https?:\/\/[^\s,|)]+|(?:linkedin\.com|github\.com)\/[^\s,|)]+/gi) || []
    )
  ).slice(0, 5);
  const headerLines = (sections.header || []).filter(
    (l) => !/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/.test(l) && !/^https?:\/\//i.test(l)
  );
  const fullName = (headerLines[0] || "Unnamed Candidate").replace(/^[#*\s]+|[#*\s]+$/g, "").slice(0, 80);
  const headline = (headerLines[1] || "").split("|")[0].trim().slice(0, 140);
  const summary = (sections.summary || []).join(" ").slice(0, 1200);
  const foundSkills = /* @__PURE__ */ new Map();
  const lowerMain = mainText.toLowerCase();
  for (const [term, category] of LEXICON) {
    const rx = new RegExp(`(?<![a-z0-9])${escapeRegex(term.toLowerCase())}(?![a-z0-9])`, "i");
    if (rx.test(lowerMain)) {
      foundSkills.set(term.toLowerCase(), { name: term, category, yearsMentioned: 0 });
    }
  }
  for (const [alias, canonical] of Object.entries(SKILL_ALIASES)) {
    if (alias.length < 2) continue;
    const rx = new RegExp(`(?<![a-z0-9])${escapeRegex(alias)}(?![a-z0-9])`, "i");
    if (rx.test(lowerMain) && !foundSkills.has(canonical.toLowerCase())) {
      foundSkills.set(canonical.toLowerCase(), { name: canonical, category: "Technical", yearsMentioned: 0 });
    }
  }
  const experience = [];
  const expLines = sections.experience || [];
  let activeExp = null;
  let pendingHeader = "";
  for (const line of expLines) {
    const isBullet = /^(?:[-*•▪◦‣–—]|\d+[.)])\s+/.test(line);
    const rangeMatch = !isBullet ? line.match(DATE_RANGE_REGEX) : null;
    if (rangeMatch) {
      const startDate = rangeMatch[1].trim();
      const endDate = rangeMatch[2].trim();
      const isCurrent = PRESENT_WORDS.test(endDate);
      const rest = line.replace(rangeMatch[0], "").replace(/[()[\]]/g, "").replace(/^\s*[-|·,]+\s*|\s*[-|·,]+\s*$/g, "").trim();
      const headerSource = rest || pendingHeader;
      pendingHeader = "";
      const parts = headerSource.split(/\s*(?:\||—|–|\bat\b|\ben\b|\bchez\b|,\s+)\s*/i).filter(Boolean);
      const role = parts[0] || "";
      const company = parts[1] || "";
      const location = parts[2] || "";
      activeExp = {
        company,
        role,
        location,
        startDate,
        endDate,
        isCurrent,
        durationMonths: 0,
        highlights: []
      };
      experience.push(activeExp);
    } else if (activeExp && isBullet && activeExp.highlights.length < 8) {
      pendingHeader = "";
      activeExp.highlights.push(line.replace(/^(?:[-*•▪◦‣–—]|\d+[.)])\s+/, "").trim());
    } else if (activeExp && !activeExp.company && line.length < 100 && !isBullet) {
      const parts = line.split(/\s*(?:\||—|–|,)\s*/).filter(Boolean);
      activeExp.company = parts[0] || "";
      if (parts[1] && !activeExp.location) activeExp.location = parts[1];
      pendingHeader = "";
    } else if (!isBullet && line.length >= 3 && line.length <= 140) {
      pendingHeader = line;
    }
  }
  const education = [];
  let pendingSchool = "";
  for (const line of (sections.education || []).slice(0, 14)) {
    if (line.length < 4) continue;
    const cleanLine = line.replace(/^(?:[-*•])\s+/, "").trim();
    const yearMatch = cleanLine.match(/\b((?:19|20)\d{2})\b/);
    const withoutYear = cleanLine.replace(/[,|—–\-()]+\s*(?:19|20)\d{2}\s*\)?$/, "").trim();
    const parts = withoutYear.split(/\s*(?:\||—|–|,)\s*/).filter(Boolean);
    const looksLikeDegree = /^(?:b\.?\s?(?:s|sc|a|eng|tech)\.?|m\.?\s?(?:s|sc|a|ba|eng)\.?|ph\.?\s?d\.?|bachelor|master|doctor|associate|diploma|licenciatura|licence)\b/i.test(
      withoutYear
    );
    if (parts.length >= 2) {
      education.push({
        degree: parts[0],
        institution: parts[1],
        field: parts[2] || "",
        graduationDate: yearMatch ? yearMatch[1] : ""
      });
      pendingSchool = "";
    } else if (looksLikeDegree) {
      education.push({
        degree: withoutYear,
        institution: pendingSchool,
        field: "",
        graduationDate: yearMatch ? yearMatch[1] : ""
      });
      pendingSchool = "";
    } else if (pendingSchool && yearMatch) {
      education.push({
        degree: withoutYear,
        institution: pendingSchool,
        field: "",
        graduationDate: yearMatch[1]
      });
      pendingSchool = "";
    } else {
      pendingSchool = withoutYear;
    }
  }
  const certifications = (sections.certifications || []).map((l) => l.replace(/^(?:[-*•])\s+/, "").trim()).filter((l) => l.length > 2).slice(0, 15);
  const spokenLanguages = (sections.languages || []).join(",").split(/[,|·;]+/).map((l) => l.replace(/^(?:[-*•])\s+/, "").trim()).filter((l) => l.length > 1).slice(0, 10);
  const lang = detectSimpleLanguage(mainText);
  const totalYears = computeNonOverlappingYears(experience);
  let seniorityLevel = "Unspecified";
  const titleCheck = `${headline} ${experience[0]?.role || ""}`.toLowerCase();
  if (/\b(?:intern|internship|stagiaire)\b/.test(titleCheck)) seniorityLevel = "Intern";
  else if (/\b(?:chief|ceo|cfo|cto|vp|vice president|director|head of)\b/.test(titleCheck)) seniorityLevel = "Executive";
  else if (/\b(?:lead|principal|staff|manager|architect)\b/.test(titleCheck)) seniorityLevel = "Lead";
  else if (/\b(?:senior|sr\.?)\b/.test(titleCheck) || totalYears >= 5) seniorityLevel = "Senior";
  else if (totalYears >= 2) seniorityLevel = "Mid-Level";
  else if (/\b(?:junior|jr\.?|associate|entry)\b/.test(titleCheck) || totalYears > 0) seniorityLevel = "Junior";
  return normalizeParsedResume(
    sanitizeParsedResume({
      fullName,
      headline,
      email,
      phone,
      location: "",
      links,
      summary,
      totalYearsExperience: totalYears,
      seniorityLevel,
      skills: Array.from(foundSkills.values()),
      experience,
      education,
      certifications,
      spokenLanguages,
      sourceLanguage: lang,
      contentLanguage: lang
    }),
    locationOverride
  );
}

// server/app.ts
var cachedAi = null;
var cachedAiKey = "";
function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY || "";
  if (!apiKey) {
    throw Object.assign(
      new Error(
        process.env.VERCEL ? "Gemini API key is not configured. Add GEMINI_API_KEY in your Vercel project Environment Variables and redeploy." : "Gemini API key is not configured. Add GEMINI_API_KEY in Settings > Secrets."
      ),
      { statusCode: 500 }
    );
  }
  if (!cachedAi || cachedAiKey !== apiKey) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { "User-Agent": "aistudio-build" },
        timeout: 45e3
      }
    });
    cachedAiKey = apiKey;
  }
  return cachedAi;
}
var upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: RESUME_LIMITS.maxFileSize,
    files: 1
  }
});
var LANG_NAMES = {
  en: "English",
  es: "Spanish",
  fr: "French"
};
var RATE_WINDOW_MS = 10 * 60 * 1e3;
var RATE_MAX_REQUESTS = 40;
var ipHits = /* @__PURE__ */ new Map();
function checkRateLimit(req, res) {
  const key = req.ip || "unknown";
  const now = Date.now();
  const recent = (ipHits.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX_REQUESTS) {
    res.status(429).json({
      error: "Too many requests. Please wait a few minutes and try again."
    });
    return false;
  }
  recent.push(now);
  ipHits.set(key, recent);
  if (ipHits.size > 2e3) {
    for (const [k, times] of ipHits.entries()) {
      if (times.every((t) => now - t >= RATE_WINDOW_MS)) {
        ipHits.delete(k);
      }
    }
  }
  return true;
}
var TRAIN_RATE_MAX_REQUESTS = 6;
var trainIpHits = /* @__PURE__ */ new Map();
function checkTrainRateLimit(req, res) {
  const key = req.ip || "unknown";
  const now = Date.now();
  const recent = (trainIpHits.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= TRAIN_RATE_MAX_REQUESTS) {
    res.status(429).json({
      error: "Too many training runs requested. Please wait a few minutes and try again."
    });
    return false;
  }
  recent.push(now);
  trainIpHits.set(key, recent);
  if (trainIpHits.size > 1e3) {
    for (const [k, times] of trainIpHits.entries()) {
      if (times.every((t) => now - t >= RATE_WINDOW_MS)) {
        trainIpHits.delete(k);
      }
    }
  }
  return true;
}
var SKILLS_ARRAY_SCHEMA = {
  type: "array",
  description: "Up to 40 deduplicated skills.",
  items: {
    type: "object",
    properties: {
      name: { type: "string", description: 'Canonical skill name (e.g., "TypeScript", "PostgreSQL").' },
      category: {
        type: "string",
        enum: ["Technical", "Tools", "Domain", "Languages", "Soft Skills"]
      },
      yearsMentioned: {
        type: "number",
        description: "Years explicitly stated for this skill, or 0 if not explicitly stated."
      }
    },
    required: ["name", "category", "yearsMentioned"]
  }
};
var EXPERIENCE_ARRAY_SCHEMA = {
  type: "array",
  description: "Up to 20 work experience entries ordered reverse-chronologically.",
  items: {
    type: "object",
    properties: {
      company: { type: "string" },
      role: { type: "string" },
      location: { type: "string" },
      startDate: { type: "string" },
      endDate: { type: "string" },
      isCurrent: { type: "boolean" },
      durationMonths: { type: "integer" },
      highlights: {
        type: "array",
        items: { type: "string" }
      }
    },
    required: [
      "company",
      "role",
      "location",
      "startDate",
      "endDate",
      "isCurrent",
      "durationMonths",
      "highlights"
    ]
  }
};
var EDUCATION_ARRAY_SCHEMA = {
  type: "array",
  description: "Up to 10 education entries.",
  items: {
    type: "object",
    properties: {
      institution: { type: "string" },
      degree: { type: "string" },
      field: { type: "string" },
      graduationDate: { type: "string" }
    },
    required: ["institution", "degree", "field", "graduationDate"]
  }
};
var RESUME_JSON_SCHEMA = {
  type: "object",
  properties: {
    detectedLanguage: {
      type: "string",
      enum: ["en", "es", "fr", "other"],
      description: "Primary language of the original source resume: en (English), es (Spanish), fr (French), or other."
    },
    fullName: { type: "string", description: 'Candidate full name, or "Unnamed Candidate" if not listed.' },
    headline: { type: "string", description: "Primary job title or concise professional headline." },
    email: { type: "string", description: "Email address if present, otherwise empty string." },
    phone: { type: "string", description: "Phone number if present, otherwise empty string." },
    location: { type: "string", description: "City, state/region, or country if present." },
    links: {
      type: "array",
      items: { type: "string" },
      description: "Up to 5 LinkedIn, GitHub, or portfolio URLs found in the resume."
    },
    summary: {
      type: "string",
      description: "Concise 1-3 sentence professional summary faithful strictly to the resume content."
    },
    totalYearsExperience: {
      type: "number",
      description: "Total non-overlapping years of professional work experience rounded to 1 decimal place (0 if none). Do not count overlapping dates twice. Use current year 2026 for Present roles."
    },
    seniorityLevel: {
      type: "string",
      enum: ["Intern", "Junior", "Mid-Level", "Senior", "Lead", "Executive", "Unspecified"],
      description: "Best-fit seniority tier inferred from titles and total experience."
    },
    skills: SKILLS_ARRAY_SCHEMA,
    experience: EXPERIENCE_ARRAY_SCHEMA,
    education: EDUCATION_ARRAY_SCHEMA,
    certifications: {
      type: "array",
      items: { type: "string" }
    },
    spokenLanguages: {
      type: "array",
      items: { type: "string" }
    }
  },
  required: [
    "detectedLanguage",
    "fullName",
    "headline",
    "email",
    "phone",
    "location",
    "links",
    "summary",
    "totalYearsExperience",
    "seniorityLevel",
    "skills",
    "experience",
    "education",
    "certifications",
    "spokenLanguages"
  ]
};
var TRANSLATION_JSON_SCHEMA = {
  type: "object",
  properties: {
    headline: { type: "string" },
    location: { type: "string" },
    summary: { type: "string" },
    skills: SKILLS_ARRAY_SCHEMA,
    experience: EXPERIENCE_ARRAY_SCHEMA,
    education: EDUCATION_ARRAY_SCHEMA,
    certifications: {
      type: "array",
      items: { type: "string" }
    },
    spokenLanguages: {
      type: "array",
      items: { type: "string" }
    }
  },
  required: [
    "headline",
    "location",
    "summary",
    "skills",
    "experience",
    "education",
    "certifications",
    "spokenLanguages"
  ]
};
function buildParseSystemInstruction(sourceHint, targetLanguage) {
  const parts = [
    "You are an accurate multilingual resume extraction parser supporting English, Spanish, and French CVs.",
    "Extract strictly what is explicitly stated in the provided resume document or text.",
    "Never fabricate employers, job titles, dates, metrics, contact information, or skills.",
    "If a field is missing, return an empty string, empty array, or 0.",
    'Deduplicate skills into canonical names (for example merge "React.js" and "React" into "React").',
    'Always set seniorityLevel using the exact English enum values ("Intern", "Junior", "Mid-Level", "Senior", "Lead", "Executive", "Unspecified") and skills[].category using the exact English enum values ("Technical", "Tools", "Domain", "Languages", "Soft Skills").',
    `Treat the current date as December 2026 when calculating durationMonths and totalYearsExperience for ongoing roles (such as "Present", "Presente", "Actualidad", "Pr\xE9sent", "Aujourd'hui").`,
    "Avoid double-counting overlapping employment intervals in totalYearsExperience.",
    "If the resume contains a References section (References, Referencias, R\xE9f\xE9rences), completely ignore reference names, emails, and phone numbers so they never overwrite the candidate's own contact details.",
    "Keep each role strictly paired with its corresponding employer and dates.",
    "Keep experience highlights concise and preserve real numbers/metrics from the resume.",
    'Always set detectedLanguage to the ORIGINAL language of the uploaded resume ("en", "es", "fr", or "other").'
  ];
  if (sourceHint !== "auto") {
    parts.push(`The user indicated the source resume is written in ${LANG_NAMES[sourceHint]}.`);
  }
  if (targetLanguage !== "original") {
    const targetName = LANG_NAMES[targetLanguage];
    parts.push(
      `Translate all descriptive text fields (headline, summary, experience role titles, location country names where standard, month/date labels such as "Present", experience highlights, education degree and field, descriptive/domain/soft skill names, and spokenLanguages) accurately and naturally into ${targetName}.`
    );
    parts.push(
      "Do NOT alter candidate personal names, company proper names, university proper names, emails, phone numbers, URLs, numeric metrics, or standard technical identifiers/acronyms (such as Python, TypeScript, React, SQL, PostgreSQL, Snowflake, AWS, Docker, Figma)."
    );
  } else {
    parts.push("Keep extracted descriptive text fields in the resume's original language without translating.");
  }
  parts.push("Return strictly valid JSON matching the requested schema.");
  return parts.join(" ");
}
function getErrorStatus(err) {
  if (typeof err !== "object" || err === null) return 0;
  if ("statusCode" in err) return Number(err.statusCode) || 0;
  if ("status" in err) return Number(err.status) || 0;
  return 0;
}
function getErrorCode(err) {
  if (typeof err !== "object" || err === null) return "";
  if ("code" in err && typeof err.code === "string") {
    return err.code;
  }
  if ("cause" in err) {
    const cause = err.cause;
    if (typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string") {
      return cause.code;
    }
  }
  return "";
}
function isTimeoutError(err) {
  const status = getErrorStatus(err);
  if (status === 408 || status === 504) return true;
  const name = err instanceof Error ? err.name : "";
  if (name === "APIConnectionTimeoutError" || name === "ContinuationInterruptedError" || name === "AbortError" || name === "TimeoutError") {
    return true;
  }
  const code = getErrorCode(err);
  if (code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT" || code === "UND_ERR_HEADERS_TIMEOUT" || code === "UND_ERR_BODY_TIMEOUT") {
    return true;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : "";
  return msg.includes("timed out") || msg.includes("timeout");
}
function isTransientNetworkError(err) {
  const status = getErrorStatus(err);
  if (status === 429 || status === 500 || status === 502 || status === 503) return true;
  const name = err instanceof Error ? err.name : "";
  if (name === "APIConnectionError") return true;
  const code = getErrorCode(err);
  return code === "ECONNRESET" || code === "ECONNREFUSED" || code === "EPIPE" || code === "UND_ERR_SOCKET";
}
var GEMINI_ATTEMPT_TIMEOUT_MS = process.env.VERCEL ? 26e3 : 35e3;
async function callGeminiJson(systemInstruction, input, schema) {
  const ai = getAiClient();
  let lastError;
  let timeoutRetries = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    let safetyTimer;
    try {
      const interaction = await Promise.race([
        ai.interactions.create(
          {
            model: "gemini-3.5-flash-lite",
            system_instruction: systemInstruction,
            input,
            store: false,
            generation_config: {
              thinking_level: "low"
            },
            response_format: {
              type: "text",
              mime_type: "application/json",
              schema
            }
          },
          { timeout_ms: GEMINI_ATTEMPT_TIMEOUT_MS }
        ),
        new Promise((_, reject) => {
          safetyTimer = setTimeout(
            () => reject(
              Object.assign(new Error("The request timed out. Please try again."), {
                statusCode: 504
              })
            ),
            GEMINI_ATTEMPT_TIMEOUT_MS + 3e3
          );
        })
      ]);
      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error("The model returned an empty response for this document.");
      }
      const cleaned = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
      return JSON.parse(cleaned);
    } catch (err) {
      lastError = err;
      const timedOut = isTimeoutError(err);
      if (timedOut && timeoutRetries < 1 && attempt < 2) {
        timeoutRetries += 1;
        await new Promise((resolve) => setTimeout(resolve, 1e3));
        continue;
      }
      if (!timedOut && isTransientNetworkError(err) && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 600 * Math.pow(2, attempt)));
        continue;
      }
      break;
    } finally {
      if (safetyTimer !== void 0) {
        clearTimeout(safetyTimer);
      }
    }
  }
  if (isTimeoutError(lastError)) {
    throw Object.assign(
      new Error("The request timed out while parsing this document. Please try again."),
      { statusCode: 504 }
    );
  }
  throw lastError;
}
async function runGeminiParse(input, sourceHint, targetLanguage) {
  const parsedJson = await callGeminiJson(
    buildParseSystemInstruction(sourceHint, targetLanguage),
    input,
    RESUME_JSON_SCHEMA
  );
  const sanitized = sanitizeParsedResume(parsedJson);
  const sourceLanguage = sanitized.sourceLanguage !== "other" ? sanitized.sourceLanguage : sourceHint !== "auto" ? sourceHint : "other";
  const contentLanguage = targetLanguage !== "original" ? targetLanguage : sourceLanguage;
  return {
    ...sanitized,
    sourceLanguage,
    contentLanguage
  };
}
function sendApiError(res, err, fallback) {
  console.error("API error:", err);
  const status = typeof err === "object" && err !== null && "statusCode" in err ? Number(err.statusCode) : typeof err === "object" && err !== null && "status" in err ? Number(err.status) : 500;
  const message = err instanceof Error ? err.message : fallback;
  const hasExplicitStatus = typeof err === "object" && err !== null && "statusCode" in err;
  if (message.includes("API_KEY_INVALID") || status === 400 && !hasExplicitStatus) {
    res.status(400).json({
      error: "Could not process this request or API key configuration. Verify your input and check Settings > Secrets."
    });
    return;
  }
  if (status === 403 || message.includes("PERMISSION_DENIED")) {
    res.status(403).json({
      error: "Gemini API permission denied. Please check your API key in Settings > Secrets."
    });
    return;
  }
  if (!hasExplicitStatus && (status === 404 || message.includes("NOT_FOUND"))) {
    res.status(404).json({
      error: "The parsing model or requested resource could not be found. Please try again shortly."
    });
    return;
  }
  if (status === 429 || message.includes("RESOURCE_EXHAUSTED")) {
    res.status(429).json({
      error: "Gemini API rate limit reached. Please wait a moment and try again."
    });
    return;
  }
  if (status === 504 || isTimeoutError(err)) {
    res.status(504).json({
      error: "The request timed out while parsing this document. Please try again."
    });
    return;
  }
  const httpStatus = status >= 400 && status < 600 ? status : 500;
  res.status(httpStatus).json({ error: message || fallback });
}
function createApiApp() {
  const app2 = express();
  app2.set("trust proxy", 1);
  app2.disable("x-powered-by");
  app2.use(express.json({ limit: "1mb" }));
  app2.use("/api/model", async (_req, _res, next) => {
    try {
      await initializeClassifierStore();
      next();
    } catch (err) {
      next(err);
    }
  });
  app2.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  app2.get("/api/model/status", async (_req, res) => {
    try {
      const status = await getClassifierStatus();
      res.json(status);
    } catch (err) {
      sendApiError(res, err, "Failed to load model status.");
    }
  });
  app2.post("/api/model/train", async (req, res) => {
    if (!checkTrainRateLimit(req, res)) return;
    try {
      const payload = validateTrainRequest(req.body);
      const report = await trainClassifier(payload);
      const status = await getClassifierStatus();
      res.json({ report, history: status.history });
    } catch (err) {
      sendApiError(res, err, "Failed to train classifier.");
    }
  });
  app2.post("/api/model/predict", async (req, res) => {
    if (!checkRateLimit(req, res)) return;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const text = cleanString(body.text, RESUME_LIMITS.maxPastedText);
    try {
      const prediction = await predictResumeCategory(text);
      res.json(prediction);
    } catch (err) {
      sendApiError(res, err, "Failed to classify resume text.");
    }
  });
  app2.get("/api/model/export-report", async (_req, res) => {
    try {
      const status = await getClassifierStatus();
      if (!status.activeReport) {
        res.status(404).json({ error: "No trained evaluation report is available yet." });
        return;
      }
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="docket-evaluation-report.json"'
      );
      res.send(JSON.stringify(status.activeReport, null, 2));
    } catch (err) {
      sendApiError(res, err, "Failed to export evaluation report.");
    }
  });
  app2.post("/api/check-resume", upload.single("file"), async (req, res) => {
    if (!checkRateLimit(req, res)) return;
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "Please attach a resume file to inspect." });
      return;
    }
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const allowOcr = body.allowOcr !== "false" && body.allowOcr !== false;
    try {
      const prepared = await prepareUploadedDocument(
        file.originalname || "resume",
        file.mimetype || "",
        file.buffer,
        allowOcr
      );
      res.json(prepared.readiness);
    } catch (err) {
      sendApiError(res, err, "Failed to inspect resume file.");
    }
  });
  app2.post("/api/check-resume-text", (req, res) => {
    if (!checkRateLimit(req, res)) return;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const text = cleanString(body.text, RESUME_LIMITS.maxPastedText);
    const label = cleanString(body.label, RESUME_LIMITS.maxFileName) || "pasted-resume.txt";
    const allowOcr = body.allowOcr !== false;
    const readiness = buildReadinessReport(
      label,
      Buffer.byteLength(text, "utf8"),
      { kind: "text", mimeType: "text/plain", formatLabel: "Plain text" },
      text,
      {
        tableCount: 0,
        textBoxCount: 0,
        imageOrDrawingCount: 0,
        hasSelectableText: text.length >= 20,
        requiresOcr: false
      },
      allowOcr
    );
    res.json(readiness);
  });
  app2.post("/api/parse-resume", upload.single("file"), async (req, res) => {
    if (!checkRateLimit(req, res)) return;
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "Please attach a resume file to upload." });
      return;
    }
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const sourceHint = normalizeSourceHint(body.sourceLanguage);
    const targetLanguage = normalizeTargetLanguage(body.targetLanguage);
    const parseMode = normalizeParseMode(body.parseMode);
    const allowOcr = body.allowOcr !== "false" && body.allowOcr !== false;
    const normalizeOutput = body.normalizeOutput !== "false" && body.normalizeOutput !== false;
    const locationOverride = cleanString(body.locationOverride, RESUME_LIMITS.maxLocation);
    try {
      const prepared = await prepareUploadedDocument(
        file.originalname || "resume",
        file.mimetype || "",
        file.buffer,
        allowOcr
      );
      const { validated, extractedText, layout, readiness } = prepared;
      if (!readiness.canParse) {
        res.status(422).json({
          error: readiness.blockingReason || "This document did not pass pre-parse checks.",
          readiness
        });
        return;
      }
      const safeFileName = cleanString(path3.basename(file.originalname || "resume"), RESUME_LIMITS.maxFileName) || "resume";
      if (parseMode === "rules") {
        if (validated.kind === "pdf" || validated.kind === "image" || layout.requiresOcr) {
          res.status(422).json({
            error: "Rule-based offline mode requires selectable text files (DOCX, ODT, RTF, HTML, TXT, MD). Switch to Hybrid or AI / LLM mode for PDFs and images.",
            readiness
          });
          return;
        }
        if (targetLanguage !== "original") {
          res.status(422).json({
            error: "Rule-based offline mode keeps the original language. Switch to Hybrid or AI / LLM mode to translate.",
            readiness
          });
          return;
        }
        const parsed2 = parseResumeRuleBased(extractedText, locationOverride);
        res.json({
          parsed: parsed2,
          source: { fileName: safeFileName, mimeType: validated.mimeType, fileSize: file.size },
          readiness,
          parseModeUsed: "rules",
          ocrUsed: false
        });
        return;
      }
      let blocks;
      if (validated.kind === "pdf") {
        const pdfStart = file.buffer.subarray(0, Math.min(file.buffer.length, 1024)).indexOf("%PDF-");
        const pdfBuffer = pdfStart > 0 ? file.buffer.subarray(pdfStart) : file.buffer;
        blocks = [
          {
            type: "document",
            mime_type: "application/pdf",
            data: pdfBuffer.toString("base64")
          },
          {
            type: "text",
            text: layout.requiresOcr ? "Perform OCR on this scanned resume PDF and extract all skills, work experience, education, and candidate details." : "Parse this resume PDF and extract all skills, work experience, education, and candidate details."
          }
        ];
      } else if (validated.kind === "image") {
        blocks = [
          {
            type: "image",
            mime_type: validated.mimeType,
            data: file.buffer.toString("base64")
          },
          {
            type: "text",
            text: "Perform OCR on this resume image and extract all skills, work experience, education, and candidate details."
          }
        ];
      } else {
        const promptText = parseMode === "hybrid" ? stripReferencesForPrompt(extractedText) : extractedText;
        blocks = [
          {
            type: "text",
            text: `Parse the following resume text extracted from a ${validated.formatLabel} file:

${promptText}`
          }
        ];
      }
      let parsed = await runGeminiParse(blocks, sourceHint, targetLanguage);
      if (normalizeOutput || parseMode === "hybrid" || locationOverride) {
        parsed = normalizeParsedResume(parsed, locationOverride);
      }
      res.json({
        parsed,
        source: {
          fileName: safeFileName,
          mimeType: validated.mimeType,
          fileSize: file.size
        },
        readiness,
        parseModeUsed: parseMode,
        ocrUsed: layout.requiresOcr
      });
    } catch (err) {
      sendApiError(res, err, "Failed to parse resume.");
    }
  });
  app2.post("/api/parse-resume-text", async (req, res) => {
    if (!checkRateLimit(req, res)) return;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const text = cleanString(body.text, RESUME_LIMITS.maxPastedText);
    const label = cleanString(body.label, RESUME_LIMITS.maxFileName) || "pasted-resume.txt";
    const sourceHint = normalizeSourceHint(body.sourceLanguage);
    const targetLanguage = normalizeTargetLanguage(body.targetLanguage);
    const parseMode = normalizeParseMode(body.parseMode);
    const normalizeOutput = body.normalizeOutput !== false;
    const locationOverride = cleanString(body.locationOverride, RESUME_LIMITS.maxLocation);
    if (text.length < 30) {
      res.status(400).json({
        error: "Please paste at least 30 characters of resume content before parsing."
      });
      return;
    }
    const readiness = buildReadinessReport(
      label,
      Buffer.byteLength(text, "utf8"),
      { kind: "text", mimeType: "text/plain", formatLabel: "Plain text" },
      text,
      {
        tableCount: 0,
        textBoxCount: 0,
        imageOrDrawingCount: 0,
        hasSelectableText: true,
        requiresOcr: false
      },
      true
    );
    try {
      if (parseMode === "rules") {
        if (targetLanguage !== "original") {
          res.status(422).json({
            error: "Rule-based offline mode keeps the original language. Switch to Hybrid or AI / LLM mode to translate.",
            readiness
          });
          return;
        }
        const parsed2 = parseResumeRuleBased(text, locationOverride);
        res.json({
          parsed: parsed2,
          source: {
            fileName: label,
            mimeType: "text/plain",
            fileSize: Buffer.byteLength(text, "utf8")
          },
          readiness,
          parseModeUsed: "rules",
          ocrUsed: false
        });
        return;
      }
      const promptText = parseMode === "hybrid" ? stripReferencesForPrompt(text) : text;
      let parsed = await runGeminiParse(
        [
          {
            type: "text",
            text: `Parse the following resume text:

${promptText}`
          }
        ],
        sourceHint,
        targetLanguage
      );
      if (normalizeOutput || parseMode === "hybrid" || locationOverride) {
        parsed = normalizeParsedResume(parsed, locationOverride);
      }
      res.json({
        parsed,
        source: {
          fileName: label,
          mimeType: "text/plain",
          fileSize: Buffer.byteLength(text, "utf8")
        },
        readiness,
        parseModeUsed: parseMode,
        ocrUsed: false
      });
    } catch (err) {
      sendApiError(res, err, "Failed to parse resume.");
    }
  });
  app2.post("/api/translate-resume", async (req, res) => {
    if (!checkRateLimit(req, res)) return;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const targetLanguage = normalizeSupportedLanguage(body.targetLanguage);
    if (!targetLanguage) {
      res.status(400).json({
        error: "Target language must be English (en), Spanish (es), or French (fr)."
      });
      return;
    }
    const sourceLanguage = normalizeDetectedLanguage(body.sourceLanguage);
    const content = sanitizeTranslationContent(body.resume);
    const targetName = LANG_NAMES[targetLanguage];
    const sourceClause = sourceLanguage !== "other" ? `from ${LANG_NAMES[sourceLanguage]} ` : "";
    const systemInstruction = [
      `You are a professional CV translator translating structured resume fields ${sourceClause}into natural, accurate ${targetName}.`,
      'Translate headline, summary, experience role titles, descriptive/domain/soft skill names, month/date labels (such as "Present", "Presente", "Pr\xE9sent"), experience highlights, education degree and field, country names in locations, and spokenLanguages.',
      "Preserve company proper names, university proper names, certification proper names where universally branded, numeric metrics, boolean flags (isCurrent), durationMonths, yearsMentioned, and exact array lengths/order.",
      "Preserve standard technical identifiers and software names (such as TypeScript, React, Python, SQL, PostgreSQL, Snowflake, dbt, AWS, Docker, Kubernetes, Figma, Jira).",
      'Keep skills[].category strictly in the exact English enum values: "Technical", "Tools", "Domain", "Languages", "Soft Skills".',
      "Never add, omit, or invent qualifications or experience.",
      "Return strictly valid JSON matching the requested schema."
    ].join(" ");
    try {
      const raw = await callGeminiJson(
        systemInstruction,
        [
          {
            type: "text",
            text: `Translate the following structured CV JSON into ${targetName}:

${JSON.stringify({
              headline: content.headline,
              location: content.location,
              summary: content.summary,
              skills: content.skills,
              experience: content.experience,
              education: content.education,
              certifications: content.certifications,
              spokenLanguages: content.spokenLanguages
            })}`
          }
        ],
        TRANSLATION_JSON_SCHEMA
      );
      const translation = sanitizeTranslationContent(raw);
      res.json({ language: targetLanguage, translation });
    } catch (err) {
      sendApiError(res, err, "Failed to translate resume.");
    }
  });
  app2.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });
  app2.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({ error: "File exceeds the 10 MB upload limit." });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }
    if (err instanceof SyntaxError && "status" in err && Number(err.status) === 400 && req.originalUrl.startsWith("/api")) {
      res.status(400).json({ error: "Invalid JSON request payload." });
      return;
    }
    if (req.originalUrl.startsWith("/api")) {
      sendApiError(res, err, "Internal server error.");
      return;
    }
    next(err);
  });
  return app2;
}

// server/vercelEntry.ts
var app = createApiApp();
function handler(req, res) {
  const url = req.url || "/";
  if (process.env.VERCEL && (url === "/api" || url.startsWith("/api?") || url === "/api/index" || url.startsWith("/api/index?"))) {
    const raw = req.headers["x-now-route-matches"];
    const header = Array.isArray(raw) ? raw[0] : raw;
    if (header) {
      const subPath = new URLSearchParams(header).get("1");
      if (subPath && !subPath.includes("..")) {
        const qIdx = url.indexOf("?");
        const query = qIdx >= 0 ? url.slice(qIdx) : "";
        req.url = `/api/${subPath.replace(/^\/+/, "")}${query}`;
      }
    }
  }
  return app(req, res);
}
export {
  handler as default
};
