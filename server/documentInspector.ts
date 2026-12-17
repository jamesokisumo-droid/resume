import path from 'node:path';
import zlib from 'node:zlib';
import mammoth from 'mammoth';
import type {
  DocumentLayoutStats,
  DocumentReadinessReport,
  ParseMode,
  ReadinessCheckItem,
} from '../src/types/pipeline.ts';
import type {
  DetectedLanguage,
  ParsedEducation,
  ParsedExperience,
  ParsedResumeData,
  ParsedSkill,
  SeniorityLevel,
  SkillCategory,
} from '../src/types/resume.ts';
import { RESUME_LIMITS, cleanString, sanitizeParsedResume } from '../src/lib/validation.ts';

export type DetectedKind = 'pdf' | 'docx' | 'odt' | 'rtf' | 'html' | 'image' | 'text';

export interface ValidatedFile {
  kind: DetectedKind;
  mimeType: string;
  formatLabel: string;
}

export interface LayoutProbe {
  tableCount: number;
  textBoxCount: number;
  imageOrDrawingCount: number;
  hasSelectableText: boolean;
  requiresOcr: boolean;
}

export interface PreparedDocument {
  validated: ValidatedFile;
  extractedText: string;
  layout: LayoutProbe;
  readiness: DocumentReadinessReport;
}

const MAX_ZIP_ENTRIES = 200;
const MAX_ZIP_ENTRY_UNCOMPRESSED = 10 * 1024 * 1024; // 10 MB

function hasPrefix(buf: Buffer, bytes: number[]): boolean {
  if (buf.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) {
    if (buf[i] !== bytes[i]) return false;
  }
  return true;
}

/**
 * Safe bounded ZIP entry extractor reading from the End of Central Directory (EOCD).
 * Enforces strict entry-count, path-traversal, and inflateRawSync maxOutputLength caps.
 */
function readZipTextEntry(buf: Buffer, wantedEntry: string): string | null {
  if (buf.length < 22) return null;
  const maxCommentSearch = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= maxCommentSearch; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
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
    if (buf.readUInt32LE(pos) !== 0x02014b50) return null;

    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);

    if (pos + 46 + nameLen > buf.length) return null;
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.includes('..') || name.startsWith('/') || name.includes('\\')) continue;
    if (name !== wantedEntry) continue;
    if (uncompSize > MAX_ZIP_ENTRY_UNCOMPRESSED || compSize > buf.length) return null;

    if (localHeaderOffset + 30 > buf.length) return null;
    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) return null;
    const lNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    if (dataStart + compSize > buf.length) return null;

    const compressed = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) {
      return compressed.toString('utf8');
    }
    if (method === 8) {
      const inflated = zlib.inflateRawSync(compressed, {
        maxOutputLength: MAX_ZIP_ENTRY_UNCOMPRESSED,
      });
      return inflated.toString('utf8');
    }
    return null;
  }
  return null;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&#(\d{1,6});/g, (_, num) => {
      const code = Number(num);
      return code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&#x([0-9a-f]{1,5});/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    });
}

function extractTextFromHtml(raw: string): { text: string; tableCount: number; imageCount: number } {
  const tableCount = (raw.match(/<table\b/gi) || []).length;
  const imageCount = (raw.match(/<img\b|<svg\b/gi) || []).length;
  const stripped = raw
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|head)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(br|hr)\b[^>]*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h1|h2|h3|h4|h5|h6|section|article|header|footer)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');
  const decoded = decodeXmlEntities(stripped)
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return { text: decoded, tableCount, imageCount };
}

function extractTextFromOdtXml(xml: string): {
  text: string;
  tableCount: number;
  textBoxCount: number;
  drawingCount: number;
} {
  const tableCount = (xml.match(/<table:table(?=[\s>/])/g) || []).length;
  const textBoxCount = (xml.match(/<draw:text-box(?=[\s>/])/g) || []).length;
  const drawingCount = (xml.match(/<draw:frame(?=[\s>/])|<draw:image(?=[\s>/])/g) || []).length;
  const bodyMatch = xml.match(/<office:body[\s\S]*<\/office:body>/);
  const body = bodyMatch ? bodyMatch[0] : xml;
  const stripped = body
    .replace(/<text:tab\b[^>]*\/>/g, ' ')
    .replace(/<text:line-break\b[^>]*\/>/g, '\n')
    .replace(/<text:s\b[^>]*\/>/g, ' ')
    .replace(/<text:list-item\b[^>]*>/g, '\n- ')
    .replace(/<\/(text:p|text:h|text:list-item|table:table-row)>/g, '\n')
    .replace(/<\/table:table-cell>/g, ' | ')
    .replace(/<[^>]+>/g, '');
  const decoded = decodeXmlEntities(stripped)
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return { text: decoded, tableCount, textBoxCount, drawingCount };
}

/**
 * Pure-string iterative RTF-to-plain-text converter (skips metadata/font/image groups).
 */
function extractTextFromRtf(rtf: string): { text: string; tableCount: number; imageCount: number } {
  const skipGroups = new Set([
    'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer',
    'headerl', 'headerr', 'footerl', 'footerr', 'listtable', 'listoverridetable', 'revtbl',
    'rsidtbl', 'mmathPr', 'themedata', 'colorschememapping', 'latentstyles', 'datastore',
  ]);
  const out: string[] = [];
  const stack: boolean[] = [];
  let skipDepth = 0;
  let tableCount = 0;
  let imageCount = 0;
  let ucSkip = 1;
  const n = rtf.length;
  let i = 0;

  while (i < n && out.length < RESUME_LIMITS.maxPastedText * 2) {
    const ch = rtf[i];
    if (ch === '{') {
      stack.push(skipDepth > 0);
      if (skipDepth > 0) skipDepth++;
      i++;
      continue;
    }
    if (ch === '}') {
      const wasSkipping = stack.pop();
      if (skipDepth > 0 && wasSkipping !== undefined) skipDepth--;
      i++;
      continue;
    }
    if (ch === '\\') {
      i++;
      if (i >= n) break;
      const next = rtf[i];
      if (next === '\\' || next === '{' || next === '}') {
        if (skipDepth === 0) out.push(next);
        i++;
        continue;
      }
      if (next === '~') {
        if (skipDepth === 0) out.push(' ');
        i++;
        continue;
      }
      if (next === '-' || next === '_') {
        if (skipDepth === 0) out.push(next === '_' ? '-' : '');
        i++;
        continue;
      }
      if (next === '\r' || next === '\n') {
        if (skipDepth === 0) out.push('\n');
        i++;
        continue;
      }
      if (next === '*') {
        // Ignorable destination group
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
      // Control word
      const start = i;
      while (i < n && /[a-zA-Z]/.test(rtf[i])) i++;
      const word = rtf.slice(start, i);
      let paramStr = '';
      if (i < n && (rtf[i] === '-' || /\d/.test(rtf[i]))) {
        const pStart = i;
        i++;
        while (i < n && /\d/.test(rtf[i])) i++;
        paramStr = rtf.slice(pStart, i);
      }
      if (i < n && rtf[i] === ' ') i++;

      if (word === 'pict') imageCount++;
      if (word === 'trowd') tableCount++;
      if (skipGroups.has(word)) {
        if (skipDepth === 0) skipDepth = 1;
        continue;
      }
      if (skipDepth > 0) continue;

      if (word === 'uc' && paramStr) {
        ucSkip = Math.max(0, Math.min(8, parseInt(paramStr, 10) || 1));
      } else if (word === 'u' && paramStr) {
        let code = parseInt(paramStr, 10);
        if (code < 0) code += 65536;
        if (code >= 32 && code <= 0x10ffff) out.push(String.fromCharCode(code));
        i = Math.min(n, i + ucSkip);
      } else if (word === 'par' || word === 'line' || word === 'row') {
        out.push('\n');
      } else if (word === 'tab' || word === 'cell') {
        out.push(' ');
      } else if (word === 'bullet') {
        out.push('- ');
      } else if (word === 'endash' || word === 'emdash') {
        out.push(' - ');
      }
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    if (skipDepth === 0) out.push(ch);
    i++;
  }

  const text = out
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return { text, tableCount, imageCount };
}

function probePdfStructure(buf: Buffer): { hasSelectableText: boolean; imageCount: number } {
  const sample = buf.subarray(0, Math.min(buf.length, 4 * 1024 * 1024)).toString('latin1');
  const fontHits = (sample.match(/\/Type\s*\/Font\b|\/FontName\b|\/BaseFont\b/g) || []).length;
  const textOpHits = (sample.match(/\bBT\b[\s\S]{1,400}?\b(Tj|TJ|')\b/g) || []).length;
  const toUnicodeHits = (sample.match(/\/ToUnicode\b/g) || []).length;
  const imageCount = (sample.match(/\/Subtype\s*\/Image\b/g) || []).length;
  const hasSelectableText = fontHits > 0 || textOpHits > 0 || toUnicodeHits > 0;
  return { hasSelectableText, imageCount };
}

export function validateUploadedFile(
  fileName: string,
  mimeType: string,
  buf: Buffer
): ValidatedFile | null {
  const ext = path.extname(fileName || '').toLowerCase();
  const normalizedMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  const hasUnknownExt = !ext || ext === '.bin' || ext === '.tmp';
  if (!buf || buf.length === 0) return null;

  const isPdfMime =
    normalizedMime === 'application/pdf' ||
    normalizedMime === 'application/x-pdf' ||
    normalizedMime === 'application/acrobat' ||
    normalizedMime === 'application/vnd.pdf' ||
    normalizedMime === 'text/pdf' ||
    normalizedMime === 'text/x-pdf';
  const hasPdfSignature = buf.subarray(0, Math.min(buf.length, 1024)).includes('%PDF-');

  if ((ext === '.pdf' || isPdfMime || hasUnknownExt) && hasPdfSignature) {
    return { kind: 'pdf', mimeType: 'application/pdf', formatLabel: 'PDF' };
  }

  if (hasPrefix(buf, [0x50, 0x4b, 0x03, 0x04])) {
    if (
      ext === '.odt' ||
      normalizedMime === 'application/vnd.oasis.opendocument.text' ||
      (hasUnknownExt &&
        readZipTextEntry(buf, 'mimetype')?.trim() === 'application/vnd.oasis.opendocument.text')
    ) {
      return {
        kind: 'odt',
        mimeType: 'application/vnd.oasis.opendocument.text',
        formatLabel: 'ODT (ODF)',
      };
    }
    if (
      ext === '.docx' ||
      normalizedMime ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      (hasUnknownExt && readZipTextEntry(buf, 'word/document.xml') !== null)
    ) {
      return {
        kind: 'docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        formatLabel: 'DOCX',
      };
    }
  }

  if (
    (ext === '.rtf' ||
      normalizedMime === 'application/rtf' ||
      normalizedMime === 'text/rtf' ||
      hasUnknownExt) &&
    hasPrefix(buf, [0x7b, 0x5c, 0x72, 0x74, 0x66])
  ) {
    return { kind: 'rtf', mimeType: 'application/rtf', formatLabel: 'RTF' };
  }

  if (ext === '.html' || ext === '.htm' || normalizedMime === 'text/html') {
    const sample = buf.subarray(0, Math.min(buf.length, 4096));
    if (sample.includes(0x00)) return null;
    return { kind: 'html', mimeType: 'text/html', formatLabel: 'HTML' };
  }

  if (
    (ext === '.png' || normalizedMime === 'image/png' || hasUnknownExt) &&
    hasPrefix(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  ) {
    return { kind: 'image', mimeType: 'image/png', formatLabel: 'PNG image' };
  }

  if (
    (ext === '.jpg' ||
      ext === '.jpeg' ||
      normalizedMime === 'image/jpeg' ||
      normalizedMime === 'image/jpg' ||
      hasUnknownExt) &&
    hasPrefix(buf, [0xff, 0xd8, 0xff])
  ) {
    return { kind: 'image', mimeType: 'image/jpeg', formatLabel: 'JPEG image' };
  }

  if (
    (ext === '.webp' || normalizedMime === 'image/webp' || hasUnknownExt) &&
    buf.length >= 12 &&
    hasPrefix(buf, [0x52, 0x49, 0x46, 0x46]) &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { kind: 'image', mimeType: 'image/webp', formatLabel: 'WEBP image' };
  }

  if (
    ext === '.txt' ||
    ext === '.md' ||
    normalizedMime === 'text/plain' ||
    normalizedMime === 'text/markdown'
  ) {
    const sample = buf.subarray(0, Math.min(buf.length, 4096));
    if (sample.includes(0x00)) return null;
    return {
      kind: 'text',
      mimeType: ext === '.md' ? 'text/markdown' : 'text/plain',
      formatLabel: ext === '.md' ? 'Markdown' : 'Plain text',
    };
  }

  return null;
}

const SECTION_PATTERNS: { key: string; label: string; regex: RegExp }[] = [
  {
    key: 'experience',
    label: 'Experience',
    regex: /^(?:work\s+|professional\s+)?(?:experience|employment|career\s+history|experiencia(?:\s+laboral|\s+profesional)?|exp[eé]riences?(?:\s+professionnelles?)?)\b/i,
  },
  {
    key: 'education',
    label: 'Education',
    regex: /^(?:education|academic\s+background|qualifications|educaci[oó]n|formaci[oó]n(?:\s+acad[eé]mica)?|[eé]ducation|formation)\b/i,
  },
  {
    key: 'skills',
    label: 'Skills',
    regex: /^(?:technical\s+|core\s+|key\s+)?(?:skills|competencies|technologies|habilidades|competencias|conocimientos|aptitudes|comp[eé]tences)\b/i,
  },
  {
    key: 'summary',
    label: 'Summary',
    regex: /^(?:professional\s+|executive\s+)?(?:summary|profile|objective|about|resumen|perfil(?:\s+profesional)?|objetivo|r[eé]sum[eé]|profil|[àa]\s+propos)\b/i,
  },
  {
    key: 'contact',
    label: 'Contact',
    regex: /^(?:contact(?:\s+details|\s+information)?|contacto|datos\s+personales|coordonn[eé]es)\b/i,
  },
];

const REFERENCES_HEADER_REGEX =
  /^(?:references?|referencias?(?:\s+laborales|\s+personales)?|r[eé]f[eé]rences?)(?:\s*:)?$/i;

const EMAIL_REGEX = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g;
const PHONE_REGEX = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)?\d{3,4}[\s.-]?\d{3,4}\b/g;

function detectSimpleLanguage(text: string): DetectedLanguage {
  const lower = ` ${text.toLowerCase()} `;
  const count = (words: string[]) => {
    let total = 0;
    for (const w of words) {
      if (lower.includes(` ${w} `)) total++;
    }
    return total;
  };
  const en = count(['experience', 'education', 'skills', 'summary', 'present', 'developed', 'managed', 'with', 'and', 'the']);
  const es = count(['experiencia', 'educación', 'educacion', 'habilidades', 'formación', 'actualidad', 'desarrollo', 'gestión', 'con', 'para']);
  const fr = count(['expérience', 'experience', 'compétences', 'formation', 'présent', 'développement', 'gestion', 'avec', 'pour', 'des']);
  const max = Math.max(en, es, fr);
  if (max < 2) return 'other';
  if (es > en && es > fr) return 'es';
  if (fr > en && fr >= es) return 'fr';
  return 'en';
}

function stripReferencesSection(text: string): { mainText: string; hasReferences: boolean } {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const cleaned = lines[i].replace(/^[#*_:\-\s]+|[#*_:\-\s]+$/g, '').trim();
    if (REFERENCES_HEADER_REGEX.test(cleaned) && i >= Math.floor(lines.length * 0.4)) {
      return { mainText: lines.slice(0, i).join('\n').trim(), hasReferences: true };
    }
  }
  return { mainText: text, hasReferences: false };
}

export function buildReadinessReport(
  fileName: string,
  fileSize: number,
  validated: ValidatedFile,
  text: string,
  layout: LayoutProbe,
  allowOcr: boolean
): DocumentReadinessReport {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const nonEmptyLines = lines.filter((l) => l.length > 0);
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;

  let bulletCount = 0;
  let longParagraphCount = 0;
  const foundKeys = new Set<string>();
  let hasReferencesSection = false;

  for (const line of nonEmptyLines) {
    if (/^(?:[-*•▪◦‣–—]|\d+[.)])\s+/.test(line)) {
      bulletCount++;
    } else if (line.length > 480) {
      longParagraphCount++;
    }
    const headerCandidate = line.replace(/^[#*_:\-\s]+|[#*_:\-\s]+$/g, '').trim();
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
    (p) => p.replace(/\D/g, '').length >= 8 && p.replace(/\D/g, '').length <= 15
  );
  const phones = new Set(phoneMatches.map((p) => p.replace(/\D/g, '')));

  if (emails.size > 0 || phones.size > 0) {
    foundKeys.add('contact');
  }

  const coreSections = ['contact', 'experience', 'education', 'skills'];
  const labelMap: Record<string, string> = {
    contact: 'Contact',
    experience: 'Experience',
    education: 'Education',
    skills: 'Skills',
    summary: 'Summary',
  };
  const sectionsFound = Array.from(foundKeys).map((k) => labelMap[k] || k);
  const sectionsMissing = coreSections
    .filter((k) => !foundKeys.has(k))
    .map((k) => labelMap[k]);

  // Detect date format styles
  const dateFormats = new Set<string>();
  if (
    /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|ene|abr|ago|dic|f[eé]v|avr|mai|juin|juil|ao[uû]|d[eé]c)[a-z.]*\s+(?:19|20)\d{2}\b/i.test(
      text
    )
  ) {
    dateFormats.add('Month Year');
  }
  if (/\b(?:0?[1-9]|1[0-2])\/(?:19|20)\d{2}\b/.test(text)) {
    dateFormats.add('MM/YYYY');
  }
  if (/\b(?:19|20)\d{2}-(?:0[1-9]|1[0-2])\b/.test(text)) {
    dateFormats.add('YYYY-MM');
  }
  if (/\b(?:19|20)\d{2}\s*(?:[-–—]|to|a|à)\s*(?:(?:19|20)\d{2}|present|current|actualidad|pr[eé]sent)\b/i.test(text)) {
    if (dateFormats.size === 0) dateFormats.add('YYYY–YYYY');
  }
  const dateFormatsFound = Array.from(dateFormats);

  const checks: ReadinessCheckItem[] = [];
  let canParse = true;
  let blockingReason: string | undefined;

  // 1. Format & selectable text
  if (layout.requiresOcr) {
    if (allowOcr) {
      checks.push({
        id: 'format',
        label: 'Format & selectable text',
        status: 'warn',
        detail:
          validated.kind === 'image'
            ? `${validated.formatLabel} contains no selectable text. OCR is enabled, so AI/Hybrid mode can read it.`
            : 'PDF appears to be a scanned image without embedded fonts. OCR is enabled, so AI/Hybrid mode will read it.',
      });
    } else {
      canParse = false;
      blockingReason = `${validated.formatLabel} requires OCR, which is currently disabled. Enable OCR or upload a selectable DOCX, PDF, ODT, RTF, HTML, or TXT file.`;
      checks.push({
        id: 'format',
        label: 'Format & selectable text',
        status: 'fail',
        detail: blockingReason,
      });
    }
  } else {
    checks.push({
      id: 'format',
      label: 'Format & selectable text',
      status: 'pass',
      detail: `${validated.formatLabel} contains directly readable text.`,
    });
  }

  // 2. Layout & reading order
  if (layout.tableCount > 0 || layout.textBoxCount > 0 || layout.imageOrDrawingCount > 0) {
    const bits: string[] = [];
    if (layout.tableCount > 0) bits.push(`${layout.tableCount} table${layout.tableCount === 1 ? '' : 's'}`);
    if (layout.textBoxCount > 0) bits.push(`${layout.textBoxCount} text box${layout.textBoxCount === 1 ? '' : 'es'}`);
    if (layout.imageOrDrawingCount > 0) bits.push(`${layout.imageOrDrawingCount} embedded graphic${layout.imageOrDrawingCount === 1 ? '' : 's'}`);
    checks.push({
      id: 'layout',
      label: 'Layout & reading order',
      status: 'warn',
      detail: `Detected ${bits.join(', ')}. Complex columns or text boxes can scramble reading order in rule-based parsers; AI or Hybrid mode handles them best.`,
    });
  } else {
    checks.push({
      id: 'layout',
      label: 'Layout & reading order',
      status: 'pass',
      detail: 'No tables, floating text boxes, or embedded graphics detected.',
    });
  }

  // Text-based checks (when extracted text is available; binary PDFs are parsed directly by Gemini)
  const hasTextToInspect = text.trim().length >= 30;
  if (hasTextToInspect) {
    // 3. Section headers
    if (sectionsMissing.length === 0) {
      checks.push({
        id: 'sections',
        label: 'Predictable section headers',
        status: 'pass',
        detail: `Found core sections: ${sectionsFound.join(', ')}.`,
      });
    } else if (sectionsMissing.length <= 2) {
      checks.push({
        id: 'sections',
        label: 'Predictable section headers',
        status: 'warn',
        detail: `Found ${sectionsFound.length > 0 ? sectionsFound.join(', ') : 'none'}. Missing standard labels: ${sectionsMissing.join(', ')}.`,
      });
    } else {
      checks.push({
        id: 'sections',
        label: 'Predictable section headers',
        status: 'fail',
        detail: `Most standard section headers are missing (${sectionsMissing.join(', ')}). Clear labels help split fields reliably.`,
      });
    }

    // 4. Date consistency
    if (dateFormatsFound.length <= 1) {
      checks.push({
        id: 'dates',
        label: 'Consistent date formatting',
        status: 'pass',
        detail:
          dateFormatsFound.length === 1
            ? `Consistent ${dateFormatsFound[0]} format detected.`
            : 'No conflicting date formats detected.',
      });
    } else {
      checks.push({
        id: 'dates',
        label: 'Consistent date formatting',
        status: 'warn',
        detail: `Mixed date formats detected (${dateFormatsFound.join(', ')}). Normalization will standardize them to Month Year.`,
      });
    }

    // 5. Bullet structure
    if (bulletCount >= 3 && longParagraphCount === 0) {
      checks.push({
        id: 'bullets',
        label: 'Bullet & paragraph structure',
        status: 'pass',
        detail: `${bulletCount} concise bullet lines detected with no dense prose blocks.`,
      });
    } else if (longParagraphCount > 0) {
      checks.push({
        id: 'bullets',
        label: 'Bullet & paragraph structure',
        status: 'warn',
        detail: `Found ${longParagraphCount} dense paragraph${longParagraphCount === 1 ? '' : 's'} over 480 characters (${bulletCount} bullets). Shorter bullets improve extraction accuracy.`,
      });
    } else {
      checks.push({
        id: 'bullets',
        label: 'Bullet & paragraph structure',
        status: 'warn',
        detail: `Only ${bulletCount} bullet line${bulletCount === 1 ? '' : 's'} detected. Structured bullet points make role highlights easier to extract.`,
      });
    }

    // 6. Extraneous contact data / references
    if (hasReferencesSection || emails.size > 1 || phones.size > 1) {
      const reasons: string[] = [];
      if (hasReferencesSection) reasons.push('a References section');
      if (emails.size > 1) reasons.push(`${emails.size} email addresses`);
      if (phones.size > 1) reasons.push(`${phones.size} phone numbers`);
      checks.push({
        id: 'contacts',
        label: 'Single candidate contact block',
        status: 'warn',
        detail: `Found ${reasons.join(' and ')}. Docket isolates reference sections so they do not overwrite the candidate's own contact info.`,
      });
    } else {
      checks.push({
        id: 'contacts',
        label: 'Single candidate contact block',
        status: 'pass',
        detail: 'No duplicate contact details or trailing References section detected.',
      });
    }
  } else if (validated.kind === 'pdf' || validated.kind === 'image') {
    checks.push({
      id: 'sections',
      label: 'Predictable section headers',
      status: 'pass',
      detail: 'Evaluated during multimodal extraction (binary PDF/image layout).',
    });
  } else {
    canParse = false;
    blockingReason = 'This file appears empty or contains fewer than 30 readable characters.';
    checks.push({
      id: 'content',
      label: 'Readable text length',
      status: 'fail',
      detail: blockingReason,
    });
  }

  const passCount = checks.filter((c) => c.status === 'pass').length;
  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const failCount = checks.filter((c) => c.status === 'fail').length;
  const overall = failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass';

  const stats: DocumentLayoutStats = {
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
    detectedLanguageHint: hasTextToInspect ? detectSimpleLanguage(text) : 'other',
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
    textPreview: text.slice(0, 1200),
  };
}

export async function prepareUploadedDocument(
  fileName: string,
  mimeType: string,
  buf: Buffer,
  allowOcr: boolean
): Promise<PreparedDocument> {
  const validated = validateUploadedFile(fileName, mimeType, buf);
  if (!validated) {
    throw Object.assign(
      new Error(
        'Unsupported or corrupted file. Upload a valid PDF, DOCX, ODT, RTF, HTML, TXT, MD, PNG, JPG, or WEBP resume.'
      ),
      { statusCode: 400 }
    );
  }

  let extractedText = '';
  let layout: LayoutProbe = {
    tableCount: 0,
    textBoxCount: 0,
    imageOrDrawingCount: 0,
    hasSelectableText: true,
    requiresOcr: false,
  };

  if (validated.kind === 'docx') {
    const extracted = await mammoth.extractRawText({ buffer: buf });
    extractedText = cleanString(extracted.value, RESUME_LIMITS.maxPastedText);
    const docXml = readZipTextEntry(buf, 'word/document.xml') || '';
    layout = {
      tableCount: (docXml.match(/<w:tbl(?=[\s>/])/g) || []).length,
      textBoxCount: (docXml.match(/<w:txbxContent(?=[\s>/])/g) || []).length,
      imageOrDrawingCount: (docXml.match(/<w:drawing(?=[\s>/])|<v:shape(?=[\s>/])/g) || []).length,
      hasSelectableText: extractedText.length >= 20,
      requiresOcr: extractedText.length < 20,
    };
  } else if (validated.kind === 'odt') {
    const contentXml = readZipTextEntry(buf, 'content.xml');
    if (!contentXml) {
      throw Object.assign(new Error('Could not read content.xml inside this ODT archive.'), {
        statusCode: 400,
      });
    }
    const res = extractTextFromOdtXml(contentXml);
    extractedText = cleanString(res.text, RESUME_LIMITS.maxPastedText);
    layout = {
      tableCount: res.tableCount,
      textBoxCount: res.textBoxCount,
      imageOrDrawingCount: res.drawingCount,
      hasSelectableText: extractedText.length >= 20,
      requiresOcr: extractedText.length < 20,
    };
  } else if (validated.kind === 'rtf') {
    const res = extractTextFromRtf(buf.toString('latin1'));
    extractedText = cleanString(res.text, RESUME_LIMITS.maxPastedText);
    layout = {
      tableCount: res.tableCount,
      textBoxCount: 0,
      imageOrDrawingCount: res.imageCount,
      hasSelectableText: extractedText.length >= 20,
      requiresOcr: extractedText.length < 20,
    };
  } else if (validated.kind === 'html') {
    const res = extractTextFromHtml(buf.toString('utf8'));
    extractedText = cleanString(res.text, RESUME_LIMITS.maxPastedText);
    layout = {
      tableCount: res.tableCount,
      textBoxCount: 0,
      imageOrDrawingCount: res.imageCount,
      hasSelectableText: extractedText.length >= 20,
      requiresOcr: extractedText.length < 20,
    };
  } else if (validated.kind === 'text') {
    extractedText = cleanString(buf.toString('utf8'), RESUME_LIMITS.maxPastedText);
    layout = {
      tableCount: 0,
      textBoxCount: 0,
      imageOrDrawingCount: 0,
      hasSelectableText: extractedText.length >= 20,
      requiresOcr: false,
    };
  } else if (validated.kind === 'pdf') {
    const probe = probePdfStructure(buf);
    layout = {
      tableCount: 0,
      textBoxCount: 0,
      imageOrDrawingCount: probe.imageCount,
      hasSelectableText: probe.hasSelectableText,
      requiresOcr: !probe.hasSelectableText,
    };
  } else {
    layout = {
      tableCount: 0,
      textBoxCount: 0,
      imageOrDrawingCount: 1,
      hasSelectableText: false,
      requiresOcr: true,
    };
  }

  const safeName = cleanString(path.basename(fileName || 'resume'), RESUME_LIMITS.maxFileName) || 'resume';
  const readiness = buildReadinessReport(safeName, buf.length, validated, extractedText, layout, allowOcr);
  return { validated, extractedText, layout, readiness };
}

// --- Deterministic Normalization ---

const SKILL_ALIASES: Record<string, string> = {
  'js': 'JavaScript',
  'javascript': 'JavaScript',
  'ts': 'TypeScript',
  'typescript': 'TypeScript',
  'react.js': 'React',
  'reactjs': 'React',
  'react': 'React',
  'next.js': 'Next.js',
  'nextjs': 'Next.js',
  'vue.js': 'Vue.js',
  'vuejs': 'Vue.js',
  'node.js': 'Node.js',
  'nodejs': 'Node.js',
  'node': 'Node.js',
  'express.js': 'Express',
  'expressjs': 'Express',
  'postgres': 'PostgreSQL',
  'postgresql': 'PostgreSQL',
  'mysql': 'MySQL',
  'mongo': 'MongoDB',
  'mongodb': 'MongoDB',
  'k8s': 'Kubernetes',
  'kubernetes': 'Kubernetes',
  'docker': 'Docker',
  'aws': 'AWS',
  'amazon web services': 'AWS',
  'gcp': 'Google Cloud',
  'google cloud platform': 'Google Cloud',
  'azure': 'Microsoft Azure',
  'ms azure': 'Microsoft Azure',
  'ms excel': 'Microsoft Excel',
  'excel': 'Microsoft Excel',
  'powerbi': 'Power BI',
  'power bi': 'Power BI',
  'ml': 'Machine Learning',
  'machine learning': 'Machine Learning',
  'dl': 'Deep Learning',
  'nlp': 'NLP',
  'ai': 'Artificial Intelligence',
  'pytorch': 'PyTorch',
  'tensorflow': 'TensorFlow',
  'scikit-learn': 'scikit-learn',
  'sklearn': 'scikit-learn',
  'ci/cd': 'CI/CD',
  'cicd': 'CI/CD',
  'rest': 'REST API',
  'restful': 'REST API',
  'rest api': 'REST API',
  'graphql': 'GraphQL',
  'sql': 'SQL',
  'python': 'Python',
  'java': 'Java',
  'c#': 'C#',
  'c++': 'C++',
  'golang': 'Go',
  'html5': 'HTML',
  'css3': 'CSS',
  'tailwindcss': 'Tailwind CSS',
  'tailwind': 'Tailwind CSS',
  'git': 'Git',
  'github': 'GitHub',
  'jira': 'Jira',
  'figma': 'Figma',
  'sap': 'SAP',
  'quickbooks': 'QuickBooks',
  'salesforce': 'Salesforce',
  'gaap': 'GAAP',
  'cpa': 'CPA',
  'hipaa': 'HIPAA',
  'hris': 'HRIS',
};

const DEGREE_ALIASES: [RegExp, string][] = [
  [/^b\.?\s?sc\.?$/i, 'B.S.'],
  [/^b\.?\s?s\.?$/i, 'B.S.'],
  [/^bachelor of science$/i, 'B.S.'],
  [/^b\.?\s?a\.?$/i, 'B.A.'],
  [/^bachelor of arts$/i, 'B.A.'],
  [/^m\.?\s?sc\.?$/i, 'M.S.'],
  [/^m\.?\s?s\.?$/i, 'M.S.'],
  [/^master of science$/i, 'M.S.'],
  [/^m\.?\s?a\.?$/i, 'M.A.'],
  [/^m\.?\s?b\.?\s?a\.?$/i, 'MBA'],
  [/^ph\.?\s?d\.?$/i, 'Ph.D.'],
];

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LOOKUP: Record<string, number> = {
  jan: 0, january: 0, ene: 0, enero: 0, janv: 0, janvier: 0,
  feb: 1, february: 1, febrero: 1, fev: 1, 'fév': 1, 'févr': 1, fevrier: 1, 'février': 1,
  mar: 2, march: 2, marzo: 2, mars: 2,
  apr: 3, april: 3, abr: 3, abril: 3, avr: 3, avril: 3,
  may: 4, mayo: 4, mai: 4,
  jun: 5, june: 5, junio: 5, juin: 5,
  jul: 6, july: 6, julio: 6, juil: 6, juillet: 6,
  aug: 7, august: 7, ago: 7, agosto: 7, aout: 7, 'août': 7,
  sep: 8, sept: 8, september: 8, septiembre: 8, septembre: 8,
  oct: 9, october: 9, octubre: 9, octobre: 9,
  nov: 10, november: 10, noviembre: 10, novembre: 10,
  dec: 11, december: 11, dic: 11, diciembre: 11, 'déc': 11, decembre: 11, 'décembre': 11,
};

const PRESENT_WORDS = /^(?:present|current|now|ongoing|presente|actual|actualidad|pr[eé]sent|aujourd'hui|actuel)$/i;

function parseMonthYear(raw: string): { year: number; month: number; isPresent?: boolean } | null {
  const s = raw.trim();
  if (!s) return null;
  if (PRESENT_WORDS.test(s)) return { year: 2026, month: 11, isPresent: true };

  let m = s.match(/^([a-zA-Zéûà]+)\.?\s+((?:19|20)\d{2})$/);
  if (m) {
    const mo = MONTH_LOOKUP[m[1].toLowerCase()];
    if (mo !== undefined) return { year: Number(m[2]), month: mo };
  }
  m = s.match(/^(0?[1-9]|1[0-2])[/-]((?:19|20)\d{2})$/);
  if (m) return { year: Number(m[2]), month: Number(m[1]) - 1 };
  m = s.match(/^((?:19|20)\d{2})[/-](0?[1-9]|1[0-2])(?:[/-]\d{1,2})?$/);
  if (m) return { year: Number(m[1]), month: Number(m[2]) - 1 };
  m = s.match(/^((?:19|20)\d{2})$/);
  if (m) return { year: Number(m[1]), month: 0 };
  return null;
}

function normalizeDateString(raw: string, preserveNonEnglish: boolean): string {
  const s = raw.trim();
  if (!s) return '';
  if (PRESENT_WORDS.test(s)) return preserveNonEnglish ? s : 'Present';
  const parsed = parseMonthYear(s);
  if (!parsed) return s;
  if (/^(?:19|20)\d{2}$/.test(s)) return s;
  if (preserveNonEnglish) return s;
  return `${MONTHS_SHORT[parsed.month]} ${parsed.year}`;
}

function computeNonOverlappingYears(experience: ParsedExperience[]): number {
  const intervals: [number, number][] = [];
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
  return Math.round((totalMonths / 12) * 10) / 10;
}

export function normalizeParsedResume(
  data: ParsedResumeData,
  locationOverride?: string
): ParsedResumeData {
  const preserveNonEnglish = data.contentLanguage === 'es' || data.contentLanguage === 'fr';
  const skillMap = new Map<string, ParsedSkill>();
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
        yearsMentioned: s.yearsMentioned,
      });
    }
  }
  const skills = Array.from(skillMap.values()).slice(0, RESUME_LIMITS.maxSkills);

  const experience = data.experience.map((exp) => {
    const startDate = normalizeDateString(exp.startDate, preserveNonEnglish);
    const endDate = exp.isCurrent
      ? preserveNonEnglish && exp.endDate
        ? exp.endDate
        : 'Present'
      : normalizeDateString(exp.endDate, preserveNonEnglish);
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
      graduationDate: normalizeDateString(edu.graduationDate, preserveNonEnglish),
    };
  });

  let totalYearsExperience = data.totalYearsExperience;
  if (totalYearsExperience === 0 && experience.length > 0) {
    totalYearsExperience = computeNonOverlappingYears(experience);
  }

  const email = data.email.trim().toLowerCase();
  const cleanOverride = locationOverride ? cleanString(locationOverride, RESUME_LIMITS.maxLocation) : '';

  return sanitizeParsedResume({
    ...data,
    email,
    location: cleanOverride || data.location,
    totalYearsExperience,
    skills,
    experience,
    education,
  });
}

export function normalizeParseMode(value: unknown): ParseMode {
  if (value === 'ai' || value === 'hybrid' || value === 'rules') return value;
  return 'hybrid';
}

// --- Deterministic Offline Rule-Based Parser ---

const LEXICON: [string, SkillCategory][] = [
  ['Python', 'Technical'], ['JavaScript', 'Technical'], ['TypeScript', 'Technical'],
  ['Java', 'Technical'], ['C#', 'Technical'], ['C++', 'Technical'], ['Go', 'Technical'],
  ['Rust', 'Technical'], ['Ruby', 'Technical'], ['PHP', 'Technical'], ['Swift', 'Technical'],
  ['Kotlin', 'Technical'], ['SQL', 'Technical'], ['R', 'Technical'], ['Scala', 'Technical'],
  ['React', 'Technical'], ['Next.js', 'Technical'], ['Vue.js', 'Technical'], ['Angular', 'Technical'],
  ['Node.js', 'Technical'], ['Express', 'Technical'], ['Django', 'Technical'], ['Flask', 'Technical'],
  ['FastAPI', 'Technical'], ['Spring Boot', 'Technical'], ['HTML', 'Technical'], ['CSS', 'Technical'],
  ['Tailwind CSS', 'Technical'], ['GraphQL', 'Technical'], ['REST API', 'Technical'],
  ['PostgreSQL', 'Technical'], ['MySQL', 'Technical'], ['MongoDB', 'Technical'], ['Redis', 'Technical'],
  ['Snowflake', 'Technical'], ['BigQuery', 'Technical'], ['Spark', 'Technical'], ['Kafka', 'Technical'],
  ['Machine Learning', 'Technical'], ['Deep Learning', 'Technical'], ['NLP', 'Technical'],
  ['PyTorch', 'Technical'], ['TensorFlow', 'Technical'], ['scikit-learn', 'Technical'],
  ['Pandas', 'Technical'], ['NumPy', 'Technical'], ['Linux', 'Technical'], ['Networking', 'Technical'],
  ['AWS', 'Tools'], ['Google Cloud', 'Tools'], ['Microsoft Azure', 'Tools'], ['Docker', 'Tools'],
  ['Kubernetes', 'Tools'], ['Terraform', 'Tools'], ['Git', 'Tools'], ['GitHub', 'Tools'],
  ['CI/CD', 'Tools'], ['Jenkins', 'Tools'], ['Jira', 'Tools'], ['Confluence', 'Tools'],
  ['Figma', 'Tools'], ['Tableau', 'Tools'], ['Power BI', 'Tools'], ['Microsoft Excel', 'Tools'],
  ['SAP', 'Tools'], ['QuickBooks', 'Tools'], ['Salesforce', 'Tools'], ['HubSpot', 'Tools'],
  ['Workday', 'Tools'], ['ADP', 'Tools'], ['AutoCAD', 'Tools'], ['dbt', 'Tools'],
  ['VMware', 'Tools'], ['Active Directory', 'Tools'], ['Epic', 'Tools'], ['Photoshop', 'Tools'],
  ['Financial Reporting', 'Domain'], ['GAAP', 'Domain'], ['Accounting', 'Domain'], ['Auditing', 'Domain'],
  ['Tax Preparation', 'Domain'], ['Budgeting', 'Domain'], ['Forecasting', 'Domain'],
  ['Recruiting', 'Domain'], ['Onboarding', 'Domain'], ['Payroll', 'Domain'], ['Benefits Administration', 'Domain'],
  ['HRIS', 'Domain'], ['Compliance', 'Domain'], ['HIPAA', 'Domain'], ['Patient Care', 'Domain'],
  ['Project Management', 'Domain'], ['Agile', 'Domain'], ['Scrum', 'Domain'], ['Product Management', 'Domain'],
  ['UX Design', 'Domain'], ['UI Design', 'Domain'], ['SEO', 'Domain'], ['Digital Marketing', 'Domain'],
  ['Supply Chain', 'Domain'], ['Data Analysis', 'Domain'], ['Cybersecurity', 'Domain'],
  ['Cloud Architecture', 'Domain'], ['Microservices', 'Domain'], ['Sales', 'Domain'], ['CRM', 'Domain'],
  ['Leadership', 'Soft Skills'], ['Communication', 'Soft Skills'], ['Problem Solving', 'Soft Skills'],
  ['Teamwork', 'Soft Skills'], ['Collaboration', 'Soft Skills'], ['Mentoring', 'Soft Skills'],
  ['Negotiation', 'Soft Skills'], ['Public Speaking', 'Soft Skills'], ['Stakeholder Management', 'Soft Skills'],
];

const DATE_RANGE_REGEX =
  /((?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|ene|abr|ago|dic|f[eé]v|avr|mai|juin|juil|ao[uû]|d[eé]c)[a-z.]*\s+|\d{1,2}\/)?(?:19|20)\d{2})\s*(?:[-–—]|to|a|à)\s*((?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|ene|abr|ago|dic|f[eé]v|avr|mai|juin|juil|ao[uû]|d[eé]c)[a-z.]*\s+|\d{1,2}\/)?(?:19|20)\d{2}|present|current|now|presente|actualidad|pr[eé]sent)/i;

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function stripReferencesForPrompt(text: string): string {
  return stripReferencesSection(text).mainText;
}

export function parseResumeRuleBased(rawText: string, locationOverride?: string): ParsedResumeData {
  const { mainText } = stripReferencesSection(rawText);
  const lines = mainText.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);

  // Split into sections
  const sections: Record<string, string[]> = { header: [] };
  let current = 'header';
  for (const line of lines) {
    const candidate = line.replace(/^[#*_:\-\s]+|[#*_:\-\s]+$/g, '').trim();
    let matched: string | null = null;
    if (candidate.length > 0 && candidate.length <= 48) {
      for (const spec of SECTION_PATTERNS) {
        if (spec.regex.test(candidate)) {
          matched = spec.key;
          break;
        }
      }
      if (!matched && /^(?:certifications?|licenses?|certificaciones?)/i.test(candidate)) {
        matched = 'certifications';
      } else if (!matched && /^(?:languages?|idiomas?|langues?)/i.test(candidate)) {
        matched = 'languages';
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

  const headerText = [...(sections.header || []), ...(sections.contact || [])].join('\n');
  const emailMatch = headerText.match(EMAIL_REGEX) || mainText.match(EMAIL_REGEX);
  const email = emailMatch ? emailMatch[0].toLowerCase() : '';

  const phoneCandidates = (headerText.match(PHONE_REGEX) || []).filter(
    (p) => p.replace(/\D/g, '').length >= 8 && p.replace(/\D/g, '').length <= 15
  );
  const phone = phoneCandidates[0] || '';

  const links = Array.from(
    new Set(
      (headerText.match(/https?:\/\/[^\s,|)]+|(?:linkedin\.com|github\.com)\/[^\s,|)]+/gi) || [])
    )
  ).slice(0, 5);

  const headerLines = (sections.header || []).filter(
    (l) => !/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/.test(l) && !/^https?:\/\//i.test(l)
  );
  const fullName = (headerLines[0] || 'Unnamed Candidate').replace(/^[#*\s]+|[#*\s]+$/g, '').slice(0, 80);
  const headline = (headerLines[1] || '').split('|')[0].trim().slice(0, 140);

  const summary = (sections.summary || []).join(' ').slice(0, 1200);

  // Skills from lexicon + explicit skills section
  const foundSkills = new Map<string, ParsedSkill>();
  const lowerMain = mainText.toLowerCase();
  for (const [term, category] of LEXICON) {
    const rx = new RegExp(`(?<![a-z0-9])${escapeRegex(term.toLowerCase())}(?![a-z0-9])`, 'i');
    if (rx.test(lowerMain)) {
      foundSkills.set(term.toLowerCase(), { name: term, category, yearsMentioned: 0 });
    }
  }
  for (const [alias, canonical] of Object.entries(SKILL_ALIASES)) {
    if (alias.length < 2) continue;
    const rx = new RegExp(`(?<![a-z0-9])${escapeRegex(alias)}(?![a-z0-9])`, 'i');
    if (rx.test(lowerMain) && !foundSkills.has(canonical.toLowerCase())) {
      foundSkills.set(canonical.toLowerCase(), { name: canonical, category: 'Technical', yearsMentioned: 0 });
    }
  }

  // Experience entries keyed by lines containing a date range (supporting header on preceding line)
  const experience: ParsedExperience[] = [];
  const expLines = sections.experience || [];
  let activeExp: ParsedExperience | null = null;
  let pendingHeader = '';
  for (const line of expLines) {
    const isBullet = /^(?:[-*•▪◦‣–—]|\d+[.)])\s+/.test(line);
    const rangeMatch = !isBullet ? line.match(DATE_RANGE_REGEX) : null;
    if (rangeMatch) {
      const startDate = rangeMatch[1].trim();
      const endDate = rangeMatch[2].trim();
      const isCurrent = PRESENT_WORDS.test(endDate);
      const rest = line
        .replace(rangeMatch[0], '')
        .replace(/[()[\]]/g, '')
        .replace(/^\s*[-|·,]+\s*|\s*[-|·,]+\s*$/g, '')
        .trim();
      const headerSource = rest || pendingHeader;
      pendingHeader = '';
      const parts = headerSource
        .split(/\s*(?:\||—|–|\bat\b|\ben\b|\bchez\b|,\s+)\s*/i)
        .filter(Boolean);
      const role = parts[0] || '';
      const company = parts[1] || '';
      const location = parts[2] || '';
      activeExp = {
        company,
        role,
        location,
        startDate,
        endDate,
        isCurrent,
        durationMonths: 0,
        highlights: [],
      };
      experience.push(activeExp);
    } else if (activeExp && isBullet && activeExp.highlights.length < 8) {
      pendingHeader = '';
      activeExp.highlights.push(line.replace(/^(?:[-*•▪◦‣–—]|\d+[.)])\s+/, '').trim());
    } else if (activeExp && !activeExp.company && line.length < 100 && !isBullet) {
      const parts = line.split(/\s*(?:\||—|–|,)\s*/).filter(Boolean);
      activeExp.company = parts[0] || '';
      if (parts[1] && !activeExp.location) activeExp.location = parts[1];
      pendingHeader = '';
    } else if (!isBullet && line.length >= 3 && line.length <= 140) {
      pendingHeader = line;
    }
  }

  // Education entries (supports single-line or school-above-degree two-line layout)
  const education: ParsedEducation[] = [];
  let pendingSchool = '';
  for (const line of (sections.education || []).slice(0, 14)) {
    if (line.length < 4) continue;
    const cleanLine = line.replace(/^(?:[-*•])\s+/, '').trim();
    const yearMatch = cleanLine.match(/\b((?:19|20)\d{2})\b/);
    const withoutYear = cleanLine
      .replace(/[,|—–\-()]+\s*(?:19|20)\d{2}\s*\)?$/, '')
      .trim();
    const parts = withoutYear.split(/\s*(?:\||—|–|,)\s*/).filter(Boolean);
    const looksLikeDegree =
      /^(?:b\.?\s?(?:s|sc|a|eng|tech)\.?|m\.?\s?(?:s|sc|a|ba|eng)\.?|ph\.?\s?d\.?|bachelor|master|doctor|associate|diploma|licenciatura|licence)\b/i.test(
        withoutYear
      );
    if (parts.length >= 2) {
      education.push({
        degree: parts[0],
        institution: parts[1],
        field: parts[2] || '',
        graduationDate: yearMatch ? yearMatch[1] : '',
      });
      pendingSchool = '';
    } else if (looksLikeDegree) {
      education.push({
        degree: withoutYear,
        institution: pendingSchool,
        field: '',
        graduationDate: yearMatch ? yearMatch[1] : '',
      });
      pendingSchool = '';
    } else if (pendingSchool && yearMatch) {
      education.push({
        degree: withoutYear,
        institution: pendingSchool,
        field: '',
        graduationDate: yearMatch[1],
      });
      pendingSchool = '';
    } else {
      pendingSchool = withoutYear;
    }
  }

  const certifications = (sections.certifications || [])
    .map((l) => l.replace(/^(?:[-*•])\s+/, '').trim())
    .filter((l) => l.length > 2)
    .slice(0, 15);

  const spokenLanguages = (sections.languages || [])
    .join(',')
    .split(/[,|·;]+/)
    .map((l) => l.replace(/^(?:[-*•])\s+/, '').trim())
    .filter((l) => l.length > 1)
    .slice(0, 10);

  const lang = detectSimpleLanguage(mainText);
  const totalYears = computeNonOverlappingYears(experience);
  let seniorityLevel: SeniorityLevel = 'Unspecified';
  const titleCheck = `${headline} ${experience[0]?.role || ''}`.toLowerCase();
  if (/\b(?:intern|internship|stagiaire)\b/.test(titleCheck)) seniorityLevel = 'Intern';
  else if (/\b(?:chief|ceo|cfo|cto|vp|vice president|director|head of)\b/.test(titleCheck)) seniorityLevel = 'Executive';
  else if (/\b(?:lead|principal|staff|manager|architect)\b/.test(titleCheck)) seniorityLevel = 'Lead';
  else if (/\b(?:senior|sr\.?)\b/.test(titleCheck) || totalYears >= 5) seniorityLevel = 'Senior';
  else if (totalYears >= 2) seniorityLevel = 'Mid-Level';
  else if (/\b(?:junior|jr\.?|associate|entry)\b/.test(titleCheck) || totalYears > 0) seniorityLevel = 'Junior';

  return normalizeParsedResume(
    sanitizeParsedResume({
      fullName,
      headline,
      email,
      phone,
      location: '',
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
      contentLanguage: lang,
    }),
    locationOverride
  );
}
