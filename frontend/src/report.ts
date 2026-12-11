/**
 * "Download as PDF" for a TAARR check.
 *
 * Builds a small, self-contained PDF in the browser (no library, no server call):
 * A4 pages, white background, the standard Helvetica fonts, clickable source links.
 * The on-screen app keeps its dark look; the PDF is meant to be read or printed on white
 * and handed to a reviewer.
 */

export interface ReportLink {
  label: string;
  url: string;
}

export interface ReportItem {
  heading: string;
  outcome?: string | null;
  lines: string[];
  links?: ReportLink[];
}

export interface ReportSection {
  title: string;
  note?: string;
  items: ReportItem[];
}

export interface ReportInput {
  title: string;
  generatedAt: Date;
  /** Key facts about the run, shown under the title (date checked, rule book, policy...). */
  meta: Array<[string, string]>;
  /** The answers the person gave, as question and answer. */
  answers: Array<[string, string]>;
  answersEmptyText?: string;
  sections: ReportSection[];
  footer?: string;
}

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN_X = 50;
const MARGIN_TOP = 56;
const MARGIN_BOTTOM = 60;
const CONTENT_W = PAGE_W - MARGIN_X * 2;

type Font = "F1" | "F2";
type Rgb = [number, number, number];

const INK: Rgb = [0.11, 0.1, 0.12];
const MUTED: Rgb = [0.38, 0.36, 0.4];
const ACCENT: Rgb = [0.33, 0.2, 0.42];
const LINK: Rgb = [0.1, 0.27, 0.6];
const RULE: Rgb = [0.82, 0.8, 0.84];

const OUTCOME_COLOURS: Record<string, Rgb> = {
  Applicable: [0.1, 0.45, 0.24],
  "Not applicable": [0.36, 0.36, 0.4],
  Indeterminate: [0.6, 0.38, 0.0],
  Conflict: [0.7, 0.16, 0.12],
};

// Advance widths (1/1000 em) of Helvetica and Helvetica-Bold for ASCII 32..126.
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778,
  722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278,
  278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const HELVETICA_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778,
  722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333,
  278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/** Characters outside ASCII that WinAnsiEncoding has, with their code and width. */
const WIN_ANSI: Record<string, [number, number]> = {
  "–": [0x96, 556],
  "—": [0x97, 1000],
  "‘": [0x91, 222],
  "’": [0x92, 222],
  "“": [0x93, 333],
  "”": [0x94, 333],
  "•": [0x95, 350],
  "…": [0x85, 1000],
  "€": [0x80, 556],
  "·": [0xb7, 278],
};

/** Map a string to WinAnsi byte codes; characters the font cannot show become close ASCII. */
function encode(text: string): number[] {
  const codes: number[] = [];
  for (const char of text.replace(/₹/g, "Rs. ").replace(/[   ]/g, " ")) {
    const code = char.codePointAt(0) ?? 63;
    if (code >= 32 && code <= 126) codes.push(code);
    else if (WIN_ANSI[char]) codes.push(WIN_ANSI[char][0]);
    else if (code >= 0xa1 && code <= 0xff) codes.push(code);
    else if (char === "\n" || char === "\t") codes.push(32);
    else if (code === 0x2192) codes.push(...[45, 62]);
    else codes.push(63);
  }
  return codes;
}

function codeWidth(code: number, font: Font): number {
  const table = font === "F2" ? HELVETICA_BOLD : HELVETICA;
  if (code >= 32 && code <= 126) return table[code - 32];
  for (const [winCode, width] of Object.values(WIN_ANSI)) if (winCode === code) return width;
  return 556;
}

function textWidth(text: string, font: Font, size: number): number {
  return (encode(text).reduce((sum, code) => sum + codeWidth(code, font), 0) * size) / 1000;
}

function pdfString(text: string): string {
  let out = "(";
  for (const code of encode(text)) {
    if (code === 40 || code === 41 || code === 92) out += `\\${String.fromCharCode(code)}`;
    else if (code > 126) out += `\\${code.toString(8).padStart(3, "0")}`;
    else out += String.fromCharCode(code);
  }
  return `${out})`;
}

/** Greedy word wrap; very long words (such as URLs) are broken by character. */
function wrap(text: string, font: Font, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate, font, size) <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      if (textWidth(word, font, size) <= width) {
        line = word;
        continue;
      }
      let piece = "";
      for (const char of word) {
        if (textWidth(piece + char, font, size) > width) {
          lines.push(piece);
          piece = "";
        }
        piece += char;
      }
      line = piece;
    }
    lines.push(line);
  }
  return lines;
}

const num = (value: number) => (Math.round(value * 100) / 100).toString();
const rgb = ([r, g, b]: Rgb) => `${num(r)} ${num(g)} ${num(b)}`;

interface Annotation {
  rect: [number, number, number, number];
  url: string;
}

interface Page {
  ops: string[];
  annotations: Annotation[];
}

class Layout {
  pages: Page[] = [];
  private y = 0;

  constructor() {
    this.newPage();
  }

  private get page(): Page {
    return this.pages[this.pages.length - 1];
  }

  newPage() {
    this.pages.push({ ops: [], annotations: [] });
    this.y = PAGE_H - MARGIN_TOP;
  }

  ensure(height: number) {
    if (this.y - height < MARGIN_BOTTOM) this.newPage();
  }

  gap(height: number) {
    this.y -= height;
  }

  text(content: string, options: { font?: Font; size?: number; colour?: Rgb; indent?: number; leading?: number; url?: string } = {}) {
    const font = options.font ?? "F1";
    const size = options.size ?? 9.5;
    const indent = options.indent ?? 0;
    const leading = options.leading ?? size * 1.38;
    const colour = options.colour ?? INK;
    for (const line of wrap(content, font, size, CONTENT_W - indent)) {
      this.ensure(leading);
      this.y -= leading;
      const x = MARGIN_X + indent;
      this.page.ops.push(`BT /${font} ${num(size)} Tf ${rgb(colour)} rg ${num(x)} ${num(this.y)} Td ${pdfString(line)} Tj ET`);
      if (options.url && line) {
        const width = textWidth(line, font, size);
        this.page.ops.push(`${rgb(colour)} RG 0.5 w ${num(x)} ${num(this.y - 1.5)} m ${num(x + width)} ${num(this.y - 1.5)} l S`);
        this.page.annotations.push({ rect: [x, this.y - 3, x + width, this.y + size], url: options.url });
      }
    }
  }

  rule(colour: Rgb = RULE) {
    this.ensure(10);
    this.y -= 6;
    this.page.ops.push(`${rgb(colour)} RG 0.6 w ${num(MARGIN_X)} ${num(this.y)} m ${num(PAGE_W - MARGIN_X)} ${num(this.y)} l S`);
    this.y -= 4;
  }

  /** A label and a value on one line, the value wrapping under itself. */
  pair(label: string, value: string, labelWidth = 150) {
    const size = 9.5;
    const leading = size * 1.38;
    const valueLines = wrap(value || "-", "F1", size, CONTENT_W - labelWidth);
    const labelLines = wrap(label, "F2", size, labelWidth - 10);
    const rows = Math.max(valueLines.length, labelLines.length);
    this.ensure(leading * Math.min(rows, 3));
    for (let index = 0; index < rows; index += 1) {
      this.ensure(leading);
      this.y -= leading;
      if (labelLines[index]) {
        this.page.ops.push(`BT /F2 ${num(size)} Tf ${rgb(MUTED)} rg ${num(MARGIN_X)} ${num(this.y)} Td ${pdfString(labelLines[index])} Tj ET`);
      }
      if (valueLines[index]) {
        this.page.ops.push(`BT /F1 ${num(size)} Tf ${rgb(INK)} rg ${num(MARGIN_X + labelWidth)} ${num(this.y)} Td ${pdfString(valueLines[index])} Tj ET`);
      }
    }
  }
}

function layoutReport(input: ReportInput): Page[] {
  const layout = new Layout();
  layout.text("TAARR", { font: "F2", size: 9, colour: ACCENT });
  layout.text(input.title, { font: "F2", size: 18, leading: 24 });
  layout.text(`Prepared ${formatTimestamp(input.generatedAt)}`, { size: 9, colour: MUTED });
  layout.gap(6);
  layout.rule(ACCENT);
  for (const [label, value] of input.meta) layout.pair(label, value);

  layout.gap(12);
  layout.text("Your answers", { font: "F2", size: 13, leading: 18 });
  layout.rule();
  if (input.answers.length === 0) {
    layout.text(input.answersEmptyText ?? "No answers were given.", { colour: MUTED });
  } else {
    for (const [question, answer] of input.answers) layout.pair(question, answer, CONTENT_W - 110);
  }

  for (const section of input.sections) {
    layout.gap(14);
    layout.ensure(60);
    layout.text(`${section.title} (${section.items.length})`, { font: "F2", size: 13, leading: 18 });
    if (section.note) layout.text(section.note, { size: 9, colour: MUTED });
    layout.rule();
    for (const item of section.items) {
      layout.ensure(48);
      layout.gap(4);
      layout.text(item.heading, { font: "F2", size: 10.5 });
      if (item.outcome) {
        layout.text(`Outcome: ${item.outcome}`, {
          font: "F2",
          size: 9.5,
          colour: OUTCOME_COLOURS[item.outcome] ?? INK,
          indent: 10,
        });
      }
      for (const line of item.lines) layout.text(line, { indent: 10 });
      for (const link of item.links ?? []) {
        layout.text(`${link.label}: ${link.url}`, { indent: 10, size: 9, colour: LINK, url: link.url });
      }
      layout.gap(4);
    }
  }

  if (input.footer) {
    layout.gap(16);
    layout.rule();
    layout.text(input.footer, { size: 8.5, colour: MUTED });
  }
  return layout.pages;
}

function formatTimestamp(value: Date): string {
  const date = value.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const time = value.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `${date} at ${time}`;
}

/** Serialise laid-out pages into PDF bytes. Every byte written is ASCII. */
export function buildReportPdf(input: ReportInput): Uint8Array {
  const pages = layoutReport(input);
  const objects: string[] = [];
  const add = (body: string) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = add("");
  const pagesId = add("");
  const regularId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const boldId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const infoId = add(
    `<< /Title ${pdfString(input.title)} /Producer (TAARR) /CreationDate (D:${pdfDate(input.generatedAt)}) >>`,
  );

  const pageIds: number[] = [];
  pages.forEach((page, index) => {
    const footer = `TAARR · ${input.title} · page ${index + 1} of ${pages.length}`;
    const ops = [
      ...page.ops,
      `BT /F1 8 Tf ${rgb(MUTED)} rg ${num(MARGIN_X)} ${num(MARGIN_BOTTOM - 28)} Td ${pdfString(footer)} Tj ET`,
    ].join("\n");
    const contentId = add(`<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`);
    const annotIds = page.annotations.map((annotation) =>
      add(
        `<< /Type /Annot /Subtype /Link /Rect [${annotation.rect.map(num).join(" ")}] /Border [0 0 0] `
          + `/A << /S /URI /URI ${pdfString(annotation.url)} >> >>`,
      ),
    );
    const annots = annotIds.length ? ` /Annots [${annotIds.map((id) => `${id} 0 R`).join(" ")}]` : "";
    pageIds.push(
      add(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${num(PAGE_W)} ${num(PAGE_H)}] `
          + `/Resources << /Font << /F1 ${regularId} 0 R /F2 ${boldId} 0 R >> >> /Contents ${contentId} 0 R${annots} >>`,
      ),
    );
  });

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(out.length);
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  const bytes = new Uint8Array(out.length);
  for (let index = 0; index < out.length; index += 1) bytes[index] = out.charCodeAt(index) & 0x7f;
  return bytes;
}

function pdfDate(value: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${value.getUTCFullYear()}${pad(value.getUTCMonth() + 1)}${pad(value.getUTCDate())}`
    + `${pad(value.getUTCHours())}${pad(value.getUTCMinutes())}${pad(value.getUTCSeconds())}Z`;
}

/** Build the PDF and hand it to the browser as a download. */
export function downloadReportPdf(input: ReportInput, filename: string) {
  const bytes = buildReportPdf(input);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Human words for a fact value. */
export function answerText(value: unknown): string {
  if (value === true) return "Yes";
  if (value === false) return "No";
  if (value === null || value === undefined || value === "") return "Not specified";
  return String(value);
}
