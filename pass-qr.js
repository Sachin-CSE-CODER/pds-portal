// =====================================================================
// Zero-CDN Spec-Compliant QR Code Generator (ISO/IEC 18004)
// Byte Mode, EC Level L, Versions 1–4 (up to 78 bytes payload).
// Privacy Rule: Used strictly to encode verifiable Booking ID ONLY.
// =====================================================================

(function (global) {
  // Version specs for EC Level L (single block)
  const VERSIONS = [
    null,
    { size: 21, dataBytes: 19, ecBytes: 7,  align: [] },
    { size: 25, dataBytes: 34, ecBytes: 10, align: [6, 18] },
    { size: 29, dataBytes: 55, ecBytes: 15, align: [6, 22] },
    { size: 33, dataBytes: 80, ecBytes: 20, align: [6, 26] }
  ];

  // GF(256) exp/log tables with primitive polynomial 0x11d
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(deg) {
    let poly = [1];
    for (let i = 0; i < deg; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const rem = new Uint8Array(data.length + ecLen);
    rem.set(data, 0);
    for (let i = 0; i < data.length; i++) {
      const coef = rem[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          rem[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return rem.slice(data.length);
  }

  function toUtf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return Array.from(new TextEncoder().encode(String(str)));
    }
    const out = [];
    for (let i = 0; i < str.length; i++) out.push(str.charCodeAt(i) & 0xff);
    return out;
  }

  function encodeBytes(text) {
    const bytes = toUtf8Bytes(text);
    let ver = 0;
    for (let v = 1; v <= 4; v++) {
      // Byte mode header = 4 bits mode + 8 bits len (for v1..v9) + 4 bits terminator = 16 bits = 2 bytes
      if (bytes.length + 2 <= VERSIONS[v].dataBytes) {
        ver = v;
        break;
      }
    }
    if (!ver) throw new Error('QR payload too long for Version 4-L');
    const spec = VERSIONS[ver];

    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };
    pushBits(0b0100, 4);        // Byte mode
    pushBits(bytes.length, 8);  // Character count
    bytes.forEach(b => pushBits(b, 8));

    const maxDataBits = spec.dataBytes * 8;
    const termLen = Math.min(4, maxDataBits - bits.length);
    pushBits(0, termLen);
    while (bits.length % 8 !== 0) bits.push(0);

    const data = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      data.push(byte);
    }
    const pads = [0xec, 0x11];
    let padIdx = 0;
    while (data.length < spec.dataBytes) {
      data.push(pads[padIdx++ % 2]);
    }

    const ec = Array.from(rsRemainder(Uint8Array.from(data), spec.ecBytes));
    return { ver, spec, codewords: data.concat(ec) };
  }

  function formatBits(mask) {
    // EC level L = 01
    const data = (0b01 << 3) | mask;
    let rem = data << 10;
    const poly = 0x537;
    for (let i = 14; i >= 10; i--) {
      if ((rem >> i) & 1) rem ^= (poly << (i - 10));
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function buildMatrix(text) {
    const { ver, spec, codewords } = encodeBytes(text);
    const n = spec.size;
    const mod = Array.from({ length: n }, () => new Int8Array(n).fill(-1)); // -1 = unset
    const isFunc = Array.from({ length: n }, () => new Uint8Array(n));

    const setFunc = (r, c, val) => {
      if (r >= 0 && r < n && c >= 0 && c < n) {
        mod[r][c] = val ? 1 : 0;
        isFunc[r][c] = 1;
      }
    };

    const drawFinder = (top, left) => {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const rr = top + r, cc = left + c;
          if (rr < 0 || rr >= n || cc < 0 || cc >= n) continue;
          const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
          const isDark = inOuter && (
            r === 0 || r === 6 || c === 0 || c === 6 ||
            (r >= 2 && r <= 4 && c >= 2 && c <= 4)
          );
          setFunc(rr, cc, isDark ? 1 : 0);
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, n - 7);
    drawFinder(n - 7, 0);

    // Alignment pattern (V2..V4)
    if (spec.align.length >= 2) {
      for (const r of spec.align) {
        for (const c of spec.align) {
          if (isFunc[r][c]) continue;
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
              setFunc(r + dr, c + dc, dark ? 1 : 0);
            }
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < n - 8; i++) {
      const dark = i % 2 === 0 ? 1 : 0;
      if (!isFunc[6][i]) setFunc(6, i, dark);
      if (!isFunc[i][6]) setFunc(i, 6, dark);
    }

    // Dark module
    setFunc(4 * ver + 9, 8, 1);

    // Reserve format info areas
    for (let i = 0; i <= 8; i++) {
      if (!isFunc[8][i]) setFunc(8, i, 0);
      if (!isFunc[i][8]) setFunc(i, 8, 0);
    }
    for (let i = 0; i < 8; i++) {
      if (!isFunc[8][n - 1 - i]) setFunc(8, n - 1 - i, 0);
    }
    for (let i = 0; i < 7; i++) {
      if (!isFunc[n - 1 - i][8]) setFunc(n - 1 - i, 8, 0);
    }

    // Place data bits in zigzag
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let upward = true;
    for (let col = n - 1; col >= 1; col -= 2) {
      if (col === 6) col--;
      for (let i = 0; i < n; i++) {
        const r = upward ? n - 1 - i : i;
        for (let dx = 0; dx < 2; dx++) {
          const c = col - dx;
          if (!isFunc[r][c]) {
            let bit = 0;
            if (bitIdx < totalBits) {
              bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
              bitIdx++;
            }
            // Mask pattern 0: (r + c) % 2 === 0
            if ((r + c) % 2 === 0) bit ^= 1;
            mod[r][c] = bit;
          }
        }
      }
      upward = !upward;
    }

    // Write format info for EC=L, Mask=0
    const fmt = formatBits(0);
    for (let i = 0; i < 6; i++) setFunc(8, i, (fmt >> (14 - i)) & 1);
    setFunc(8, 7, (fmt >> 8) & 1);
    setFunc(8, 8, (fmt >> 7) & 1);
    setFunc(7, 8, (fmt >> 6) & 1);
    for (let i = 0; i < 6; i++) setFunc(5 - i, 8, (fmt >> (5 - i)) & 1);

    for (let i = 0; i < 7; i++) setFunc(n - 1 - i, 8, (fmt >> (14 - i)) & 1);
    for (let i = 0; i < 8; i++) setFunc(8, n - 8 + i, (fmt >> (7 - i)) & 1);

    return mod;
  }

  function renderSvg(text, opts = {}) {
    const px = opts.size || 200;
    const quiet = opts.quiet !== undefined ? opts.quiet : 4;
    const matrix = buildMatrix(text);
    const n = matrix.length;
    const dim = n + quiet * 2;
    let paths = '';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (matrix[r][c] === 1) {
          paths += `M${c + quiet},${r + quiet}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${px}" height="${px}" shape-rendering="crispEdges" role="img" aria-label="QR Code for ${String(text).replace(/"/g, '')}"><rect width="${dim}" height="${dim}" fill="#ffffff"/><path d="${paths}" fill="#000000"/></svg>`;
  }

  function drawOnCanvas(ctx, text, x, y, boxSize, quiet = 4) {
    const matrix = buildMatrix(text);
    const n = matrix.length;
    const dim = n + quiet * 2;
    const cell = boxSize / dim;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, boxSize, boxSize);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (matrix[r][c] === 1) {
          ctx.fillRect(
            Math.floor(x + (c + quiet) * cell),
            Math.floor(y + (r + quiet) * cell),
            Math.ceil(cell),
            Math.ceil(cell)
          );
        }
      }
    }
  }

  const api = { buildMatrix, renderSvg, drawOnCanvas };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.PassQR = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
