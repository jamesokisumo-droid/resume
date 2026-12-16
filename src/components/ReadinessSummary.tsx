import { AlertCircle, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { formatFileSize } from '../lib/format';
import type { DocumentReadinessReport, ReadinessStatus } from '../types/pipeline';
import { LANGUAGE_LABELS } from '../types/resume';

interface ReadinessSummaryProps {
  report: DocumentReadinessReport;
  detailed?: boolean;
}

const STATUS_META: Record<
  ReadinessStatus,
  { label: string; textClass: string; Icon: typeof CheckCircle2 }
> = {
  pass: { label: 'Pass', textClass: 'text-green-700', Icon: CheckCircle2 },
  warn: { label: 'Warning', textClass: 'text-amber-700', Icon: AlertTriangle },
  fail: { label: 'Fail', textClass: 'text-red-700', Icon: AlertCircle },
};

export function ReadinessSummary({ report, detailed = false }: ReadinessSummaryProps) {
  const overallMeta = STATUS_META[report.overall];
  const OverallIcon = overallMeta.Icon;
  const { stats } = report;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <OverallIcon className={`w-4 h-4 shrink-0 ${overallMeta.textClass}`} aria-hidden="true" />
          <span className={`font-semibold ${overallMeta.textClass}`}>
            {report.canParse ? 'Ready to parse' : 'Blocked before parsing'}
          </span>
          <span className="text-stone-400" aria-hidden="true">
            ·
          </span>
          <span className="text-slate-700 tabular-nums">
            {report.passCount}/{report.checks.length} passed
            {report.warnCount > 0
              ? ` · ${report.warnCount} ${report.warnCount === 1 ? 'warning' : 'warnings'}`
              : ''}
            {report.failCount > 0 ? ` · ${report.failCount} failed` : ''}
          </span>
        </div>
        <div className="font-mono text-slate-500 tabular-nums">
          {stats.format.toUpperCase()}
          {report.fileSize > 0 ? ` · ${formatFileSize(report.fileSize)}` : ''}
          {stats.wordCount > 0 ? ` · ${stats.wordCount.toLocaleString()} words` : ''}
        </div>
      </div>

      {!report.canParse && report.blockingReason && (
        <div
          role="alert"
          className="px-3 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md"
        >
          {report.blockingReason}
        </div>
      )}

      <ul className="border-t border-b border-stone-200 divide-y divide-stone-200/80 text-xs">
        {report.checks.map((check) => {
          const meta = STATUS_META[check.status];
          const Icon = meta.Icon;
          return (
            <li
              key={check.id}
              className="py-2.5 flex flex-col sm:flex-row sm:items-start justify-between gap-1.5 sm:gap-6"
            >
              <div className="min-w-0">
                <span className="font-semibold text-slate-900">{check.label}</span>
                <p className="mt-0.5 text-slate-600 leading-relaxed">{check.detail}</p>
              </div>
              <span
                className={`inline-flex items-center gap-1 font-semibold whitespace-nowrap shrink-0 ${meta.textClass}`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                {meta.label}
              </span>
            </li>
          );
        })}
      </ul>

      {detailed && (
        <div className="space-y-5 pt-1">
          <div>
            <h3 className="text-xs font-bold text-slate-900">Document &amp; layout metrics</h3>
            <dl className="mt-2 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-3 border-t border-b border-stone-200 py-3 text-xs">
              <div>
                <dt className="text-slate-500">Selectable text</dt>
                <dd className="mt-0.5 font-medium text-slate-900">
                  {stats.hasSelectableText ? 'Yes' : 'No'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">OCR required</dt>
                <dd className="mt-0.5 font-medium text-slate-900">
                  {stats.requiresOcr ? 'Yes' : 'No'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Words / lines</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                  {stats.wordCount.toLocaleString()} / {stats.lineCount.toLocaleString()}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Bullet lines</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                  {stats.bulletCount}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Dense paragraphs</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                  {stats.longParagraphCount}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Tables / text boxes</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                  {stats.tableCount} / {stats.textBoxCount}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Images / drawings</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                  {stats.imageOrDrawingCount}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Emails / phones</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                  {stats.emailCount} / {stats.phoneCount}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">References section</dt>
                <dd className="mt-0.5 font-medium text-slate-900">
                  {stats.hasReferencesSection ? 'Detected (isolated)' : 'None detected'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Date styles</dt>
                <dd className="mt-0.5 text-slate-900">
                  {stats.dateFormatsFound.length > 0 ? stats.dateFormatsFound.join(', ') : 'None found'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Language hint</dt>
                <dd className="mt-0.5 text-slate-900">
                  {LANGUAGE_LABELS[stats.detectedLanguageHint]}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Characters</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                  {stats.charCount.toLocaleString()}
                </dd>
              </div>
            </dl>
            {(stats.sectionsFound.length > 0 || stats.sectionsMissing.length > 0) && (
              <p className="mt-2.5 text-xs text-slate-600 space-x-3">
                {stats.sectionsFound.length > 0 && (
                  <span>
                    <span className="font-medium text-slate-800">Sections found:</span>{' '}
                    {stats.sectionsFound.join(', ')}
                  </span>
                )}
                {stats.sectionsMissing.length > 0 && (
                  <span>
                    <span className="font-medium text-slate-800">Not detected:</span>{' '}
                    {stats.sectionsMissing.join(', ')}
                  </span>
                )}
              </p>
            )}
          </div>

          {report.textPreview && (
            <div>
              <h3 className="text-xs font-bold text-slate-900">
                Extracted plain-text preview
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Reading order seen by the parser after stripping markup and formatting.
              </p>
              <pre className="mt-2 p-3 text-xs font-mono text-slate-800 bg-[#F6F3ED] border border-stone-200 rounded-md max-h-60 overflow-auto whitespace-pre-wrap break-words leading-relaxed">
                {report.textPreview}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
