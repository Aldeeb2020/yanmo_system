import { readFileSync } from 'node:fs';
import PDFDocument from '../vendor/pdfkit.cjs';
import bidiFactory from '../vendor/bidi.mjs';

const bidi = bidiFactory();
const segmenter = new Intl.Segmenter('ar', { granularity: 'grapheme' });
const fonts = {
  regular: readFileSync(new URL('../vendor/NotoSansArabic-Regular.ttf', import.meta.url)),
  semibold: readFileSync(new URL('../vendor/NotoSansArabic-SemiBold.ttf', import.meta.url)),
};
const mark = 'data:image/png;base64,' + readFileSync(new URL('../vendor/report-logo.png', import.meta.url)).toString('base64');
const colors = {
  brand: '#633631', ink: '#2C2523', muted: '#695C57', line: '#E3D7D1',
  tint: '#F4EAE6', light: '#FBF8F6', white: '#FFFFFF',
};
const styles = {
  brand: { font: 'semibold', size: 13, color: colors.brand },
  title: { font: 'semibold', size: 24, color: colors.ink },
  pageTitle: { font: 'semibold', size: 13, color: colors.ink },
  subtitle: { font: 'regular', size: 11, color: colors.muted },
  tableTitle: { font: 'semibold', size: 12, color: colors.brand },
  tableHeader: { font: 'semibold', size: 9.5, color: colors.brand },
  value: { font: 'regular', size: 9.5, color: colors.ink },
  meta: { font: 'regular', size: 9, color: colors.muted },
};
const shaping = { features: {} };
const margin = 53;
const rowStep = 13;
const cellPadding = 6;
const rowPadding = 5;
const leftToRightCode = /[+-]?[\p{Script=Latin}\p{Nd}]+(?:[.,/:+@_-][\p{Script=Latin}\p{Nd}]+)+/gu;

function printable(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').trim();
}

function textInVisualRuns(text) {
  const isolated = text.replace(leftToRightCode, (code) => '\u2066' + code + '\u2069');
  const embedding = bidi.getEmbeddingLevels(isolated, 'rtl');
  const indices = bidi.getReorderedIndices(isolated, embedding);
  const mirrors = bidi.getMirroredCharactersMap(isolated, embedding.levels);
  const runs = [];
  let run = [];
  for (const index of indices) {
    if (isolated[index] === '\u2066' || isolated[index] === '\u2069') continue;
    const tail = run.at(-1);
    const level = embedding.levels[index];
    const step = level % 2 ? -1 : 1;
    if (tail !== undefined && (embedding.levels[tail] !== level || tail + step !== index)) {
      runs.push(run);
      run = [];
    }
    run.push(index);
  }
  if (run.length) runs.push(run);
  return runs.map((visual) => {
    const rightToLeft = embedding.levels[visual[0]] % 2 === 1;
    const logical = rightToLeft ? visual.toReversed() : visual;
    return {
      text: logical.map((index) => mirrors.get(index) ?? isolated[index]).join(''),
      direction: rightToLeft ? 'rtl' : 'ltr',
    };
  });
}

function registerFonts(document) {
  for (const [name, bytes] of Object.entries(fonts)) {
    document.registerFont(name, bytes).font(name);
    // PDFKit does not expose Fontkit's direction argument. Pass it from the resolved bidi run.
    const embedded = document._font;
    const face = embedded.font;
    const layout = face.layout;
    face.layout = function (text, options, script, language, direction) {
      const { direction: bidiDirection, ...features } = options ?? {};
      return layout.call(this, text, features, script, language, bidiDirection ?? direction);
    };
    const toUnicodeCmap = embedded.toUnicodeCmap;
    embedded.toUnicodeCmap = function () {
      // Some contextual Arabic glyphs have no character of their own.
      this.unicode = this.unicode.map((points) => points.length ? points : [0x200D]);
      return toUnicodeCmap.call(this);
    };
  }
}

class ReportLayout {
  constructor(document, model) {
    this.document = document;
    this.model = model;
    this.margin = model.compact ? 34 : margin;
    this.cellPadding = model.compact ? 4 : cellPadding;
    this.rowStep = model.compact ? 10 : rowStep;
    this.rowPadding = model.compact ? 2 : rowPadding;
    this.cellStyles = model.compact ? {
      header: { ...styles.tableHeader, size: 8 }, value: { ...styles.value, size: 8 },
    } : { header: styles.tableHeader, value: styles.value };
  }

  setStyle(style) {
    this.document.font(style.font).fontSize(style.size).fillColor(style.color);
  }

  wrap(value, width, style) {
    const text = printable(value);
    this.setStyle(style);
    const measure = (word) => this.document.widthOfString(word, shaping);
    const space = measure(' ');
    const lines = [];
    for (const paragraph of text.split('\n')) {
      let line = '';
      let lineWidth = 0;
      for (const word of paragraph.match(/\S+/gu) ?? []) {
        const wordWidth = measure(word);
        if (line && lineWidth + space + wordWidth > width) {
          lines.push(line);
          line = '';
          lineWidth = 0;
        }
        if (wordWidth > width) {
          for (const { segment } of segmenter.segment(word)) {
            const size = measure(segment);
            if (line && lineWidth + size > width) {
              lines.push(line);
              line = '';
              lineWidth = 0;
            }
            line += segment;
            lineWidth += size;
          }
        } else {
          lineWidth += wordWidth + (line ? space : 0);
          line += (line ? ' ' : '') + word;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  line(text, right, baseline, style) {
    if (!text) return;
    const document = this.document;
    this.setStyle(style);
    const runs = textInVisualRuns(text).map(({ text: part, direction }) => {
      const options = { features: { direction, rtlm: false, ltrm: false } };
      return { text: part, options, width: document.widthOfString(part, options) };
    });
    let left = right - runs.reduce((sum, run) => sum + run.width, 0);
    document.markContent('Span', { actual: text });
    for (const run of runs) {
      document.text(run.text, left, baseline, { ...run.options, baseline: 'alphabetic', lineBreak: false });
      left += run.width;
    }
    document.endMarkedContent();
  }

  limitedLines(value, width, style, limit) {
    const lines = this.wrap(value, width, style);
    if (!limit || lines.length <= limit) return lines;
    const last = [...segmenter.segment(lines[limit - 1])].map(({ segment }) => segment);
    while (this.document.widthOfString(last.join('') + '…', shaping) > width && last.length) last.pop();
    return [...lines.slice(0, limit - 1), last.join('').trimEnd() + '…'];
  }

  rule(y) {
    this.document.strokeColor(colors.line).lineWidth(0.65)
      .moveTo(this.margin, y).lineTo(this.right, y).stroke();
  }

  page(isFirst = false) {
    const document = this.document;
    document.addPage();
    this.right = document.page.width - this.margin;
    this.bottom = document.page.height - 57;
    document.rect(0, 0, document.page.width, 6).fill(colors.brand);
    const iconSize = isFirst ? 38 : 26;
    document.image(mark, this.right - iconSize, 20, { fit: [iconSize, iconSize] });
    this.line('ينمو العقارية', this.right - iconSize - 10, isFirst ? 44 : 38, styles.brand);
    const timeWidth = isFirst ? 230 : 192;
    this.wrap(this.model.generatedAt, timeWidth, styles.meta)
      .forEach((line, offset) => this.line(line, this.margin + timeWidth, 37 + offset * 12, styles.meta));
    if (isFirst) {
      this.y = 83;
      for (const line of this.wrap(this.model.title, this.right - this.margin, styles.title)) {
        this.line(line, this.right, this.y, styles.title);
        this.y += 30;
      }
      if (this.model.subtitle) {
        for (const line of this.limitedLines(this.model.subtitle, this.right - this.margin, styles.subtitle, this.model.compact ? 2 : null)) {
          this.line(line, this.right, this.y - 7, styles.subtitle);
          this.y += 15;
        }
      }
    } else {
      this.y = 62;
      for (const line of this.wrap(this.model.title, this.right - this.margin, styles.pageTitle)) {
        this.line(line, this.right, this.y, styles.pageTitle);
        this.y += 18;
      }
    }
    this.rule(this.y);
    this.y += 14;
  }

  cells(values, columns, style, maxLines) {
    return columns.map(({ right, width }, index) => {
      const value = values[index];
      const text = printable(value) || (value === '' ? '' : '-');
      return { right, lines: this.limitedLines(text, width - 2 * this.cellPadding, style, maxLines) };
    });
  }

  row(cells, style, fill, offset, count) {
    const top = this.y;
    const height = 2 * this.rowPadding + this.rowStep * count;
    const bottom = top + height;
    const document = this.document;
    document.rect(this.margin, top, this.right - this.margin, height).fill(fill);
    document.strokeColor(colors.line).lineWidth(0.55);
    document.moveTo(this.margin, top).lineTo(this.right, top).moveTo(this.margin, bottom).lineTo(this.right, bottom);
    for (const right of [this.margin, ...cells.map((cell) => cell.right)]) document.moveTo(right, top).lineTo(right, bottom);
    document.stroke();
    for (const cell of cells) {
      cell.lines.slice(offset, offset + count).forEach((line, index) =>
        this.line(line, cell.right - this.cellPadding, top + this.rowPadding + style.size - 0.5 + index * this.rowStep, style));
    }
    this.y = bottom;
  }

  table({ title, columns, rows, maxLines, empty = 'لا توجد سجلات مسجّلة' }) {
    const { header: headingStyle, value: valueStyle } = this.cellStyles;
    const width = this.right - this.margin;
    const totalWeight = columns.reduce((sum, { weight = 1 }) => sum + weight, 0);
    let right = this.right;
    const bounds = columns.map(({ weight = 1 }) => {
      const cellWidth = width * weight / totalWeight;
      const cell = { right, width: cellWidth };
      right -= cellWidth;
      return cell;
    });
    const header = this.cells(columns.map(({ label }) => label), bounds, headingStyle);
    const headerLines = Math.max(...header.map(({ lines }) => lines.length));
    const heading = (continuation) => !title ? []
      : this.wrap(continuation ? `${title} (تابع)` : title, width, styles.tableTitle);
    const start = (headingLines) => {
      headingLines.forEach((line, index) => this.line(line, this.right, this.y + 13 + index * 18, styles.tableTitle));
      this.y += headingLines.length * 18 + 4;
      this.row(header, headingStyle, colors.tint, 0, headerLines);
    };
    // Keep the column headings and at least one data line together.
    const headingLines = heading(false);
    const firstRow = rows.length ? this.cells(rows[0], bounds, valueStyle, maxLines) : [];
    const firstLines = Math.max(1, ...firstRow.map(({ lines }) => lines.length));
    const initialSpace = headingLines.length * 18 + 4 + 4 * this.rowPadding + this.rowStep * (headerLines + Math.min(firstLines, 12));
    if (this.y + initialSpace > this.bottom) this.page();
    start(headingLines);
    if (!rows.length) {
      this.row(this.cells([empty], [{ right: this.right, width }], valueStyle), valueStyle, colors.light, 0, 1);
    }
    rows.forEach((values, index) => {
      const cells = index === 0 ? firstRow : this.cells(values, bounds, valueStyle, maxLines);
      const count = Math.max(...cells.map(({ lines }) => lines.length));
      const fill = index % 2 ? colors.light : colors.white;
      let offset = 0;
      while (offset < count) {
        const room = Math.floor((this.bottom - this.y - 2 * this.rowPadding) / this.rowStep);
        if (room < Math.min(count - offset, 12)) {
          this.page();
          start(heading(true));
        }
        const visible = Math.min(count - offset, Math.floor((this.bottom - this.y - 2 * this.rowPadding) / this.rowStep));
        this.row(cells, valueStyle, fill, offset, visible);
        offset += visible;
      }
    });
    this.y += 15;
  }

  footers() {
    const document = this.document;
    const { count } = document.bufferedPageRange();
    for (let index = 0; index < count; index++) {
      document.switchToPage(index);
      const y = document.page.height - 42;
      this.rule(y);
      this.line('ينمو العقارية', this.right, y + 17, styles.meta);
      this.line('صفحة ' + (index + 1) + ' من ' + count, this.margin + 96, y + 17, styles.meta);
    }
  }
}

export async function buildReport(model) {
  const document = new PDFDocument({
    size: 'A4', margin: 0, autoFirstPage: false, bufferPages: true,
    info: { Title: printable(model.title), Author: 'ينمو العقارية', Subject: printable(model.subtitle) },
    lang: 'ar-SA',
  });
  const chunks = [];
  const finished = new Promise((resolve, reject) => {
    document.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);
  });
  registerFonts(document);
  const report = new ReportLayout(document, model);
  for (const section of model.sections ?? [model]) {
    report.model = { ...model, ...section };
    report.page(true);
    for (const table of section.tables ?? []) report.table(table);
  }
  report.footers();
  document.end();
  return finished;
}
