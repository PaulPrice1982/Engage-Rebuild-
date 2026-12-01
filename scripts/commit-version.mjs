import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

export const versionPattern = /^\d{4}\.\d{2}\.\d{2}v0\.[1-9]\d*$/;
export function ukDay(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}.${parts.month}.${parts.day}`;
}
export function nextCommitVersion(tags, date = new Date()) {
  const day = ukDay(date);
  const counters = tags.filter(tag => versionPattern.test(tag) && tag.startsWith(`${day}v0.`)).map(tag => Number(tag.split('v0.')[1]));
  const next = Math.max(0, ...counters) + 1;
  if (!Number.isSafeInteger(next)) throw Error('Commit version counter is invalid.');
  return `${day}v0.${next}`;
}
export function validateCommitNotes(message, version) {
  if (!message.startsWith(`${version} `)) throw Error('Commit subject must start with its version followed by a description.');
  for (const heading of ['Summary:', 'Changes:', 'Validation:']) {
    const section = message.split(heading)[1]?.split(/\n[A-Z][^\n]*:\n/)[0]?.trim();
    if (!section || section.length < 20) throw Error(`Commit needs detailed ${heading} notes.`);
  }
}
const git = (...args) => execFileSync('git', args, {encoding: 'utf8'}).trim();
export function commitVersion(commit = 'HEAD') {
  if (git('rev-parse', '--is-shallow-repository') !== 'false') throw Error('Version checks require full Git history and tags.');
  const sha = git('rev-parse', '--verify', `${commit}^{commit}`);
  const tags = git('tag', '--points-at', sha).split('\n').filter(tag => versionPattern.test(tag));
  if (tags.length !== 1) throw Error('Each commit requires exactly one canonical version tag.');
  const version = tags[0];
  const date = new Date(git('show', '-s', '--format=%cI', sha));
  if (!version.startsWith(`${ukDay(date)}v0.`)) throw Error('Version date must match the UK commit date.');
  validateCommitNotes(git('show', '-s', '--format=%B', sha), version);
  return version;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv[2] === '--next') console.log(nextCommitVersion(git('tag', '--list').split('\n')));
    else console.log(commitVersion(process.argv[2] || 'HEAD'));
  } catch (error) {console.error(error.message); process.exitCode = 1;}
}
