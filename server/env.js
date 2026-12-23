import fs from 'node:fs';

/** Reads a server setting from the environment, or from the ignored .env file during development. */
export function getServerEnv(key) {
  if (process.env[key]) return process.env[key];
  if (!fs.existsSync('.env')) return '';
  const line = fs.readFileSync('.env', 'utf8').split(/\r?\n/).find((entry) => entry.trim().startsWith(`${key}=`));
  return line ? line.trim().slice(key.length + 1).replace(/^"/, '').replace(/"$/, '') : '';
}
