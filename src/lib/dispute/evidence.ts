export interface EvidenceType {
  mime: string;
  extension: string;
}

const ascii = (bytes: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...bytes.subarray(start, end));

/**
 * Identifies an evidence file from its leading bytes. The type declared by the client is not
 * trusted, and SVG is rejected because it can carry scripts.
 */
export function detectEvidenceType(bytes: Uint8Array): EvidenceType | null {
  if (ascii(bytes, 0, 5) === '%PDF-') return { mime: 'application/pdf', extension: 'pdf' };
  if (ascii(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') return { mime: 'image/png', extension: 'png' };
  if (ascii(bytes, 0, 3) === '\xff\xd8\xff') return { mime: 'image/jpeg', extension: 'jpg' };
  if (/^GIF8[79]a$/.test(ascii(bytes, 0, 6))) return { mime: 'image/gif', extension: 'gif' };
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
    return { mime: 'image/webp', extension: 'webp' };
  }
  if (ascii(bytes, 4, 8) === 'ftyp') {
    const brand = ascii(bytes, 8, 12);
    if (brand === 'avif') return { mime: 'image/avif', extension: 'avif' };
    if (['heic', 'heix', 'mif1'].includes(brand)) return { mime: 'image/heic', extension: 'heic' };
  }
  return null;
}
