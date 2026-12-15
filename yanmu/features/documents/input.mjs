import { matchesOfficePackage, xlsxType } from '../../formats/workbook.mjs';
import { DomainError, expiryStatus, riyadhDay } from '../../shared/domain.mjs';
import { documentFilename, requireVersionNumber } from '../../files/storage.mjs';
import { input, requireBody, validation } from '../../shared/input.mjs';
import { maxAttachmentBase64Length, maxAttachmentBytes, maxAttachmentMiB } from '../../shared/attachment-limits.mjs';

export const officeFileOptions = {
  message: 'اختر ملف PDF أو JPG أو PNG أو Word (DOCX) أو Excel (XLSX) سليمًا يطابق امتداده.',
  formats: new Map([
    ['docx', {
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      validate: (data) => matchesOfficePackage(data, 'docx'),
    }],
    ['xlsx', { mimeType: xlsxType, validate: (data) => matchesOfficePackage(data, 'xlsx') }],
  ]),
};

const typesByExtension = new Map([['pdf', 'application/pdf'], ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg']]);
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');

export function readDocument(payload, prior, deadlineKey) {
  requireBody(payload);
  const errors = {};
  const read = input(payload, prior, errors);
  const issueDate = read('issue_date', { max: 10, digits: true });
  const deadline = read(deadlineKey, { max: 10, digits: true });
  const today = riyadhDay();
  for (const [key, date] of [['issue_date', issueDate], [deadlineKey, deadline]]) {
    if (date && expiryStatus(date, today).state === 'missing') errors[key] = 'أدخل تاريخًا صحيحًا.';
  }
  if (deadlineKey === 'expiry_date' && issueDate && deadline && !errors.issue_date && !errors.expiry_date && deadline < issueDate) {
    errors.expiry_date = 'يجب أن يوافق تاريخ الانتهاء تاريخ الإصدار أو يأتي بعده.';
  }
  const archived = Object.hasOwn(payload, 'archived') ? payload.archived : Boolean(prior?.archived);
  if (typeof archived !== 'boolean') errors.archived = 'اختر حالة أرشفة صحيحة.';
  const record = {
    category: read('category', { required: true, max: 100 }),
    name: read('name', { required: true }),
    authority: read('authority'),
    reference_number: read('reference_number', { max: 120, digits: true }),
    issue_date: issueDate,
    [deadlineKey]: deadline,
    notes: read('notes', { max: 4000 }),
    archived: Number(archived)
  };
  if (Object.keys(errors).length) throw validation(errors);
  return record;
}

function matchesFileType(data, mimeType) {
  if (mimeType === 'application/pdf') {
    return /^%PDF-(?:1\.[0-9]|2\.0)[\r\n]/.test(data.toString('ascii', 0, 10)) &&
      /%%EOF\s*$/.test(data.toString('ascii', Math.max(0, data.length - 1024)));
  }
  if (mimeType === 'image/png') {
    return data.length >= 45 && data.subarray(0, 8).equals(pngSignature) &&
      data.readUInt32BE(8) === 13 && data.toString('ascii', 12, 16) === 'IHDR' && data.subarray(-12).equals(pngEnd);
  }
  return data.length > 5 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff &&
    data.at(-2) === 0xff && data.at(-1) === 0xd9;
}

export function readDocumentFile(file, documentTitle, versionNumber, extra = {}) {
  if (file == null) return null;
  if (versionNumber !== undefined) requireVersionNumber(versionNumber);
  const badFile = extra.message ?? 'اختر ملف PDF أو JPG أو PNG سليمًا يطابق امتداده.';
  if (typeof file !== 'object' || typeof file.name !== 'string' || typeof file.data !== 'string' ||
      (file.mime != null && typeof file.mime !== 'string')) throw validation({ file: badFile });
  const filename = file.name.trim();
  const extension = /\.([a-z]+)$/i.exec(filename)?.[1].toLowerCase();
  const format = extra.formats?.get(extension);
  const mimeType = typesByExtension.get(extension) ?? format?.mimeType;
  const declaredMime = file.mime?.trim().toLowerCase().replace(/^image\/jpg$/, 'image/jpeg');
  const illegalName = /[\x00-\x1f\x7f/\\\u202a-\u202e\u2066-\u2069]/u;
  if (filename.length > 200 || illegalName.test(filename) || !mimeType || (declaredMime && declaredMime !== mimeType)) {
    throw validation({ file: badFile });
  }
  const tooLarge = `الحد الأقصى لحجم المرفق ${maxAttachmentMiB} ميغابايت.`;
  if (file.data.length > maxAttachmentBase64Length) throw validation({ file: tooLarge }, 413);
  if (file.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(file.data)) throw validation({ file: badFile });
  const data = Buffer.from(file.data, 'base64');
  if (data.length > maxAttachmentBytes) throw validation({ file: tooLarge }, 413);
  if (!data.length || data.toString('base64') !== file.data ||
      !(format ? format.validate(data) : matchesFileType(data, mimeType))) {
    throw validation({ file: badFile });
  }
  const attachmentName = documentTitle === undefined ? filename : documentFilename(documentTitle, mimeType);
  return { filename: attachmentName, original_filename: filename, mime_type: mimeType, size: data.length, data, version_number: versionNumber };
}

export function dateAfter(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function deadlineStatus(value, today) {
  const status = expiryStatus(value, today);
  if (status.state === 'expired') return { ...status, label: `متأخر منذ ${-status.days} يوم` };
  if (status.state === 'today') return { ...status, label: 'مستحق اليوم' };
  return status;
}
