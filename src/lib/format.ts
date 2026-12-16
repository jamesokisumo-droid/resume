export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatYears(years: number): string {
  if (!Number.isFinite(years) || years <= 0) return '0 yrs';
  const rounded = Math.round(years * 10) / 10;
  const label = Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(1);
  return `${label} ${rounded === 1 ? 'yr' : 'yrs'}`;
}

export function formatDurationMonths(months: number): string {
  if (!Number.isFinite(months) || months <= 0) return '';
  const total = Math.round(months);
  const yrs = Math.floor(total / 12);
  const rem = total % 12;
  if (yrs === 0) return `${rem} ${rem === 1 ? 'mo' : 'mos'}`;
  if (rem === 0) return `${yrs} ${yrs === 1 ? 'yr' : 'yrs'}`;
  return `${yrs} ${yrs === 1 ? 'yr' : 'yrs'} ${rem} ${rem === 1 ? 'mo' : 'mos'}`;
}

export function formatShortDate(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(ms));
}

export function formatDateRange(startDate: string, endDate: string, isCurrent: boolean): string {
  const start = startDate.trim();
  const end = isCurrent ? 'Present' : endDate.trim();
  if (start && end) return `${start} – ${end}`;
  if (start) return start;
  if (end) return end;
  return 'Dates not listed';
}

export function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
