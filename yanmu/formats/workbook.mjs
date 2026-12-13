import { posix } from 'node:path';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRoot = 'http://schemas.openxmlformats.org/package/2006';
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const workbookLimit = 24 * 1024 * 1024;
export const importRowLimit = 10_000;
export const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function invalid() {
  throw new Error('Invalid spreadsheet');
}

function unzip(data, maxEntries = 256) {
  let end = data.length - 22;
  while (end >= Math.max(0, data.length - 65_557)) {
    if (data.readUInt32LE(end) === 0x06054b50 && end + 22 + data.readUInt16LE(end + 20) === data.length) break;
    end--;
  }
  if (end < Math.max(0, data.length - 65_557) || data.readUInt32LE(end + 4) !== 0) invalid();
  const count = data.readUInt16LE(end + 10);
  let offset = data.readUInt32LE(end + 16);
  if (count > maxEntries || offset + data.readUInt32LE(end + 12) !== end) invalid();
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || data.readUInt32LE(offset) !== 0x02014b50) invalid();
    const nameEnd = offset + 46 + data.readUInt16LE(offset + 28);
    const next = nameEnd + data.readUInt16LE(offset + 30) + data.readUInt16LE(offset + 32);
    if (next > end) invalid();
    const name = data.toString('utf8', offset + 46, nameEnd);
    if (entries.has(name)) invalid();
    entries.set(name, {
      flags: data.readUInt16LE(offset + 8),
      method: data.readUInt16LE(offset + 10),
      checksum: data.readUInt32LE(offset + 16),
      compressed: data.readUInt32LE(offset + 20),
      length: data.readUInt32LE(offset + 24),
      start: data.readUInt32LE(offset + 42),
    });
    offset = next;
  }
  if (offset !== end) invalid();
  let extracted = 0;
  return (name) => {
    const entry = entries.get(name);
    if (!entry) invalid();
    const { flags, method, checksum, compressed, length, start } = entry;
    extracted += length;
    if (start + 30 > end || extracted > workbookLimit || flags & 1 || ![0, 8].includes(method) ||
        data.readUInt32LE(start) !== 0x04034b50) invalid();
    const headerEnd = start + 30 + data.readUInt16LE(start + 26) + data.readUInt16LE(start + 28);
    if (headerEnd + compressed > end) invalid();
    const file = data.subarray(headerEnd, headerEnd + compressed);
    const bytes = method === 8 ? inflateRawSync(file, { maxOutputLength: Math.max(1, length) }) : file;
    if (bytes.length !== length || crc32(bytes) !== checksum) invalid();
    const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (/<!DOCTYPE\b|<!ENTITY\b/i.test(xml)) invalid();
    return xml;
  };
}

function decodeXml(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, key) => {
    if (key[0] === '#') {
      const point = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
      return point <= 0x10ffff ? String.fromCodePoint(point) : entity;
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[key] ?? entity;
  });
}

function attrs(source) {
  return Object.fromEntries([...source.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
    .map(([, key, double, single]) => [key, decodeXml(double ?? single)]));
}

function* xmlTags(xml) {
  const tagPattern = /<(\/?)([\w:.-]+)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^<>"'])*)>/y;
  const skipped = [['<!--', '-->'], ['<![CDATA[', ']]>'], ['<?', '?>']];
  let index = 0;
  while ((index = xml.indexOf('<', index)) !== -1) {
    const skip = skipped.find(([prefix]) => xml.startsWith(prefix, index));
    if (skip) {
      const end = xml.indexOf(skip[1], index + skip[0].length);
      if (end === -1) invalid();
      index = end + skip[1].length;
      continue;
    }
    tagPattern.lastIndex = index;
    const tag = tagPattern.exec(xml);
    if (!tag) invalid();
    index = tagPattern.lastIndex;
    yield tag;
  }
}

function* elements(xml, name) {
  let start;
  for (const tag of xmlTags(xml)) {
    const [, closing, qualifiedName, attributes] = tag;
    if (qualifiedName !== name && !qualifiedName.endsWith(`:${name}`)) continue;
    if (closing) {
      if (!start) invalid();
      yield {
        attributes: attrs(start[3]), body: xml.slice(start.index + start[0].length, tag.index),
        start: start.index, end: tag.index + tag[0].length,
      };
      start = null;
    } else {
      if (start) invalid();
      if (attributes.endsWith('/')) yield { attributes: attrs(attributes), body: '', start: tag.index, end: tag.index + tag[0].length };
      else start = tag;
    }
  }
  if (start) invalid();
}

function element(xml, name) {
  return elements(xml, name).next().value;
}

export function matchesOfficePackage(data, kind) {
  const path = kind === 'docx' ? 'word/document.xml' : 'xl/workbook.xml';
  const type = kind === 'docx'
    ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'
    : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
  try {
    const getFile = unzip(data, 8192);
    const manifest = getFile('[Content_Types].xml');
    const declared = [...elements(manifest, 'Override')].some(({ attributes }) =>
      attributes.PartName === `/${path}` && attributes.ContentType === type);
    if (!declared) return false;
    const tag = xmlTags(getFile(path)).next().value;
    const root = tag?.[2].split(':').at(-1);
    return root === (kind === 'docx' ? 'document' : 'workbook') && tag[1] === '';
  } catch {
    return false;
  }
}

function cellText(value) {
  return decodeXml(value).replace(/_x([\da-f]{4})_/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
}

function richText(body) {
  const phonetic = [...elements(body, 'rPh')];
  const parts = [];
  let index = 0;
  for (const { start, body: value } of elements(body, 't')) {
    while (phonetic[index]?.end < start) index++;
    if (phonetic[index]?.start < start) continue;
    parts.push(cellText(value));
  }
  return parts.join('');
}

function relationshipPath(target) {
  if (!target) invalid();
  const path = posix.normalize(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  if (!path.startsWith('xl/') || path.includes('\\')) invalid();
  return path;
}

function columnNumber(column) {
  return [...column].reduce((number, letter) => number * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

export function readXlsx(data, { singleSheet = false } = {}) {
  const getFile = unzip(data);
  const book = getFile('xl/workbook.xml');
  const links = [...elements(getFile('xl/_rels/workbook.xml.rels'), 'Relationship')]
    .map(({ attributes }) => attributes).filter(({ TargetMode }) => TargetMode !== 'External');
  const sheets = [...elements(book, 'sheet')].map(({ attributes }) => attributes);
  if (singleSheet && sheets.length !== 1) invalid();
  const sheet = sheets.find(({ name }) => name === 'سجل الحضور') ?? sheets.find(({ state }) => !state || state === 'visible');
  const sheetReference = sheet && Object.entries(sheet).find(([key]) => key.endsWith(':id'))?.[1];
  const path = links.find(({ Id, Type }) => Id === sheetReference && Type?.endsWith('/worksheet'))?.Target;
  const stringsPath = links.find(({ Type }) => Type?.endsWith('/sharedStrings'))?.Target;
  const strings = stringsPath ? [...elements(getFile(relationshipPath(stringsPath)), 'si')].map(({ body }) => richText(body)) : [];
  const worksheet = element(getFile(relationshipPath(path)), 'sheetData');
  if (!worksheet) invalid();
  const records = [];
  let rowNumber = 0;
  for (const { attributes, body } of elements(worksheet.body, 'row')) {
    rowNumber = Number(attributes.r ?? rowNumber + 1);
    if (!Number.isSafeInteger(rowNumber) || rowNumber < 1 || rowNumber > 1_048_576) invalid();
    const cells = [];
    let index = -1;
    for (const cell of elements(body, 'c')) {
      const coordinate = cell.attributes.r?.match(/^([A-Z]{1,3})[1-9]\d*$/);
      index = coordinate ? columnNumber(coordinate[1]) : index + 1;
      if (index < 0 || index >= 16_384) invalid();
      if (index >= 128) continue;
      const type = cell.attributes.t;
      const value = element(cell.body, 'v')?.body ?? '';
      if (type === 'inlineStr') cells[index] = richText(cell.body);
      else if (type === 's') cells[index] = strings[Number(value)] ?? '';
      else if (value && (!type || type === 'n')) cells[index] = Number(value);
      else cells[index] = cellText(value);
    }
    if (cells.some((cell) => cell !== '' && cell != null)) records.push({ number: rowNumber, cells });
    if (records.length > importRowLimit + 1) invalid();
  }
  return { records, date1904: ['1', 'true'].includes(element(book, 'workbookPr')?.attributes.date1904) };
}

function readCsv(data) {
  const csv = new TextDecoder('utf-8', { fatal: true }).decode(data);
  if (csv.includes('\0')) invalid();
  const header = csv.split(/\r?\n/, 1)[0];
  const separator = header.includes('\t') ? '\t' : (header.includes(';') ? ';' : ',');
  const records = [];
  let cells = [];
  let value = '';
  let quoted = false;
  let number = 1;
  for (let index = 0; index <= csv.length; index++) {
    const character = csv[index];
    if (quoted && character === undefined) invalid();
    if (character === '"') {
      if (quoted && csv[index + 1] === '"') {
        value += '"';
        index++;
      } else if (quoted || value === '') quoted = !quoted;
      else invalid();
    } else if (!quoted && (character === separator || character === '\n' || character === '\r' || character === undefined)) {
      cells.push(value);
      value = '';
      if (character !== separator) {
        if (cells.some((cell) => cell.trim())) records.push({ number, cells });
        if (records.length > importRowLimit + 1) invalid();
        if (character === '\r' && csv[index + 1] === '\n') index++;
        cells = [];
        number++;
      }
    } else value += character;
  }
  return { records, date1904: false };
}

export function readAttendanceWorkbook(data) {
  return data.length >= 4 && data.readUInt32LE(0) === 0x04034b50 ? readXlsx(data) : readCsv(data);
}

function zip(parts) {
  const local = [];
  const central = [];
  let offset = 0;
  let centralSize = 0;
  for (const [path, content] of parts) {
    const name = Buffer.from(path);
    const data = Buffer.from(content);
    const compressed = deflateRawSync(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(8, 8);
    header.writeUInt16LE(33, 12);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50);
    directory.writeUInt16LE(20, 4);
    header.copy(directory, 6, 4, 30);
    directory.writeUInt32LE(offset, 42);
    offset += header.length + name.length + compressed.length;
    centralSize += directory.length + name.length;
    local.push(header, name, compressed);
    central.push(directory, name);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

function xml(value) {
  return String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/_x[\da-f]{4}_/gi, (match) => `_x005F_${match.slice(1)}`)
    .replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[character]));
}

function columnName(index) {
  let name = '';
  for (let number = index + 1; number > 0; number = Math.floor((number - 1) / 26)) {
    name = String.fromCharCode(65 + (number - 1) % 26) + name;
  }
  return name;
}

const columnFormatStyles = new Map([['datetime', 4], ['text', 5]]);
const styles = `<styleSheet xmlns="${main}">
  <numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy hh:mm:ss"/></numFmts>
  <fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Arial"/></font></fonts>
  <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF176651"/><bgColor indexed="64"/></patternFill></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="164" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function sheetXml({ columns, rows, total, filter = true }) {
  const lastColumn = columnName(columns.length - 1);
  const widths = columns.map((column, index) => {
    const { label, width, format } = column ?? {};
    const style = columnFormatStyles.get(format);
    return `<col min="${index + 1}" max="${index + 1}" width="${width ?? Math.max(15, (label?.length ?? 0) + 5)}" customWidth="1"${style ? ` style="${style}"` : ''}/>`;
  }).join('');
  const table = [columns.map((column) => column?.label), ...rows, ...(total ? [total] : [])];
  const sheetRows = table.map((row, rowIndex) => {
    const emphatic = rowIndex === 0 || (total && rowIndex === table.length - 1);
    const cells = row.map((value, index) => {
      if (value == null || value === '') return '';
      const coordinate = `${columnName(index)}${rowIndex + 1}`;
      const { money, format } = columns[index] ?? {};
      const style = emphatic ? (money && rowIndex ? 3 : 1) : (money ? 2 : columnFormatStyles.get(format) ?? 0);
      if (typeof value === 'number' && format !== 'text') return `<c r="${coordinate}" s="${style}"><v>${value}</v></c>`;
      return `<c r="${coordinate}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
    }).join('');
    return `<row r="${rowIndex + 1}"${emphatic ? ' ht="22" customHeight="1"' : ''}>${cells}</row>`;
  }).join('');
  const filterXml = filter ? `<autoFilter ref="A1:${lastColumn}${rows.length + 1}"/>` : '';
  return `<worksheet xmlns="${main}"><dimension ref="A1:${lastColumn}${table.length}"/>
    <sheetViews><sheetView rightToLeft="1" showGridLines="0" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>
    <sheetFormatPr defaultRowHeight="17"/><cols>${widths}</cols><sheetData>${sheetRows}</sheetData>${filterXml}</worksheet>`;
}

export function writeAttendanceWorkbook(sheets) {
  const overrides = sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('');
  const bookSheets = sheets.map(({ name }, index) => `<sheet name="${xml(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('');
  const relationships = sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="${office}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('');
  return zip([
    ['[Content_Types].xml', `<Types xmlns="${packageRoot}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${xlsxType.replace('.sheet', '.sheet.main+xml')}"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${overrides}</Types>`],
    ['_rels/.rels', `<Relationships xmlns="${packageRoot}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<workbook xmlns="${main}" xmlns:r="${office}"><bookViews><workbookView/></bookViews><sheets>${bookSheets}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="${packageRoot}/relationships">${relationships}<Relationship Id="styles" Type="${office}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', styles],
    ...sheets.map((sheet, index) => [`xl/worksheets/sheet${index + 1}.xml`, sheetXml(sheet)]),
  ].map(([path, body]) => [path, declaration + body]));
}
