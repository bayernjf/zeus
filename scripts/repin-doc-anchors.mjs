#!/usr/bin/env node
// @ts-check
/**
 * Repin code anchors whose cited lines drifted.
 *
 * A code anchor is `path:from[-to] #word`. tests/doc-consistency.test.ts holds
 * that the cited range contains the word, so inserting or removing lines above
 * the cited code moves the word out of the range and the gate goes red. Until
 * now the only remedy was finding the new line by hand — a dozen at a time for
 * an edit near the top of server.ts.
 *
 * This reads the documents the gate reads, finds every tokened anchor whose
 * range no longer contains its word, locates the word again and rewrites the
 * range in place. The default is a report (exit 1 when something drifted or
 * needs a person); --write applies the repins.
 *
 * The new range keeps the original length and starts on the word's line. For a
 * single-line anchor, and for a multi-line one that already started on the
 * word, that is the same block at its new position. If the word sat deeper
 * inside the old range, the new range is shifted up by that many lines; the
 * gate is satisfied and the sentence still points at the word, but the exact
 * block boundary is a judgement the diff leaves to the reader.
 *
 * An anchor is reported and left alone when it needs a person: the word is gone
 * from the file, it only survives farther away than --max-shift lines (default
 * 400, a guard against pinning an unrelated namesake), or the short path does
 * not resolve to exactly one source file.
 *
 * usage: node scripts/repin-doc-anchors.mjs [--write] [--max-shift N]
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The documents tests/doc-consistency.test.ts reads; keep in step with its DOC_FILES. */
export function documentSet() {
  return [
    'handoff.md',
    'README.md',
    'docs/README.md',
    ...readdirSync('docs')
      .filter(name => name.endsWith('.md'))
      .map(name => `docs/${name}`),
  ];
}

/**
 * Same roots and file filter as SOURCE_ROOTS / sourcePaths in the gate.
 * @returns {string[]}
 */
export function sourceSet() {
  /**
   * @param {string} dir
   * @returns {string[]}
   */
  const walk = dir =>
    readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      const full = `${dir}/${entry.name}`;
      return entry.isDirectory()
        ? walk(full)
        : /\.[mc]?[jt]sx?$|\.json$|\.html$/.test(entry.name)
          ? [full]
          : [];
    });
  return ['src', 'tests', 'scripts', 'web'].flatMap(walk);
}

/** Same shape as CODE_CITATION in tests/doc-consistency.test.ts, with the word required. */
const TOKENED_CITATION =
  /`((?:[\w\-/.]+\/)?[\w\-/.]+\.(?:ts|tsx|js|mjs|cjs|json|html)):(\d+)(?:-(\d+))? #([\w.]+)`/g;

export const DEFAULT_MAX_SHIFT = 400;

/**
 * @typedef {{ document: string, line: number, written: string, token: string, from: number, to: number, nextFrom: number, nextTo: number, shift: number }} Repin
 * @typedef {{ document: string, line: number, written: string, token: string, from: number, to: number, reason: string }} Stuck
 * @typedef {{ read: (path: string) => string[], exists: (path: string) => boolean, sources: string[], document?: string, maxShift?: number }} RepinDeps
 * @typedef {{ text: string, repins: Repin[], stuck: Stuck[], anchors: number, singleLine: number, multiValid: number, multiStartOnWord: number, bareName: number }} RepinResult
 * @typedef {{ write: boolean, maxShift: number }} RunOptions
 * @typedef {{ repins: Repin[], stuck: Stuck[], anchors: number, singleLine: number, multiValid: number, multiStartOnWord: number, bareName: number, changedFiles: number }} RunResult
 */

/**
 * Repin the drifted tokened anchors of one document.
 * @param {string} text
 * @param {RepinDeps} deps
 * @returns {RepinResult}
 */
export function repinText(text, deps) {
  const { read, exists, sources } = deps;
  const documentName = deps.document ?? '(document)';
  const maxShift = deps.maxShift ?? DEFAULT_MAX_SHIFT;
  /** @type {Repin[]} */
  const repins = [];
  /** @type {Stuck[]} */
  const stuck = [];
  let anchors = 0;
  let singleLine = 0;
  let multiValid = 0;
  let multiStartOnWord = 0;
  let bareName = 0;

  /** @param {number} offset @returns {number} */
  const lineOf = offset => text.slice(0, offset).split('\n').length;
  /**
   * @param {number} offset
   * @param {string} written
   * @param {string} token
   * @param {number} from
   * @param {number} to
   * @param {string} reason
   */
  const needsPerson = (offset, written, token, from, to, reason) => {
    stuck.push({ document: documentName, line: lineOf(offset), written, token, from, to, reason });
  };

  const next = text.replace(TOKENED_CITATION, (whole, written, fromRaw, toRaw, token, offset) => {
    const from = Number(fromRaw);
    const to = Number(toRaw ?? fromRaw);
    const at = Number(offset);
    // A bare file name is out of the gate's scope too (several files share one),
    // so it is counted and skipped rather than reported as needing a person.
    if (!written.includes('/') && !exists(written)) {
      bareName += 1;
      return whole;
    }
    // A full path is used as written; a short one must match exactly one source.
    const candidates = exists(written) ? [written] : sources.filter(source => source.endsWith(`/${written}`));
    if (candidates.length !== 1) {
      needsPerson(
        at,
        written,
        token,
        from,
        to,
        candidates.length === 0 ? 'path resolves to no file' : `short path has ${candidates.length} candidates`,
      );
      return whole;
    }
    const lines = read(candidates[0]);
    anchors += 1;
    if (from === to) singleLine += 1;
    const holds = to <= lines.length && lines.slice(from - 1, to).join('\n').includes(token);
    if (holds) {
      if (from !== to) {
        multiValid += 1;
        if (lines[from - 1]?.includes(token)) multiStartOnWord += 1;
      }
      return whole;
    }
    /** @type {number[]} */
    const hits = [];
    lines.forEach((line, index) => {
      if (line.includes(token)) hits.push(index + 1);
    });
    if (hits.length === 0) {
      needsPerson(at, written, token, from, to, `the file no longer contains "${token}"`);
      return whole;
    }
    const nearest = hits.reduce((best, hit) => (Math.abs(hit - from) < Math.abs(best - from) ? hit : best));
    const shift = nearest - from;
    if (Math.abs(shift) > maxShift) {
      needsPerson(at, written, token, from, to, `"${token}" only survives ${Math.abs(shift)} lines away (limit ${maxShift})`);
      return whole;
    }
    const nextFrom = nearest;
    const nextTo = Math.min(nearest + (to - from), lines.length);
    repins.push({ document: documentName, line: lineOf(at), written, token, from, to, nextFrom, nextTo, shift });
    return `\`${written}:${nextFrom}${toRaw === undefined ? '' : `-${nextTo}`} #${token}\``;
  });

  return { text: next, repins, stuck, anchors, singleLine, multiValid, multiStartOnWord, bareName };
}

/**
 * Run over the document set.
 * @param {RunOptions} options
 * @param {{ log: (line: string) => void }} io
 * @returns {RunResult}
 */
export function run(options, io) {
  /** @param {string} path @returns {string[]} */
  const read = path => readFileSync(path, 'utf8').split('\n');
  const sources = sourceSet();
  /** @type {RunResult} */
  const totals = { repins: [], stuck: [], anchors: 0, singleLine: 0, multiValid: 0, multiStartOnWord: 0, bareName: 0, changedFiles: 0 };
  for (const document of documentSet()) {
    const result = repinText(readFileSync(document, 'utf8'), {
      read,
      exists: existsSync,
      sources,
      document,
      maxShift: options.maxShift,
    });
    totals.anchors += result.anchors;
    totals.singleLine += result.singleLine;
    totals.multiValid += result.multiValid;
    totals.multiStartOnWord += result.multiStartOnWord;
    totals.bareName += result.bareName;
    totals.repins.push(...result.repins);
    totals.stuck.push(...result.stuck);
    if (options.write && result.repins.length > 0) {
      writeFileSync(document, result.text);
      totals.changedFiles += 1;
    }
    for (const repin of result.repins) {
      io.log(
        `${document}:${repin.line}  ${repin.written}:${repin.from}-${repin.to} #${repin.token}  ->  ${repin.written}:${repin.nextFrom}-${repin.nextTo}  (${repin.shift >= 0 ? '+' : ''}${repin.shift})`,
      );
    }
    for (const item of result.stuck) {
      io.log(`needs a person  ${document}:${item.line}  ${item.written}:${item.from}-${item.to} #${item.token}  —  ${item.reason}`);
    }
  }
  const multiLine = totals.anchors - totals.singleLine;
  io.log(
    `summary: ${totals.anchors} tokened anchors (${totals.singleLine} single-line, ${multiLine} multi-line, ${totals.multiStartOnWord} of the ${totals.multiValid} valid multi-line ones start on their word; ${totals.bareName} bare file names skipped); ${totals.repins.length} drifted and repinnable, ${totals.stuck.length} need a person` +
      (options.write ? `; ${totals.changedFiles} file(s) rewritten` : ' (report only — pass --write to apply)'),
  );
  return totals;
}

/**
 * @param {string[]} argv
 * @returns {RunOptions}
 */
export function parseArgs(argv) {
  const options = { write: false, maxShift: DEFAULT_MAX_SHIFT };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--write') options.write = true;
    else if (arg === '--max-shift') {
      const value = Number(argv[index + 1]);
      if (!Number.isInteger(value) || value < 0) throw new Error(`--max-shift needs a non-negative integer, got ${argv[index + 1]}`);
      options.maxShift = value;
      index += 1;
    } else if (arg === '--help' || arg === '-h') {
      console.log('usage: node scripts/repin-doc-anchors.mjs [--write] [--max-shift N]');
      process.exit(0);
    } else throw new Error(`unknown option: ${arg}`);
  }
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const options = parseArgs(process.argv.slice(2));
  const result = run(options, { log: line => console.log(line) });
  // Exit 1 whenever the gate would still be red: drifted anchors that were only
  // reported, or ones this tool deliberately did not touch.
  process.exitCode = result.stuck.length > 0 || (!options.write && result.repins.length > 0) ? 1 : 0;
}
