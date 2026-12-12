export const maxAttachmentMiB = 30;
export const maxAttachmentBytes = maxAttachmentMiB * 1024 * 1024;
export const maxAttachmentBase64Length = Math.ceil(maxAttachmentBytes / 3) * 4;
