import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function nextVersion(base, tags) {
  const versions = [base, ...tags]
    .filter(tag => /^v?\d+\.\d+\.\d+$/.test(tag))
    .map(tag => tag.replace(/^v/, '').split('.').map(Number));
  const [major, minor, patch] = versions.sort((a, b) =>
    b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0];
  return [major, minor, patch + 1].join('.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const names = (endpoint, field) => execFileSync('gh', [
    'api', '--paginate', 'repos/{owner}/{repo}/' + endpoint + '?per_page=100',
    '--jq', '.[].' + field,
  ], { encoding: 'utf8' }).split(/\s+/);
  const base = JSON.parse(readFileSync('package.json', 'utf8')).version;
  console.log(nextVersion(base, [...names('tags', 'name'), ...names('releases', 'tag_name')]));
}
