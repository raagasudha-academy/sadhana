import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const BASELINE = 85;

export function istanbulLines(files) {
  let covered = 0;
  let total = 0;
  for (const file of Object.values(files)) {
    const lines = new Map();
    for (const [id, count] of Object.entries(file.s)) {
      const line = file.statementMap[id].start.line;
      lines.set(line, Math.max(lines.get(line) || 0, count));
    }
    total += lines.size;
    covered += [...lines.values()].filter((count) => count > 0).length;
  }
  return { covered, total };
}

const reports = {
  frontend: ['coverage/coverage-final.json', istanbulLines],
  backend: ['backend/coverage/coverage-final.json', istanbulLines],
  python: [
    'coverage/python-coverage.json',
    (report) => ({ covered: report.totals.covered_lines, total: report.totals.num_statements }),
  ],
};

export function checkCoverage(names, root = process.cwd()) {
  return names.map((name) => {
    if (!reports[name]) throw Error(`Unknown coverage area: ${name}`);
    const [path, summarize] = reports[name];
    const { covered, total } = summarize(JSON.parse(readFileSync(resolve(root, path), 'utf8')));
    if (!total) throw Error(`Empty coverage report: ${path}`);
    return { name, covered, total, percent: (covered / total) * 100 };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const names = process.argv.slice(2);
    const results = checkCoverage(names.length ? names : Object.keys(reports));
    for (const r of results) {
      console.log(
        `${r.name}: ${r.covered}/${r.total} lines (${r.percent.toFixed(2)}%), target ${BASELINE}%`,
      );
    }
    if (results.some((r) => r.percent < BASELINE)) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
