import test from 'node:test';
import assert from 'node:assert/strict';
import {nextCommitVersion, ukDay, validateCommitNotes} from '../../scripts/commit-version.mjs';
test('commit numbering follows UK dates, existing tags and gaps', () => {
  assert.equal(ukDay(new Date('2026-07-01T23:30:00Z')), '2026.07.02');
  assert.equal(ukDay(new Date('2026-11-19T23:30:00Z')), '2026.11.19');
  assert.equal(nextCommitVersion(['2026.11.19v0.1', '2026.11.19v0.7', 'unrelated'], new Date('2026-11-19T12:00:00Z')), '2026.11.19v0.8');
  assert.equal(nextCommitVersion(['2026.11.19v0.7'], new Date('2026-11-20T12:00:00Z')), '2026.11.20v0.1');
});
test('commit notes require specific summary, changes and validation', () => {
  const version = '2026.11.19v0.8';
  assert.throws(() => validateCommitNotes(`${version} Update\n\nSummary:\nSmall change`, version), /detailed/);
  assert.doesNotThrow(() => validateCommitNotes(`${version} Preserve commit versions\n\nSummary:\nMake installed versions match immutable commit labels.\n\nChanges:\nCarry canonical labels into static deployment metadata.\n\nValidation:\nTested UK date boundaries and publication stability.`, version));
});
