import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { ISSUE_PANEL_KEY, RECORD_PROPERTY_KEY, SITE_PAGE_KEY, STATUS_MACRO_KEY } from '../../src/domain/forge-keys';

test('Jira lookups, UI routing and report macros match the installed Forge modules', () => {
  const { modules } = parse(readFileSync('manifest.yml', 'utf8'));
  const panel = modules['jira:issueContext'][0];
  assert.equal(modules['jira:globalPage'][0].key, SITE_PAGE_KEY);
  assert.equal(panel.key, ISSUE_PANEL_KEY);
  assert.equal(panel.displayConditions.entityPropertyExists.propertyKey, RECORD_PROPERTY_KEY);
  assert.equal(modules['jira:entityProperty'][0].propertyKey, RECORD_PROPERTY_KEY);
  assert.equal(modules.macro[0].key, STATUS_MACRO_KEY);
});
