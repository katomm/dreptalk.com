// Parses the text of a Cardano constitution (the Markdown flavoured plain text
// the on-chain anchor points at) into a flat list of blocks with stable ids.
//
// The ids come from the document's structure, never from line numbers, so a
// link like /constitution/#article-iii-section-5 or #param-03a keeps working
// for as long as that part exists, also across constitution versions:
//
//   preamble, defined-terms, term-<slug>
//   article-i, article-i-section-1, article-i-section-2-1 (numbered item)
//   tenet-1
//   appendix-i, appendix-i-<heading slug>, guardrail codes in lower case
//   appendix-ii, appendix-ii-<heading slug>
//
// Pure and dependency free. The prose of each block stays Markdown, the page
// renders it through the sanitizing renderer.

// (y) the guardrails script can enforce it, (x) it cannot, (~) it cannot yet,
// future ledger changes could enable it (the constitution's own definitions).
export type GuardrailCheck = 'script' | 'not-script' | 'not-yet';

export type ConstitutionBlock =
  | { kind: 'heading'; id: string; level: 1 | 2 | 3 | 4 | 5; title: string }
  | { kind: 'prose'; markdown: string }
  | {
      kind: 'item';
      id: string;
      /** term, numbered list item, tenet or guardrail */
      itemKind: 'term' | 'numbered' | 'tenet' | 'guardrail';
      /** What the item is cited as: "Active Voting Stake", "2", "Tenet 1", "PARAM-03a". */
      label: string;
      /** Guardrails only: what the guardrails script can enforce. */
      check?: GuardrailCheck;
      /** Guardrails only: the reason the marker gives, "should", "no access to change history". */
      checkNote?: string;
      /** The item's own text, Markdown, without its leading number, tenet or code. */
      markdown: string;
    };

export interface ParsedConstitution {
  title: string | null;
  blocks: ConstitutionBlock[];
}

const ROMAN = /^(?:ARTICLE|APPENDIX)\s+([IVXLC]+)\.?\s*(.*)$/i;
// "### **Section 2 Implementation of Guardrails**"
const SECTION = /^Section\s+(\d+)\.?(?:\s+(.*))?$/i;
// A guardrail code: one or more upper case parts, two digits, an optional
// letter. PARAM-03a, MBEU-M-04a, NEW-CONSTITUTION-01a, VT-GEN-02a.
export const GUARDRAIL_CODE = /[A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*-\d{2}[a-z]?/;
// The marker after the code: (y), (x), (~), optionally with a reason after a
// hyphen, "(x - \"should\")" or "(~ - no access to existing parameter values)".
const GUARDRAIL_START = new RegExp(`^(${GUARDRAIL_CODE.source})\\s+\\((y|x|~)(?:\\s*-\\s*([^)]*))?\\)\\s*([\\s\\S]*)$`);
const TENET_START = /^(?:\*\*)?TENET\s+(\d+)(?:\*\*)?\s+([\s\S]*)$/;
// A top level numbered list item as pandoc writes it: "1.  Text" or "10. Text".
const NUMBERED_START = /^(\d+)\.\s+([\s\S]*)$/;

/** Lower case, ascii letters and digits, single hyphens. */
export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function stripBold(text: string): string {
  return text.replace(/^\*\*(.*)\*\*$/, '$1').replace(/\*\*/g, '').trim();
}

/** Title case for an all caps heading, keeping roman numerals and short words sensible. */
function headingTitle(raw: string): string {
  const text = stripBold(raw);
  if (text !== text.toUpperCase()) return text;
  return text
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\b(Ii|Iii|Iv|Vi|Vii)\b/g, (m) => m.toUpperCase())
    .replace(/\b(And|Of|The|On|For|In|To|Or)\b/g, (m, _w, offset: number) => (offset === 0 ? m : m.toLowerCase()));
}

interface RawChunk {
  /** The chunk's lines joined, without trailing blank lines. */
  text: string;
  /** Whether the first line is indented (a continuation of a list item). */
  indented: boolean;
}

/** Splits the document into chunks separated by blank lines. */
function chunks(text: string): RawChunk[] {
  const out: RawChunk[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length) out.push({ text: current.join('\n'), indented: /^\s/.test(current[0]) });
    current = [];
  };
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (line.trim() === '') flush();
    else current.push(line);
  }
  flush();
  return out;
}

/** Removes the indentation every line of a continuation chunk carries. */
function dedent(text: string): string {
  const lines = text.split('\n');
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)![0].length));
  return lines.map((l) => l.slice(indent)).join('\n');
}

/** Ensures every id in the document is unique by suffixing repeats. */
function uniqueIds(blocks: ConstitutionBlock[]): void {
  const seen = new Map<string, number>();
  for (const b of blocks) {
    if (b.kind === 'prose') continue;
    const n = seen.get(b.id) ?? 0;
    seen.set(b.id, n + 1);
    if (n > 0) b.id = `${b.id}-${n + 1}`;
  }
}

export function parseConstitution(text: string): ParsedConstitution {
  const blocks: ConstitutionBlock[] = [];
  let title: string | null = null;

  // Where we are, for building ids.
  let top = ''; // preamble, defined-terms, article-i, appendix-i
  let section = ''; // article-i-section-1, or top for appendices
  let inDefinedTerms = false;
  let inAppendix = false;
  // The id of the latest heading per level, to scope repeating sub headings.
  const parents: Record<number, string> = {};

  const push = (b: ConstitutionBlock) => blocks.push(b);
  const lastItem = () => {
    const b = blocks[blocks.length - 1];
    return b && b.kind === 'item' ? b : null;
  };
  const appendProse = (markdown: string) => {
    const b = blocks[blocks.length - 1];
    if (b && b.kind === 'prose') b.markdown += `\n\n${markdown}`;
    else push({ kind: 'prose', markdown });
  };

  for (const chunk of chunks(text)) {
    const lines = chunk.text.split('\n');

    // Headings come in two spellings across versions: setext (a line
    // underlined with = or -, version 2) and ATX (#, ##, ###, version 1).
    let headingLevel = 0;
    let headingText = '';
    if (lines.length === 2 && /^=+$/.test(lines[1].trim())) [headingLevel, headingText] = [1, lines[0]];
    else if (lines.length === 2 && /^-{3,}$/.test(lines[1].trim())) [headingLevel, headingText] = [2, lines[0]];
    else if (lines.length === 1) {
      const atx = lines[0].match(/^(#{1,5})\s+(.*?)\s*#*$/);
      if (atx) [headingLevel, headingText] = [atx[1].length, atx[2]];
    }

    if (headingLevel === 1) {
      title = headingTitle(headingText);
      continue;
    }
    if (headingLevel === 2) {
      const raw = stripBold(headingText);
      const roman = raw.match(ROMAN);
      if (roman) {
        const isAppendix = /^APPENDIX/i.test(raw);
        top = `${isAppendix ? 'appendix' : 'article'}-${roman[1].toLowerCase()}`;
        inAppendix = isAppendix;
      } else {
        top = slugify(raw);
        inAppendix = false;
      }
      section = top;
      for (const l of Object.keys(parents)) delete parents[Number(l)];
      parents[2] = top;
      inDefinedTerms = top === 'defined-terms';
      push({ kind: 'heading', id: top, level: 2, title: headingTitle(headingText) });
      continue;
    }

    if (headingLevel >= 3) {
      const level = headingLevel as 3 | 4 | 5;
      const heading = stripBold(headingText);
      const sec = heading.match(SECTION);
      let id: string;
      // A heading that names a protocol parameter, "UTxO cost per byte
      // (utxoCostPerByte)", is cited by the parameter: #utxocostperbyte.
      const param = heading.match(/\(([a-z][A-Za-z]+(?:\[[A-Za-z]+(?:\/[A-Za-z]+)*\])?(?:,\s*[a-z][A-Za-z]+(?:\[[A-Za-z]+(?:\/[A-Za-z]+)*\])?)*)\)\s*$/);
      if (sec && !inAppendix && level === 3) {
        id = `${top}-section-${sec[1]}`;
      } else if (param && level === 4) {
        id = slugify(param[1]);
      } else if (level === 3) {
        // Appendix headings carry their own numbering ("2.1. Critical ..."),
        // which the slug keeps, so they stay unique within the appendix.
        id = `${top}-${slugify(heading)}`;
      } else {
        // Sub headings repeat ("Triggers for Change", "GUARDRAILS"), so they
        // are scoped by the heading one level up.
        let parent = top;
        for (let l = level - 1; l >= 2; l--) {
          if (parents[l]) {
            parent = parents[l];
            break;
          }
        }
        id = `${parent}-${slugify(heading)}`;
      }
      parents[level] = id;
      for (let l = level + 1; l <= 5; l++) delete parents[l];
      section = id;
      push({ kind: 'heading', id, level, title: heading });
      continue;
    }

    // A continuation of the previous list item (indented paragraph or sub list).
    const prev = lastItem();
    if (chunk.indented && prev && prev.itemKind !== 'guardrail' && prev.itemKind !== 'tenet') {
      prev.markdown += `\n\n${dedent(chunk.text)}`;
      continue;
    }

    const flat = chunk.text;
    const guardrail = flat.match(GUARDRAIL_START);
    if (guardrail) {
      const check: GuardrailCheck = guardrail[2] === 'y' ? 'script' : guardrail[2] === 'x' ? 'not-script' : 'not-yet';
      const note = guardrail[3]?.replace(/^["*]+|["*]+$/g, '').trim();
      push({
        kind: 'item',
        id: guardrail[1].toLowerCase(),
        itemKind: 'guardrail',
        label: guardrail[1],
        check,
        ...(note ? { checkNote: note } : {}),
        markdown: guardrail[4].trim(),
      });
      continue;
    }
    const tenet = flat.match(TENET_START);
    if (tenet) {
      push({ kind: 'item', id: `tenet-${tenet[1]}`, itemKind: 'tenet', label: `Tenet ${tenet[1]}`, markdown: tenet[2].trim() });
      continue;
    }
    const numbered = !chunk.indented ? flat.match(NUMBERED_START) : null;
    // A list right after a guardrail is part of it ("UCPB-05a (x) Changes
    // should account for" 1. ... 5.), not a run of numbered items of its own.
    if (numbered && prev?.itemKind === 'guardrail') {
      prev.markdown += `\n\n${flat}`;
      continue;
    }
    if (numbered && section) {
      const body = dedent(numbered[2].replace(/\n {2,}/g, '\n'));
      if (inDefinedTerms) {
        // "Active Voting Stake. The total amount ..." The term is everything
        // up to the first period that is followed by a space.
        const m = body.match(/^(.+?)\.\s+([\s\S]*)$/);
        const term = m ? m[1].trim() : body.split('\n')[0];
        push({ kind: 'item', id: `term-${slugify(term)}`, itemKind: 'term', label: term, markdown: m ? m[2].trim() : '' });
      } else {
        push({ kind: 'item', id: `${section}-${numbered[1]}`, itemKind: 'numbered', label: numbered[1], markdown: body.trim() });
      }
      continue;
    }

    appendProse(chunk.indented ? dedent(flat) : flat);
  }

  uniqueIds(blocks);
  return { title, blocks };
}

/** Every id in document order, for the table of contents and for tests. */
export function blockIds(parsed: ParsedConstitution): string[] {
  return parsed.blocks.flatMap((b) => (b.kind === 'prose' ? [] : [b.id]));
}

const LIST_MARKER = /^\s*(?:[-*+]|\d+\.)\s+/;

/**
 * Joins the hard wrapped lines of the source text back into paragraphs, so the
 * renderer (which keeps single line breaks, as forum posts want) does not
 * reproduce the document's 72 column wrapping. A line that starts a list item
 * keeps its own line, its wrapped continuation joins it.
 */
export function unwrapLines(markdown: string): string {
  const out: string[] = [];
  for (const line of markdown.split('\n')) {
    const prev = out.length ? out[out.length - 1] : null;
    const joinable = prev != null && prev.trim() !== '' && line.trim() !== '' && !LIST_MARKER.test(line);
    if (joinable) out[out.length - 1] = `${prev} ${line.trim()}`;
    else out.push(line);
  }
  return out.join('\n');
}
