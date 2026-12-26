import { expect, it } from 'vitest';
import { nextVersion } from '../scripts/release-version.mjs';

it('increments the project version for the first release', () => {
  expect(nextVersion('3.0.0', [])).toBe('3.0.1');
});

it('uses the highest stable version across tags and drafts', () => {
  expect(nextVersion('3.0.0', ['v3.0.9', '3.0.10', 'v4.0.0-beta', 'demo'])).toBe('3.0.11');
});
