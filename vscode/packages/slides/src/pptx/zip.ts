/** A ZIP archive with stored entries. The large parts of a presentation are pictures, which are compressed already. */

import { utf8 } from './xml';

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Date and time as ZIP keeps them, in UTC so that a file does not depend on the machine's time zone. */
function dosTime(date: Date): { date: number; time: number } {
  const year = Math.min(Math.max(date.getUTCFullYear(), 1980), 2107);
  return {
    date: ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate(),
    time: (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1),
  };
}

const LOCAL_HEADER = 30;
const CENTRAL_HEADER = 46;
const END_RECORD = 22;

export function zip(entries: readonly ZipEntry[], modified: Date): Uint8Array {
  const files = entries.map(({ name, data }) => ({ name: utf8(name), data, crc: crc32(data) }));
  let size = END_RECORD;
  for (const file of files) {
    size += LOCAL_HEADER + CENTRAL_HEADER + 2 * file.name.length + file.data.length;
  }
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  const stamp = dosTime(modified);
  let at = 0;
  const u16 = (value: number) => {
    view.setUint16(at, value, true);
    at += 2;
  };
  const u32 = (value: number) => {
    view.setUint32(at, value, true);
    at += 4;
  };
  const bytes = (data: Uint8Array) => {
    out.set(data, at);
    at += data.length;
  };
  /** The fields that the local and the central header share. */
  const common = (file: (typeof files)[number]) => {
    u16(20); // version that can read it
    u16(0x800); // names are UTF-8
    u16(0); // stored
    u16(stamp.time);
    u16(stamp.date);
    u32(file.crc);
    u32(file.data.length);
    u32(file.data.length);
    u16(file.name.length);
    u16(0); // extra field
  };

  const offsets: number[] = [];
  for (const file of files) {
    offsets.push(at);
    u32(0x04034b50);
    common(file);
    bytes(file.name);
    bytes(file.data);
  }
  const central = at;
  files.forEach((file, index) => {
    u32(0x02014b50);
    u16(20);
    common(file);
    u16(0); // comment
    u16(0); // disk
    u16(0); // internal attributes
    u32(0); // external attributes
    u32(offsets[index] ?? 0);
    bytes(file.name);
  });
  const centralSize = at - central;
  u32(0x06054b50);
  u16(0);
  u16(0);
  u16(files.length);
  u16(files.length);
  u32(centralSize);
  u32(central);
  u16(0);
  return out;
}
