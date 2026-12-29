/** Reading the size and the pixels of pictures, as far as the export needs them to find colors and empty places. */

export interface PixelImage {
  width: number;
  height: number;
  /** Red, green, blue, alpha, row by row. */
  rgba: Uint8Array;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function u32(data: Uint8Array, at: number): number {
  return (
    (((data[at] ?? 0) << 24) |
      ((data[at + 1] ?? 0) << 16) |
      ((data[at + 2] ?? 0) << 8) |
      (data[at + 3] ?? 0)) >>>
    0
  );
}

function isPng(data: Uint8Array): boolean {
  return PNG_SIGNATURE.every((byte, index) => data[index] === byte);
}

/** Width and height in pixels, or `undefined` when the bytes are neither PNG nor JPEG. */
export function imageSize(
  data: Uint8Array,
): { type: 'png' | 'jpeg'; width: number; height: number } | undefined {
  if (isPng(data) && data.length >= 24) {
    return { type: 'png', width: u32(data, 16), height: u32(data, 20) };
  }
  if (data[0] !== 0xff || data[1] !== 0xd8) return undefined;
  let at = 2;
  while (at + 9 < data.length) {
    if (data[at] !== 0xff) return undefined;
    const marker = data[at + 1] ?? 0;
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    // A start of frame marker. C4, C8 and CC are in the same range and mean something else.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return {
        type: 'jpeg',
        height: ((data[at + 5] ?? 0) << 8) | (data[at + 6] ?? 0),
        width: ((data[at + 7] ?? 0) << 8) | (data[at + 8] ?? 0),
      };
    }
    at += 2 + (((data[at + 2] ?? 0) << 8) | (data[at + 3] ?? 0));
  }
  return undefined;
}

interface Huffman {
  /** How many codes have each length. */
  counts: Uint16Array;
  symbols: Uint16Array;
  /** For the next `QUICK_BITS` bits of the data: the symbol times 16 plus the length of its code, 0 for a longer code. */
  quick?: Uint16Array;
}

const QUICK_BITS = 9;

function huffman(lengths: Uint8Array): Huffman {
  const counts = new Uint16Array(16);
  for (const length of lengths) counts[length] = (counts[length] ?? 0) + 1;
  counts[0] = 0;
  const offsets = new Uint16Array(16);
  for (let i = 1; i < 15; i++) offsets[i + 1] = (offsets[i] ?? 0) + (counts[i] ?? 0);
  const symbols = new Uint16Array(lengths.length);
  lengths.forEach((length, symbol) => {
    if (length === 0) return;
    const place = offsets[length] ?? 0;
    symbols[place] = symbol;
    offsets[length] = place + 1;
  });
  return { counts, symbols };
}

/** Adds the table that finds a symbol in one step. Only worth it for the codes of the data itself. */
function withQuick(table: Huffman): Huffman {
  const quick = new Uint16Array(1 << QUICK_BITS);
  for (let pattern = 0; pattern < quick.length; pattern++) {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let bit = 1; bit <= QUICK_BITS; bit++) {
      code |= (pattern >> (bit - 1)) & 1;
      const count = table.counts[bit] ?? 0;
      if (code - count < first) {
        const symbol = table.symbols[index + (code - first)];
        if (symbol !== undefined) quick[pattern] = symbol * 16 + bit;
        break;
      }
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
  }
  return { ...table, quick };
}

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
  163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DISTANCE_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DISTANCE_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const FIXED_LITERALS = withQuick(
  huffman(
    Uint8Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)),
  ),
);
const FIXED_DISTANCES = withQuick(huffman(new Uint8Array(30).fill(5)));

/** Decompresses a zlib stream into exactly `size` bytes. `undefined` when it is damaged. */
export function inflate(data: Uint8Array, size: number): Uint8Array | undefined {
  const out = new Uint8Array(size);
  let length = 0;
  let at = 2; // the zlib header
  let hold = 0;
  let held = 0;

  const bits = (count: number): number => {
    while (held < count) {
      hold |= (data[at++] ?? 0) << held;
      held += 8;
    }
    const value = hold & ((1 << count) - 1);
    hold >>>= count;
    held -= count;
    return value;
  };
  const decode = (table: Huffman): number => {
    if (table.quick) {
      while (held < QUICK_BITS) {
        hold |= (data[at++] ?? 0) << held;
        held += 8;
      }
      const found = table.quick[hold & ((1 << QUICK_BITS) - 1)] ?? 0;
      if (found !== 0) {
        hold >>>= found & 15;
        held -= found & 15;
        return found >> 4;
      }
    }
    let code = 0;
    let first = 0;
    let index = 0;
    for (let bit = 1; bit <= 15; bit++) {
      if (held === 0) {
        hold = data[at++] ?? 0;
        held = 8;
      }
      code |= hold & 1;
      hold >>>= 1;
      held--;
      const count = table.counts[bit] ?? 0;
      if (code - count < first) return table.symbols[index + (code - first)] ?? -1;
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    return -1;
  };

  for (let last = false; !last;) {
    // Whole bytes that were read ahead do not count.
    if (at - (held >> 3) > data.length + 4) return undefined;
    last = bits(1) === 1;
    const type = bits(2);
    if (type === 3) return undefined;
    if (type === 0) {
      at -= held >> 3;
      hold = 0;
      held = 0;
      const count = (data[at] ?? 0) | ((data[at + 1] ?? 0) << 8);
      at += 4;
      if (length + count > size || at + count > data.length) return undefined;
      out.set(data.subarray(at, at + count), length);
      at += count;
      length += count;
      continue;
    }
    let literals = FIXED_LITERALS;
    let distances = FIXED_DISTANCES;
    if (type === 2) {
      const literalCount = bits(5) + 257;
      const distanceCount = bits(5) + 1;
      const codeCount = bits(4) + 4;
      const codeLengths = new Uint8Array(19);
      for (let i = 0; i < codeCount; i++) codeLengths[CODE_LENGTH_ORDER[i] ?? 0] = bits(3);
      const codes = huffman(codeLengths);
      const lengths = new Uint8Array(literalCount + distanceCount);
      for (let i = 0; i < lengths.length;) {
        const symbol = decode(codes);
        if (symbol < 0) return undefined;
        if (symbol < 16) {
          lengths[i++] = symbol;
          continue;
        }
        const value = symbol === 16 ? (lengths[i - 1] ?? 0) : 0;
        const repeat = symbol === 16 ? 3 + bits(2) : symbol === 17 ? 3 + bits(3) : 11 + bits(7);
        lengths.fill(value, i, i + repeat);
        i += repeat;
      }
      literals = withQuick(huffman(lengths.subarray(0, literalCount)));
      distances = withQuick(huffman(lengths.subarray(literalCount)));
    }
    for (;;) {
      const symbol = decode(literals);
      if (symbol < 0) return undefined;
      if (symbol === 256) break;
      if (symbol < 256) {
        if (length >= size) return undefined;
        out[length++] = symbol;
        continue;
      }
      const count = (LENGTH_BASE[symbol - 257] ?? 0) + bits(LENGTH_EXTRA[symbol - 257] ?? 0);
      const code = decode(distances);
      if (code < 0) return undefined;
      const distance = (DISTANCE_BASE[code] ?? 0) + bits(DISTANCE_EXTRA[code] ?? 0);
      if (distance > length || length + count > size) return undefined;
      const end = length + count;
      if (count < 24)
        while (length < end) {
          out[length] = out[length - distance] ?? 0;
          length++;
        }
      else if (distance === 1) out.fill(out[length - 1] ?? 0, length, end);
      else {
        // The copy can overlap its source, so each step takes what is there and the next one can take more.
        const start = length - distance;
        while (length < end) {
          const step = Math.min(length - start, end - length);
          out.copyWithin(length, start, start + step);
          length += step;
        }
      }
      length = end;
    }
  }
  return length === size ? out : undefined;
}

const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Undoes the filter of the row at `row`, with one loop for each filter. */
function unfilter(
  raw: Uint8Array,
  filter: number,
  row: number,
  stride: number,
  channels: number,
  above: boolean,
): void {
  const end = row + stride;
  const up = stride + 1;
  if (filter === 1) {
    for (let at = row + channels; at < end; at++) {
      raw[at] = (raw[at] ?? 0) + (raw[at - channels] ?? 0);
    }
  } else if (filter === 2) {
    if (!above) return;
    for (let at = row; at < end; at++) raw[at] = (raw[at] ?? 0) + (raw[at - up] ?? 0);
  } else if (filter === 3) {
    for (let at = row; at < end; at++) {
      const left = at >= row + channels ? (raw[at - channels] ?? 0) : 0;
      const over = above ? (raw[at - up] ?? 0) : 0;
      raw[at] = (raw[at] ?? 0) + ((left + over) >> 1);
    }
  } else if (filter === 4) {
    for (let at = row; at < end; at++) {
      const inside = at >= row + channels;
      const left = inside ? (raw[at - channels] ?? 0) : 0;
      const over = above ? (raw[at - up] ?? 0) : 0;
      const corner = inside && above ? (raw[at - up - channels] ?? 0) : 0;
      const toLeft = Math.abs(over - corner);
      const toUp = Math.abs(left - corner);
      const toCorner = Math.abs(left + over - 2 * corner);
      raw[at] =
        (raw[at] ?? 0) +
        (toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? over : corner);
    }
  }
}

/** The pixels of a PNG with 8 bits a channel, as rasterizers write it. `undefined` for any other picture. */
export function decodePng(data: Uint8Array): PixelImage | undefined {
  if (!isPng(data)) return undefined;
  const width = u32(data, 16);
  const height = u32(data, 20);
  const colorType = data[25] ?? 0;
  const channels = CHANNELS[colorType];
  if (data[24] !== 8 || data[28] !== 0 || channels === undefined) return undefined;
  if (width === 0 || height === 0 || width * height > 1 << 26) return undefined;

  const parts: Uint8Array[] = [];
  let palette: Uint8Array | undefined;
  let transparency: Uint8Array | undefined;
  for (let at = 8; at + 12 <= data.length;) {
    const length = u32(data, at);
    const type = String.fromCharCode(...data.subarray(at + 4, at + 8));
    const body = data.subarray(at + 8, at + 8 + length);
    if (type === 'IDAT') parts.push(body);
    else if (type === 'PLTE') palette = body;
    else if (type === 'tRNS') transparency = body;
    else if (type === 'IEND') break;
    at += 12 + length;
  }
  const packed = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let place = 0;
  for (const part of parts) {
    packed.set(part, place);
    place += part.length;
  }
  const stride = width * channels;
  const raw = inflate(packed, (stride + 1) * height);
  if (raw === undefined) return undefined;

  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1) + 1;
    unfilter(raw, raw[row - 1] ?? 0, row, stride, channels, y > 0);
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0, to = 0; y < height; y++) {
    let from = y * (stride + 1) + 1;
    if (channels === 4) {
      rgba.set(raw.subarray(from, from + stride), to);
      to += stride;
      continue;
    }
    if (channels === 3) {
      for (const end = to + width * 4; to < end; from += 3, to += 4) {
        rgba[to] = raw[from] ?? 0;
        rgba[to + 1] = raw[from + 1] ?? 0;
        rgba[to + 2] = raw[from + 2] ?? 0;
        rgba[to + 3] = 255;
      }
      continue;
    }
    for (let x = 0; x < width; x++, from += channels, to += 4) {
      const first = raw[from] ?? 0;
      let red = first;
      let green = first;
      let blue = first;
      let alpha = 255;
      if (colorType === 3) {
        red = palette?.[first * 3] ?? 0;
        green = palette?.[first * 3 + 1] ?? 0;
        blue = palette?.[first * 3 + 2] ?? 0;
        alpha = transparency?.[first] ?? 255;
      } else if (channels === 2) alpha = raw[from + 1] ?? 255;
      rgba[to] = red;
      rgba[to + 1] = green;
      rgba[to + 2] = blue;
      rgba[to + 3] = alpha;
    }
  }
  return { width, height, rgba };
}
