/**
 * GEDCOM 5.5.1 line-level lexer + hierarchical record assembler.
 *
 * Line grammar (per the GEDCOM 5.5.1 spec):
 *   <level> [<xref>] <tag> [<value>]
 *
 * Where:
 *   - <level> is a non-negative integer (0–99). Level 0 starts a top-level record.
 *   - <xref> is optional, of the form `@id@` (e.g., `@I1234@`).
 *   - <tag> is an ALL_CAPS short string (e.g., INDI, NAME, BIRT, SOUR, CONT).
 *   - <value> is the rest of the line, may be empty.
 *
 * CONT and CONC are continuation lines: CONT inserts a newline; CONC appends
 * with no separator. Ancestry emits these for long NOTE bodies. The assembler
 * folds them into the parent line's value.
 *
 * Streaming: we read with Node `readline` over a file stream so a multi-megabyte
 * Ancestry export never sits in memory all at once (NFR5 budget).
 */

import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

export interface GedcomLine {
  /** 0-based line number in the file (1 for first line). */
  lineNumber: number;
  level: number;
  xref?: string;
  tag: string;
  value: string;
}

/**
 * A top-level GEDCOM record: the level-0 line plus a tree of children indexed
 * by their hierarchical position. Multi-line CONT/CONC values are already
 * folded into the parent line's `value` field.
 */
export interface GedcomRecord {
  /** The level-0 line: tag like `INDI`, `FAM`, `SOUR`, `HEAD`, `TRLR`. */
  root: GedcomLine;
  /** Direct children (level 1). Each child may have its own `children`. */
  children: GedcomNode[];
}

export interface GedcomNode {
  line: GedcomLine;
  children: GedcomNode[];
}

export interface LexError {
  lineNumber: number;
  raw: string;
  message: string;
}

export interface LexResult {
  records: GedcomRecord[];
  errors: LexError[];
}

const LINE_RE = /^(\d+)\s+(?:@([^@]+)@\s+)?([A-Z_][A-Z0-9_]*)(?:\s(.*))?$/;

/**
 * Parse a single raw GEDCOM line into a structured GedcomLine, or return an
 * error description if the line is malformed.
 *
 * Permissive on whitespace per spec §1.3 (single-space delimiter, but tolerance
 * is universal in practice). Returns `null` for blank lines, which are skipped.
 */
export function tokenizeLine(raw: string, lineNumber: number): GedcomLine | null | LexError {
  // Strip BOM on the first line.
  let line = raw;
  if (lineNumber === 1 && line.charCodeAt(0) === 0xfeff) {
    line = line.slice(1);
  }
  // Strip trailing CR (we already split on LF; CRLF leaves CR behind).
  if (line.endsWith('\r')) line = line.slice(0, -1);
  // Skip blank lines.
  if (line.trim().length === 0) return null;

  const m = LINE_RE.exec(line);
  if (!m) {
    return { lineNumber, raw: line, message: 'malformed GEDCOM line' };
  }
  const levelStr = m[1] ?? '0';
  const xref = m[2];
  const tag = m[3] ?? '';
  const value = m[4] ?? '';
  const out: GedcomLine = {
    lineNumber,
    level: Number.parseInt(levelStr, 10),
    tag,
    value,
  };
  if (xref !== undefined) out.xref = `@${xref}@`;
  return out;
}

/**
 * Stream-parse a GEDCOM 5.5.1 file, returning all top-level records and any
 * malformed-line errors collected along the way. Malformed lines do not abort
 * the parse — they are recorded and the parser continues so a partial import
 * is still possible (the fidelity report shows every parse_error).
 */
export async function lexGedcomFile(filePath: string): Promise<LexResult> {
  const rl = createInterface({
    input: createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  const records: GedcomRecord[] = [];
  const errors: LexError[] = [];
  /** Stack of in-construction nodes, indexed by level. stack[L] is the parent for a level (L+1) line. */
  const stack: GedcomNode[] = [];
  let current: GedcomRecord | null = null;
  let lineNumber = 0;

  for await (const raw of rl) {
    lineNumber += 1;
    const tok = tokenizeLine(raw, lineNumber);
    if (tok === null) continue;
    if ('message' in tok) {
      errors.push(tok);
      continue;
    }

    if (tok.tag === 'CONT' || tok.tag === 'CONC') {
      // Fold into the most recently opened line at level tok.level - 1.
      const parent = stack[tok.level - 1];
      if (!parent) {
        errors.push({
          lineNumber,
          raw,
          message: `${tok.tag} with no parent at level ${tok.level - 1}`,
        });
        continue;
      }
      parent.line.value += tok.tag === 'CONT' ? `\n${tok.value}` : tok.value;
      continue;
    }

    if (tok.level === 0) {
      // Finalize previous record (already in `records`; nothing to do).
      current = { root: tok, children: [] };
      records.push(current);
      stack.length = 0;
      stack[0] = { line: tok, children: current.children };
      continue;
    }

    if (!current) {
      errors.push({ lineNumber, raw, message: `level > 0 line with no open record` });
      continue;
    }

    const parent = stack[tok.level - 1];
    if (!parent) {
      errors.push({
        lineNumber,
        raw,
        message: `level ${tok.level} line has no parent at level ${tok.level - 1}`,
      });
      continue;
    }
    const node: GedcomNode = { line: tok, children: [] };
    parent.children.push(node);
    stack[tok.level] = node;
    // Truncate any deeper open positions — they belong to a sibling now.
    stack.length = tok.level + 1;
  }

  return { records, errors };
}

/**
 * Find direct children of a record matching a tag. Returns all matches (some
 * tags repeat, e.g., multiple NOTE entries on a single Person).
 */
export function findChildren(
  parent: GedcomRecord | GedcomNode,
  tag: string,
): GedcomNode[] {
  const children = 'children' in parent ? parent.children : [];
  return children.filter((c) => c.line.tag === tag);
}

/**
 * Convenience: find the first direct child with a given tag, or undefined.
 */
export function findChild(
  parent: GedcomRecord | GedcomNode,
  tag: string,
): GedcomNode | undefined {
  return findChildren(parent, tag)[0];
}

/**
 * Convenience: get the value of the first child with a given tag, or undefined.
 */
export function childValue(
  parent: GedcomRecord | GedcomNode,
  tag: string,
): string | undefined {
  return findChild(parent, tag)?.line.value;
}
