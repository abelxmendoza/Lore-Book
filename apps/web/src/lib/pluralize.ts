/**
 * Count + noun label with correct singular/plural ("1 day", "3 days").
 * Fresh-user surfaces kept rendering "1 days" / "1 moments" because each
 * call site hardcoded the plural form.
 */
export function pluralize(count: number, singular: string, plural?: string): string {
  const noun = Math.abs(count) === 1 ? singular : (plural ?? `${singular}s`);
  return `${count} ${noun}`;
}

/** "1 day" / "0 days" / "5 days" — the most common count label. */
export function dayCountLabel(count: number): string {
  return pluralize(count, 'day');
}
