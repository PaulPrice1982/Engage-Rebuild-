import {readFileSync} from 'node:fs';
export const HELP_ARTICLES=JSON.parse(readFileSync(new URL('./engage-help.json',import.meta.url),'utf8'));
