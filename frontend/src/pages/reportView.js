const normalize = value => String(value ?? '').trim().toLowerCase();

// Build selectors from the permission-filtered catalog. Searching is global;
// an already selected report stays open until the user chooses another one.
export function reportCatalog(reports, category, search, selected) {
  const categories = [...new Set(reports.map(report => report.group))];
  const selectedCategory = categories.includes(category) ? category : '';
  const term = normalize(search);
  const matches = reports.filter(report => (!selectedCategory || report.group === selectedCategory) &&
    (!term || normalize(report.title + ' ' + report.group + ' ' + (report.description ?? '')).includes(term)));
  const report = reports.find(item => item.id === selected && (!selectedCategory || item.group === selectedCategory));
  const choices = report && !matches.some(item => item.id === report.id) ? [report, ...matches] : matches;
  return { categories, matches, choices, report };
}
export function reportFiltersChanged(definitions, filters, submitted) {
  return Boolean(submitted && definitions.some(({ key }) => String(filters[key] ?? '') !== String(submitted[key] ?? '')));
}
export const formatReportMoney = value => typeof value === 'number' && Number.isFinite(value)
  ? value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
export const formatReportCount = value => Number(value ?? 0).toLocaleString('en-US');
