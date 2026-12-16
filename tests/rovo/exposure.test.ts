import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

test('external MCP exposes only the three read-only Lab desk actions', () => {
  const { modules } = parse(readFileSync('manifest.yml', 'utf8'));
  const external = modules['rovo:mcp'].flatMap((m: { tools: string[] }) => m.tools);
  assert.deepEqual(external.sort(), ['instrument-status', 'show-impact', 'whats-due']);
  const agent = modules['rovo:agent'].find((a: { key: string }) => a.key === 'lab-desk');
  assert.equal(agent.actions.length, 7);
  for (const key of external) {
    assert.ok(agent.actions.includes(key));
    assert.equal(modules.action.find((a: { key: string }) => a.key === key)?.actionVerb, 'GET');
  }
});
