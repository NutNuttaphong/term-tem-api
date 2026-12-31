import { BadRequestException } from '@nestjs/common';
import {
  detectAllowedFileType,
  MAX_ATTACHMENT_BYTES,
  sanitizeOriginalFilename,
  validateAttachmentBuffer,
} from './file-validation.util';

describe('file-validation.util', () => {
  it('detects PDF, JPEG, PNG, and WebP magic bytes accurately', () => {
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n', 'ascii');
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
    ]);
    const webp = Buffer.concat([
      Buffer.from('RIFF', 'ascii'),
      Buffer.from([0x24, 0, 0, 0]),
      Buffer.from('WEBP', 'ascii'),
      Buffer.from('VP8 ', 'ascii'),
    ]);

    expect(detectAllowedFileType(pdf)).toEqual({
      mimeType: 'application/pdf',
      extension: '.pdf',
    });
    expect(detectAllowedFileType(jpg)).toEqual({
      mimeType: 'image/jpeg',
      extension: '.jpg',
    });
    expect(detectAllowedFileType(png)).toEqual({
      mimeType: 'image/png',
      extension: '.png',
    });
    expect(detectAllowedFileType(webp)).toEqual({
      mimeType: 'image/webp',
      extension: '.webp',
    });
  });

  it('rejects spoofed executable or HTML payloads', () => {
    const html = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');
    const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0, 0, 0, 0x04, 0, 0, 0]);
    expect(detectAllowedFileType(html)).toBeNull();
    expect(() => validateAttachmentBuffer(html, html.length)).toThrow(
      BadRequestException,
    );
    expect(() => validateAttachmentBuffer(exe, exe.length)).toThrow(
      BadRequestException,
    );
  });

  it('rejects oversized files above 5 MB', () => {
    const oversized = Buffer.alloc(MAX_ATTACHMENT_BYTES + 1, 0x25);
    expect(() => validateAttachmentBuffer(oversized, oversized.length)).toThrow(
      BadRequestException,
    );
  });

  it('sanitizes path traversal and header injection characters in filenames', () => {
    expect(sanitizeOriginalFilename('../../evil\r\nname.pdf')).toBe(
      '.._.._evilname.pdf',
    );
    expect(sanitizeOriginalFilename('  ใบยินยอม_น้องภูมิ.pdf  ')).toBe(
      'ใบยินยอม_น้องภูมิ.pdf',
    );
  });
});
