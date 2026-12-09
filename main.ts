// main.ts: the token launch radar's entry point (Node 22, standard library
// only). Reads the snapshot, builds the board, writes board.json, the
// dashboard and its data, the screenshots, and dossier.json.
//
//   node main.ts [--input <snapshot.json>]   (default input: /input/snapshot.json)
//   output directory: $MAKEFUN_OUTPUT_DIR, else /output
//
// The run is a pure function of the input bytes: run it twice and every file
// it writes is identical, dossier included.

import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { boardIssue, boardRows, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const root = dirname(fileURLToPath(import.meta.url));

let input = '/input/snapshot.json';
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--input') input = argv[++i];
  else if (argv[i].startsWith('--input=')) input = argv[i].slice('--input='.length);
}
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const snap = parseSnapshot(readFileSync(input, 'utf8'));
const radar = buildRadar(snap);
const board = boardRows(radar);

const issue = boardIssue(board, snap);
if (issue !== null) throw new Error('the board fails its own check: ' + issue);

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), JSON.stringify(board, null, 2) + '\n');
writeFileSync(join(out, 'data.js'), dataScript(radar));
cpSync(join(root, 'dashboard'), join(out, 'dashboard'), { recursive: true });
cpSync(join(root, 'screenshots'), join(out, 'screenshots'), { recursive: true });

const dossier = buildDossier(out, { text_max_bytes: 65536 });
writeFileSync(join(out, 'dossier.json'), dossier);

console.log(
  `board: ${board.length} pre-token protocols ranked, ` +
    `${board.filter((r) => snap.protocols.some((p) => p.slug === r.slug)).length} rows written to ${out}`,
);
