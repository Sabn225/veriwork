// Small text helpers shared by pages (no React): accent-insensitive search text and date formatting.
import { localeOf } from './languages';

// Case- and accent-insensitive text for search ("Nguyễn" matches "nguyen", "đồ" matches "do").
export function fold(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

// Dates in the sample data are plain YYYY-MM-DD strings; they are formatted in the visitor's own time zone.
export function formatDate(iso, language = 'en') {
  if (!iso) return '';
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(language === 'en' ? 'en-US' : localeOf(language), { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}
