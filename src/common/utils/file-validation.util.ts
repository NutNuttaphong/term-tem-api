import { BadRequestException } from '@nestjs/common';

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB

export interface DetectedFileType {
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';
  extension: '.pdf' | '.jpg' | '.png' | '.webp';
}

/**
 * Inspects binary magic bytes to prevent MIME/extension spoofing or executable uploads.
 */
export function detectAllowedFileType(buffer: Buffer): DetectedFileType | null {
  if (!buffer || buffer.length < 12) return null;

  // PDF: %PDF-
  if (
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return { mimeType: 'application/pdf', extension: '.pdf' };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: '.jpg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mimeType: 'image/png', extension: '.png' };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mimeType: 'image/webp', extension: '.webp' };
  }

  return null;
}

export function validateAttachmentBuffer(
  buffer: Buffer | undefined,
  size: number | undefined,
): DetectedFileType {
  if (!buffer || buffer.length === 0 || !size) {
    throw new BadRequestException('กรุณาเลือกไฟล์เอกสารที่ต้องการอัปโหลด');
  }
  if (buffer.length > MAX_ATTACHMENT_BYTES || size > MAX_ATTACHMENT_BYTES) {
    throw new BadRequestException('ขนาดไฟล์ต้องไม่เกิน 5 MB');
  }
  const detected = detectAllowedFileType(buffer);
  if (!detected) {
    throw new BadRequestException(
      'รองรับเฉพาะไฟล์ PDF, JPG, PNG และ WebP ที่ถูกต้องเท่านั้น',
    );
  }
  return detected;
}

export function sanitizeOriginalFilename(rawName: string | undefined): string {
  const base = (rawName || 'document')
    .replace(/[/\\]/g, '_')
    .replace(/[\r\n\t\0"<>|?*]/g, '')
    .trim();
  const safe = base.length > 0 ? base : 'document';
  return safe.length > 160 ? safe.slice(0, 160) : safe;
}
