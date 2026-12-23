import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDialogStack, tabTarget } from '../src/components/dialogFocus.js';

test('nested dialogs retain the outer dialog as keyboard owner after closing the inner one', () => {
  const stack = createDialogStack(), outer = {}, inner = {};
  stack.open(outer);
  stack.open(inner);
  assert.equal(stack.top(), inner);
  assert.equal(stack.close(inner), true);
  assert.equal(stack.top(), outer);
  assert.equal(stack.close(outer), true);
  assert.equal(stack.top(), undefined);
});

test('closing a non-topmost dialog does not steal focus from the current dialog', () => {
  const stack = createDialogStack(), first = {}, second = {}, third = {};
  [first, second, third].forEach(dialog => stack.open(dialog));
  assert.equal(stack.close(second), false);
  assert.equal(stack.top(), third);
  assert.equal(stack.close(second), false);
  assert.equal(stack.close(third), true);
  assert.equal(stack.top(), first);
});

test('Tab wraps at both edges, recovers focus outside, and leaves interior navigation native', () => {
  const first = {}, middle = {}, last = {}, outside = {};
  const items = [first, middle, last];
  const dialog = { contains: item => items.includes(item) };
  assert.equal(tabTarget(items, first, dialog, true), last);
  assert.equal(tabTarget(items, last, dialog, false), first);
  assert.equal(tabTarget(items, first, dialog, false), null);
  assert.equal(tabTarget(items, middle, dialog, true), null);
  assert.equal(tabTarget(items, outside, dialog, false), first);
  assert.equal(tabTarget(items, outside, dialog, true), last);
  assert.equal(tabTarget(items, dialog, dialog, false), first);
  assert.equal(tabTarget([], dialog, dialog, false), dialog);
  assert.equal(tabTarget([first], first, dialog, false), first);
});

test('dialog screen layout keeps actions outside the scrolling body and supports short viewports', async () => {
  const { readFileSync } = await import('node:fs');
  const { default: postcss } = await import('postcss');
  const css = postcss.parse(readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8'));
  const rules = (selector, media) => {
    let result;
    css.walkRules(selector, rule => {
      if (rule.parent.type === 'atrule' && rule.parent.params === media)
        result = Object.fromEntries(rule.nodes.filter(node => node.type === 'decl').map(node => [node.prop, node.value]));
    });
    assert.ok(result, selector + ' in ' + media);
    return result;
  };
  assert.equal(rules('.modal', 'screen').display, 'flex');
  assert.equal(rules('.modal-body', 'screen').overflow, 'auto');
  assert.equal(rules('.modal-body', 'screen')['min-height'], '0');
  assert.equal(rules('.modal-head', 'screen').flex, 'none');
  assert.equal(rules('.modal-foot', 'screen').flex, 'none');
  assert.equal(rules('.modal', 'screen and (max-height: 480px)').overflow, 'auto');
  assert.equal(rules('.modal-body', 'screen and (max-height: 480px)').overflow, 'visible');
  assert.equal(rules('.field-required', 'print').display, 'none');
});
