const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
const BECH32M_CONST = 0x2bc830a3;

function polymod(values: number[]): number {
  let chk = 1;
  for (const value of values) {
    const top = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i += 1) {
      if ((top >> i) & 1) chk ^= GENERATOR[i];
    }
  }
  return chk;
}

function hrpExpand(hrp: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < hrp.length; i += 1) out.push(hrp.charCodeAt(i) >> 5);
  out.push(0);
  for (let i = 0; i < hrp.length; i += 1) out.push(hrp.charCodeAt(i) & 31);
  return out;
}

function createChecksum(hrp: string, data: number[]): number[] {
  const values = hrpExpand(hrp).concat(data).concat([0, 0, 0, 0, 0, 0]);
  const mod = polymod(values) ^ BECH32M_CONST;
  const checksum: number[] = [];
  for (let i = 0; i < 6; i += 1) checksum.push((mod >> (5 * (5 - i))) & 31);
  return checksum;
}

function convertBits(data: ArrayLike<number>, from: number, to: number, pad: boolean): number[] {
  let acc = 0;
  let bits = 0;
  const maxv = (1 << to) - 1;
  const out: number[] = [];
  for (let i = 0; i < data.length; i += 1) {
    const value = data[i];
    if (value < 0 || value >> from !== 0) throw new Error("invalid bech32 data");
    acc = (acc << from) | value;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >> bits) & maxv);
    }
  }
  if (pad) {
    if (bits > 0) out.push((acc << (to - bits)) & maxv);
  } else if (bits >= from || ((acc << (to - bits)) & maxv) !== 0) {
    throw new Error("invalid bech32 padding");
  }
  return out;
}

export function encodeBech32m(hrp: string, bytes: Uint8Array): string {
  if (!/^[a-z0-9]+$/.test(hrp)) throw new Error("hrp must be lowercase");
  const data = convertBits(bytes, 8, 5, true);
  const combined = data.concat(createChecksum(hrp, data));
  return hrp + "1" + combined.map((part) => CHARSET[part]).join("");
}

export function decodeBech32m(value: string): { hrp: string; data: Uint8Array } {
  const lower = value.toLowerCase();
  const sep = lower.lastIndexOf("1");
  if (sep < 1 || sep + 7 > lower.length) throw new Error("invalid bech32m address");
  const hrp = lower.slice(0, sep);
  const data: number[] = [];
  for (const char of lower.slice(sep + 1)) {
    const idx = CHARSET.indexOf(char);
    if (idx === -1) throw new Error("invalid bech32m character");
    data.push(idx);
  }
  const payload = data.slice(0, -6);
  const checksum = polymod(hrpExpand(hrp).concat(data));
  if (checksum !== BECH32M_CONST) throw new Error("bad bech32m checksum");
  return { hrp, data: Uint8Array.from(convertBits(payload, 5, 8, false)) };
}
