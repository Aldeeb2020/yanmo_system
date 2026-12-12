const signature = Buffer.from('d0cf11e0a1b11ae1', 'hex');
const free = 0xffffffff;
const end = 0xfffffffe;
const fatSector = 0xfffffffd;
const difatSector = 0xfffffffc;
const byteLimit = 24 * 1024 * 1024;
const rowLimit = 10_001;
const cellLimit = 200_000;

function invalid() {
  throw new Error('Invalid or unsupported XLS workbook');
}

export function isBiometricXls(data) {
  return Buffer.isBuffer(data) && data.subarray(0, signature.length).equals(signature);
}

function readChain(start, readSector, next, sectorSize, size) {
  if (size === 0) return Buffer.alloc(0);
  const expected = size == null ? null : Math.ceil(size / sectorSize);
  const seen = new Set();
  const parts = [];
  let sector = start;
  while (sector !== end) {
    if (seen.has(sector) || (expected != null && parts.length >= expected)) invalid();
    seen.add(sector);
    parts.push(readSector(sector));
    sector = next(sector);
  }
  if (expected != null && parts.length !== expected) invalid();
  return Buffer.concat(parts).subarray(0, size);
}

function directoryEntry(directory, index, version) {
  if (index >= directory.length / 128) invalid();
  const entry = directory.subarray(index * 128, (index + 1) * 128);
  const length = entry.readUInt16LE(64);
  if (length < 2 || length > 64 || length % 2 || entry.readUInt16LE(length - 2)) invalid();
  const size = version === 4 ? Number(entry.readBigUInt64LE(120)) : entry.readUInt32LE(120);
  return {
    name: entry.toString('utf16le', 0, length - 2),
    kind: entry[66], left: entry.readUInt32LE(68), right: entry.readUInt32LE(72),
    child: entry.readUInt32LE(76), start: entry.readUInt32LE(116), size,
  };
}

function workbookStream(data) {
  if (!isBiometricXls(data) || data.length < 1024 || data.length > byteLimit) invalid();
  const version = data.readUInt16LE(26);
  const shift = data.readUInt16LE(30);
  if (!((version === 3 && shift === 9) || (version === 4 && shift === 12)) ||
      data.readUInt16LE(28) !== 0xfffe || data.readUInt16LE(32) !== 6 || data.readUInt32LE(56) !== 4096) invalid();
  const sectorSize = 2 ** shift;
  const sectorCount = data.length / sectorSize - 1;
  if (!Number.isInteger(sectorCount) || sectorCount < 1) invalid();
  const readSector = (id) => {
    if (id >= sectorCount) invalid();
    return data.subarray((id + 1) * sectorSize, (id + 2) * sectorSize);
  };
  const fatCount = data.readUInt32LE(44);
  const difatCount = data.readUInt32LE(72);
  const miniFatCount = data.readUInt32LE(64);
  if (!fatCount || fatCount + difatCount + miniFatCount > sectorCount) invalid();
  const fats = [];
  const difats = new Set();
  const addFat = (id) => {
    if (id === free) return;
    if (id >= sectorCount || fats.length >= fatCount) invalid();
    fats.push(id);
  };
  for (let offset = 76; offset < 512; offset += 4) addFat(data.readUInt32LE(offset));
  let nextDifat = data.readUInt32LE(68);
  for (let index = 0; index < difatCount; index++) {
    if (difats.has(nextDifat)) invalid();
    difats.add(nextDifat);
    const sector = readSector(nextDifat);
    for (let offset = 0; offset < sectorSize - 4; offset += 4) addFat(sector.readUInt32LE(offset));
    nextDifat = sector.readUInt32LE(sectorSize - 4);
  }
  if (fats.length !== fatCount || new Set(fats).size !== fatCount ||
      (difatCount && nextDifat !== end)) invalid();
  const fat = Buffer.concat(fats.map(readSector));
  if (fat.length / 4 < sectorCount) invalid();
  const next = (sector) => fat.readUInt32LE(sector * 4);
  if (fats.some((id) => next(id) !== fatSector) || [...difats].some((id) => next(id) !== difatSector)) invalid();

  const directoryCount = version === 4 ? data.readUInt32LE(40) : null;
  if (directoryCount != null && (!directoryCount || directoryCount > sectorCount)) invalid();
  const directory = readChain(data.readUInt32LE(48), readSector, next, sectorSize,
    directoryCount == null ? undefined : directoryCount * sectorSize);
  const root = directoryEntry(directory, 0, version);
  if (root.kind !== 5) invalid();
  const children = [root.child];
  const seen = new Set([0]);
  let workbook;
  while (children.length) {
    const id = children.pop();
    if (id === free) continue;
    if (seen.has(id)) invalid();
    seen.add(id);
    const entry = directoryEntry(directory, id, version);
    children.push(entry.left, entry.right);
    if (entry.kind === 2 && /^(workbook|book)$/i.test(entry.name)) {
      if (workbook) invalid();
      workbook = entry;
    }
  }
  if (!workbook || !workbook.size || workbook.size > data.length) invalid();
  if (workbook.size >= 4096) return readChain(workbook.start, readSector, next, sectorSize, workbook.size);
  if (!miniFatCount || !root.size || root.size > data.length) invalid();
  const miniFat = readChain(data.readUInt32LE(60), readSector, next, sectorSize, miniFatCount * sectorSize);
  const miniStream = readChain(root.start, readSector, next, sectorSize, root.size);
  const readMini = (id) => {
    if (id >= miniFat.length / 4 || id >= Math.floor(miniStream.length / 64)) invalid();
    return miniStream.subarray(id * 64, (id + 1) * 64);
  };
  return readChain(workbook.start, readMini, (id) => miniFat.readUInt32LE(id * 4), 64, workbook.size);
}

function* biffRecords(workbook, start, kind) {
  let offset = start;
  if (offset + 8 > workbook.length || workbook.readUInt16LE(offset) !== 0x0809 ||
      workbook.readUInt16LE(offset + 4) !== 0x0600 || workbook.readUInt16LE(offset + 6) !== kind) invalid();
  while (offset + 4 <= workbook.length) {
    const type = workbook.readUInt16LE(offset);
    const length = workbook.readUInt16LE(offset + 2);
    const next = offset + 4 + length;
    if (length > 8224 || next > workbook.length || type === 0x002f ||
        (type === 0x0809 && (offset !== start || length < 4))) invalid();
    if (type === 0x000a) {
      if (length !== 0) invalid();
      return;
    }
    yield { type, body: workbook.subarray(offset + 4, next) };
    offset = next;
  }
  invalid();
}

class StringRecord {
  constructor(parts) {
    this.parts = parts;
    this.index = 0;
    this.offset = 0;
  }

  current() { return this.parts[this.index]; }

  advance() {
    this.index++;
    this.offset = 0;
    if (!this.current()?.length) invalid();
  }

  take(length, collect = true) {
    const values = [];
    while (length > 0) {
      if (this.offset === this.current().length) this.advance();
      const size = Math.min(length, this.current().length - this.offset);
      if (collect) values.push(this.current().subarray(this.offset, this.offset + size));
      this.offset += size;
      length -= size;
    }
    return values.length === 1 ? values[0] : Buffer.concat(values);
  }

  text() {
    let remaining = this.take(2).readUInt16LE();
    const options = this.take(1)[0];
    if (remaining > 32_767 || options & ~0x0d) invalid();
    const richRuns = options & 8 ? this.take(2).readUInt16LE() : 0;
    const extraBytes = options & 4 ? this.take(4).readUInt32LE() : 0;
    let wide = Boolean(options & 1);
    const runs = [];
    while (remaining > 0) {
      if (this.offset === this.current().length) {
        this.advance();
        const mode = this.take(1)[0];
        if (mode > 1) invalid();
        wide = Boolean(mode);
      }
      const width = wide ? 2 : 1;
      const words = Math.min(remaining, Math.floor((this.current().length - this.offset) / width));
      if (!words) invalid();
      runs.push(this.take(words * width).toString(wide ? 'utf16le' : 'latin1'));
      remaining -= words;
    }
    this.take(4 * richRuns + extraBytes, false);
    return runs.join('');
  }
}

function sharedStrings(parts) {
  if (!parts) return [];
  const source = new StringRecord(parts);
  const total = source.take(4).readUInt32LE();
  const unique = source.take(4).readUInt32LE();
  if (unique > total || unique > cellLimit) invalid();
  return Array.from({ length: unique }, () => source.text());
}

function rkNumber(value) {
  let result;
  if (value & 2) result = value >> 2;
  else {
    const bytes = Buffer.alloc(8);
    bytes.writeUInt32LE((value & 0xfffffffc) >>> 0, 4);
    result = bytes.readDoubleLE();
  }
  return value & 1 ? result / 100 : result;
}

function readSheet(workbook, start, strings) {
  const rows = new Map();
  let cellCount = 0;
  function setCell(body, column, value) {
    if (++cellCount > cellLimit || column >= 256 ||
        (typeof value === 'number' && !Number.isFinite(value))) invalid();
    const number = body.readUInt16LE() + 1;
    let row = rows.get(number);
    if (!row) {
      if (rows.size >= rowLimit) invalid();
      row = { number, cells: [] };
      rows.set(number, row);
    }
    if (Object.hasOwn(row.cells, column)) invalid();
    row.cells[column] = value;
  }
  for (const { type, body } of biffRecords(workbook, start, 0x0010)) {
    if (type === 0x00fd) {
      if (body.length !== 10) invalid();
      const string = strings[body.readUInt32LE(6)];
      if (string === undefined) invalid();
      setCell(body, body.readUInt16LE(2), string);
    } else if (type === 0x0203 || type === 0x027e) {
      if (body.length !== (type === 0x0203 ? 14 : 10)) invalid();
      const value = type === 0x0203 ? body.readDoubleLE(6) : rkNumber(body.readUInt32LE(6));
      setCell(body, body.readUInt16LE(2), value);
    } else if (type === 0x00bd) {
      if (body.length < 12 || (body.length - 6) % 6) invalid();
      const first = body.readUInt16LE(2);
      const count = (body.length - 6) / 6;
      if (body.readUInt16LE(body.length - 2) !== first + count - 1) invalid();
      for (let i = 0; i < count; i++) setCell(body, first + i, rkNumber(body.readUInt32LE(6 + 6 * i)));
    } else if (type === 0x0204) {
      if (body.length < 9) invalid();
      setCell(body, body.readUInt16LE(2), new StringRecord([body.subarray(6)]).text());
    } else if (type === 0x0006) {
      invalid(); // The raw device export must contain actual punches rather than calculated cells.
    }
  }
  return [...rows.values()].sort((a, b) => a.number - b.number);
}

function biometricHeader({ cells }) {
  const headers = cells.filter((cell) => typeof cell === 'string')
    .map((cell) => cell.normalize('NFKC').toLowerCase().trim().replace(/[_/\s]+/g, ' '));
  return headers.some((header) => /^(التاريخ\s*و\s*الوقت|date (and )?time|datetime|checktime|punch time|timestamp)$/u.test(header)) ||
    (headers.includes('date') && headers.includes('time'));
}

export function readBiometricXls(data) {
  const workbook = workbookStream(data);
  const sheets = [];
  let sst;
  let inStringTable = false;
  let date1904 = false;
  for (const { type, body } of biffRecords(workbook, 0, 0x0005)) {
    if (type === 0x00fc) {
      if (sst) invalid();
      sst = [body];
      inStringTable = true;
      continue;
    }
    if (type === 0x003c && inStringTable) {
      sst.push(body);
      continue;
    }
    inStringTable = false;
    if (type === 0x0085 && body[4] === 0 && body[5] === 0) {
      if (body.length < 8 || !body[6] || body[6] > 31 || body[7] > 1 ||
          body.length !== 8 + body[6] * (body[7] ? 2 : 1) || sheets.length >= 64) invalid();
      sheets.push({ start: body.readUInt32LE(), name: body.toString(body[7] ? 'utf16le' : 'latin1', 8) });
    }
    if (type === 0x0022) {
      if (body.length !== 2 || body.readUInt16LE() > 1) invalid();
      date1904 = Boolean(body.readUInt16LE());
    }
  }
  if (!sheets.length) invalid();
  const strings = sharedStrings(sst);
  const named = sheets.find(({ name }) => /^att\s*log$/i.test(name.trim()));
  if (named || sheets.length === 1) {
    return { records: readSheet(workbook, (named ?? sheets[0]).start, strings), date1904 };
  }
  let records;
  for (const { start } of sheets) {
    const rows = readSheet(workbook, start, strings);
    if (!rows.slice(0, 5).some(biometricHeader)) continue;
    if (records) invalid();
    records = rows;
  }
  if (!records) invalid();
  return { records, date1904 };
}
