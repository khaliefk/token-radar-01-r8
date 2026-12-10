// Token radar entry point (Node 22, standard library only).
//
// Reads the sealed snapshot, fits the value model on the protocols that
// already record a market cap, scores every rankable pre-token protocol, and
// writes the outputs the gate reads:
//
//   board.json    ranked rows with implied values and farm steps
//   data.js       the dashboard payload (window.RADAR)
//   dashboard/    this repository's dashboard, copied
//   screenshots/  this repository's screenshots, copied
//   dossier.json  buildDossier over the output directory, written last
//
// Outside the grader container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
//
// The run is deterministic: fixed seeds drive every shuffle and resample, so
// two runs on the same snapshot write byte-identical outputs.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSnapshot } from './lib/engine.ts';
import { boardProblem, buildRadar, dataScript } from './lib/radar.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Read a `--name value` or `--name=value` argument, else the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}; pass --input <snapshot.json|directory>\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const radar = buildRadar(snapshot);
const problem = boardProblem(radar.board, snapshot);
if (problem !== null) {
  process.stderr.write(`token radar: board refused by self-check: ${problem}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: radar.board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar.data));

/** Copy a directory's regular files, skipping dotfiles. Returns copied names. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dashFiles = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} images; hand in at least 3\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: name must be letters, digits and . _ -\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this output
// directory and compares bytes, so nothing may change after this point.
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

const validation = radar.data.validation as {
  keptCount: number;
  ablation: unknown[];
  verdictCounts: { farm: number; marginal: number; skip: number };
};
if (radar.summary.spearman < 0.5869) {
  process.stderr.write(
    `token radar: warning: LOO Spearman ${radar.summary.spearman.toFixed(4)} is below the 0.5869 floor this entry holds itself to\n`,
  );
}
process.stdout.write(
  `token radar: ${radar.summary.protocols} protocols, ${radar.summary.watchlist} on the watchlist, ` +
    `${radar.summary.rows} rows scored, LOO Spearman ${radar.summary.spearman.toFixed(4)}\n` +
    `token radar: verdicts ${validation.verdictCounts.farm} farm / ${validation.verdictCounts.marginal} marginal / ` +
    `${validation.verdictCounts.skip} skip; ablation keeps ${validation.keptCount}/${validation.ablation.length} term groups\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} ` +
    `(${dashFiles.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
