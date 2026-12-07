import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVersions } from '../server/services/updateCheck.ts';

test('compareVersions orders release numbers numerically', () => {
  assert.equal(compareVersions('0.8.10', '0.8.9'), 1);
  assert.equal(compareVersions('v0.8.4', '0.8.4'), 0);
  assert.equal(compareVersions('0.8.3', '0.8.4'), -1);
  assert.equal(compareVersions('0.9', '0.8.12'), 1);
  assert.equal(compareVersions('1.0.0', '0.99.99'), 1);
});
