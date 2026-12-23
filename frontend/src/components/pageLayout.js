// Pure keyboard navigation for both section switchers and WAI-ARIA tablists.
// The list only contains visible/authorized sections.
export function nextSectionValue(values, current, key) {
  if (!values.length || !['ArrowLeft','ArrowRight','Home','End'].includes(key)) return null;
  if (key === 'Home') return values[0];
  if (key === 'End') return values.at(-1);
  const index = values.indexOf(current);
  if (index < 0) return values[0];
  return values[(index + (key === 'ArrowRight' ? 1 : -1) + values.length) % values.length];
}
