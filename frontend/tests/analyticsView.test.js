import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rangeForPeriod,validateAnalyticsRange,monthLabel,minorMoney,compactMoney,percentChange,sharePercent,trendBounds,chartPercent,selectDataset} from '../src/pages/analyticsView.js';
import {analyticsMonths,comparisonMonth} from '../../shared/analyticsPeriods.mjs';

test('analytics ranges use real calendar months and bound query size',()=>{
  assert.deepEqual(rangeForPeriod('6','2026-02'),{fromMonth:'2025-09',toMonth:'2026-02'});
  assert.deepEqual(analyticsMonths('2025-12','2026-02'),['2025-12','2026-01','2026-02']);
  assert.equal(comparisonMonth('2026-01','previous_month'),'2025-12');
  assert.equal(comparisonMonth('2026-01','previous_year'),'2025-01');
  assert.equal(comparisonMonth('2026-01','none'),null);
  assert.equal(validateAnalyticsRange({fromMonth:'2025-01',toMonth:'2026-12'}),'');
  assert.ok(validateAnalyticsRange({fromMonth:'2024-12',toMonth:'2026-12'}));
  assert.ok(validateAnalyticsRange({fromMonth:'2026-12',toMonth:'2026-01'}));
  assert.ok(validateAnalyticsRange({fromMonth:'2026-13',toMonth:'2026-12'}));
  assert.equal(monthLabel('2026-01'),'Jan 2026');
});
test('analytics monetary and comparison display preserves exact minor units and handles missing bases',()=>{
  assert.equal(minorMoney('9007199254740993'),'90,071,992,547,409.93');
  assert.equal(minorMoney('-125001'),'-1,250.01');
  assert.equal(compactMoney('1850000000'),'18.50M');
  assert.equal(percentChange('1850000000','1800000000'),'+2.8%');
  assert.equal(percentChange(984,1000),'−1.6%');
  assert.equal(percentChange(1000,0),null);
  assert.equal(percentChange(1000,null),null);
  assert.equal(sharePercent(630,1850),'34.1%');
  assert.equal(sharePercent(1,0),'—');
});
test('trend handles missing, zero and negative net values; currency selection never combines datasets',()=>{
  const trend=[{totals:null},{totals:{netMinor:'-50',deductionsMinor:'200'}},{totals:{netMinor:'100',deductionsMinor:'20'}}];
  assert.deepEqual(trendBounds(trend),{min:-50n,max:200n,span:250n});
  assert.equal(chartPercent(50n,250n),20);
  assert.deepEqual(trendBounds([{totals:{netMinor:'0',deductionsMinor:'0'}}]),{min:0n,max:0n,span:1n});
  assert.equal(selectDataset([{key:'USD'},{key:'ETB'}],'ETB').key,'ETB');
  assert.equal(selectDataset([],'ETB'),null);
});
