import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Browser processes cannot run inside run-isolated-tests.mjs, so isolation here
// is by withholding the environment: only what Node and Chromium need is passed
// on, never database, provider or application credentials.
const inherited = [
  'PATH', 'HOME', 'USER', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', 'CI',
  'LD_LIBRARY_PATH', 'LOCALE_ARCHIVE', 'FONTCONFIG_FILE', 'FONTCONFIG_PATH',
  'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_DIRS',
  'PLAYWRIGHT_BROWSERS_PATH', 'PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH',
  'REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE',
];
const env = Object.fromEntries(inherited.filter(key => process.env[key]).map(key => [key, process.env[key]]));

const result = spawnSync(process.execPath, [
  'node_modules/@playwright/test/cli.js', 'test', '--config=playwright.event-editors.config.mjs',
  ...process.argv.slice(2),
], { cwd: fileURLToPath(new URL('..', import.meta.url)), env, stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
