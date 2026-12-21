// Page maths for list screens. Matches the list contract planned for task 1.15:
// the API returns { items, page, pageSize, total } and the UI shows "from-to of total".
export function pageInfo({ page = 1, pageSize = 20, total = 0 } = {}) {
  const size = Math.max(1, Math.floor(pageSize) || 20);
  const count = Math.max(0, Math.floor(total) || 0);
  const pages = Math.max(1, Math.ceil(count / size));
  const p = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  return {
    page: p, pages,
    from: count === 0 ? 0 : (p - 1) * size + 1,
    to: Math.min(count, p * size),
    total: count,
    hasPrev: p > 1,
    hasNext: p < pages,
  };
}

// Compact page-number window. Null marks an omitted range, not a navigable page.
export function pageNumbers({page,pages}) {
  if(pages<=7)return Array.from({length:pages},(_,i)=>i+1);
  const visible=page<=2?[1,2,3,pages]:page>=pages-1?[1,pages-2,pages-1,pages]:[1,page-1,page,page+1,pages];
  const ordered=[...new Set(visible)].sort((a,b)=>a-b);
  return ordered.flatMap((n,i)=>i&&n-ordered[i-1]>1?[n-ordered[i-1]===2?n-1:null,n]:[n]);
}
