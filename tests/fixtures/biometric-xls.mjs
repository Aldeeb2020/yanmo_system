const sectorSize = 512;
const unused = 0xffffffff;
const chainEnd = 0xfffffffe;

function record(code, payload = Buffer.alloc(0)) {
  const header = Buffer.alloc(4);
  header.writeUInt16LE(code);
  header.writeUInt16LE(payload.length, 2);
  return Buffer.concat([header, payload]);
}

function begin(type) {
  const content = Buffer.alloc(16);
  content.writeUInt16LE(0x0600);
  content.writeUInt16LE(type, 2);
  return record(0x0809, content);
}

function directoryEntry(name, type, start, bytes, child = unused) {
  const entry = Buffer.alloc(128);
  const encoded = Buffer.from(`${name}\0`, 'utf16le');
  encoded.copy(entry);
  entry.writeUInt16LE(encoded.length, 64);
  entry[66] = type;
  entry[67] = 1;
  entry.writeUInt32LE(unused, 68);
  entry.writeUInt32LE(unused, 72);
  entry.writeUInt32LE(child, 76);
  entry.writeUInt32LE(start, 116);
  entry.writeUInt32LE(bytes, 120);
  return entry;
}

export function biometricXls(rows, columns) {
  const cells = [columns, ...rows];
  const strings = new Map();
  let occurrences = 0;
  const numbers = cells.flatMap((line, row) => line.flatMap((value, column) => {
    if (value === null || value === undefined) return [];
    const string = typeof value === 'string';
    const cell = Buffer.alloc(string ? 10 : 14);
    cell.writeUInt16LE(row);
    cell.writeUInt16LE(column, 2);
    if (string) {
      if (!strings.has(value)) strings.set(value, strings.size);
      cell.writeUInt32LE(strings.get(value), 6);
      occurrences++;
    } else cell.writeDoubleLE(value, 6);
    return record(string ? 0x00fd : 0x0203, cell);
  }));
  const count = Buffer.alloc(8);
  count.writeUInt32LE(occurrences);
  count.writeUInt32LE(strings.size, 4);
  const stringEntries = [...strings.keys()].map((value) => {
    const header = Buffer.alloc(3);
    header.writeUInt16LE(value.length);
    header[2] = 1;
    return Buffer.concat([header, Buffer.from(value, 'utf16le')]);
  });
  const sharedStrings = record(0x00fc, Buffer.concat([count, ...stringEntries]));
  const globalsStart = begin(0x0005);
  const end = record(0x000a);
  const sheetName = 'Sheet 1';
  const sheet = Buffer.alloc(8 + sheetName.length);
  sheet[6] = sheetName.length;
  sheet.write(sheetName, 8, 'latin1');
  sheet.writeUInt32LE(globalsStart.length + 4 + sheet.length + sharedStrings.length + end.length);
  const dimensions = Buffer.alloc(14);
  dimensions.writeUInt32LE(cells.length, 4);
  dimensions.writeUInt16LE(Math.max(...cells.map((row) => row.length)), 10);
  const content = Buffer.concat([globalsStart, record(0x0085, sheet), sharedStrings, end,
    begin(0x0010), record(0x0200, dimensions), ...numbers, end]);

  const streamSize = Math.max(4096, Math.ceil(content.length / sectorSize) * sectorSize);
  const data = Buffer.alloc(3 * sectorSize + streamSize);
  Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(data);
  data.writeUInt16LE(0x003e, 24);
  data.writeUInt16LE(3, 26);
  data.writeUInt16LE(0xfffe, 28);
  data.writeUInt16LE(9, 30);
  data.writeUInt16LE(6, 32);
  data.writeUInt32LE(1, 44);
  data.writeUInt32LE(1, 48);
  data.writeUInt32LE(4096, 56);
  data.writeUInt32LE(chainEnd, 60);
  data.writeUInt32LE(chainEnd, 68);
  data.fill(0xff, 76, 2 * sectorSize);
  data.writeUInt32LE(0, 76);
  data.writeUInt32LE(0xfffffffd, sectorSize);
  data.writeUInt32LE(chainEnd, sectorSize + 4);
  const last = 1 + streamSize / sectorSize;
  for (let sector = 2; sector <= last; sector++) {
    data.writeUInt32LE(sector === last ? chainEnd : sector + 1, sectorSize + sector * 4);
  }
  directoryEntry('Root Entry', 5, chainEnd, 0, 1).copy(data, 2 * sectorSize);
  directoryEntry('Workbook', 2, 2, streamSize).copy(data, 2 * sectorSize + 128);
  content.copy(data, 3 * sectorSize);
  return data;
}
