// Software version reported in every heartbeat, in logs and on the
// diagnostics page. The single source is package.json.
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export const SOFTWARE_NAME = pkg.name;
export const SOFTWARE_VERSION = pkg.version;
/** Wire protocol implemented by this hub (api/print-hub PROTOCOL.md). */
export const PROTOCOL_VERSION = 1;
