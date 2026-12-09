// Existing items get the same deadline regardless of when they were earned.
export const STORAGE_EXPIRATION_ROLLOUT = '2026-12-10T00:00:00.000Z';
export const EXISTING_STORAGE_EXPIRES_AT = '2027-06-10T00:00:00.000Z';

export function endOfStorageDate(date: string) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString();
}

/** Exclusive expiration instant. Day-based deadlines run through the selected UTC date. */
export function storageExpiresAt(createdAt: string, punishmentDate?: string) {
  if (punishmentDate) return endOfStorageDate(punishmentDate);
  const created = new Date(createdAt);
  if (created.getTime() < Date.parse(STORAGE_EXPIRATION_ROLLOUT)) return EXISTING_STORAGE_EXPIRES_AT;

  const day = created.getUTCDate();
  const month = created.getUTCMonth() + 6;
  const year = created.getUTCFullYear();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, lastDay) + 1)).toISOString();
}

export function storageExpirationLabel(expiresAt: string, lang: string) {
  return new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en', {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
  }).format(new Date(Date.parse(expiresAt) - 1));
}
