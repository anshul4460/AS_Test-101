// Voice notes. They travel as 8-bit mu-law sound at 12 kHz, about 12 KB a second, and are played
// as ordinary WAV, so every phone can play every other phone's note whatever it can record itself.
export const VOICE_RATE = 12000;
export const VOICE_SECONDS = 20;
export const VOICE_MAX = VOICE_RATE * (VOICE_SECONDS + 1); // bytes

// G.711 mu-law: one byte for one sample between -1 and 1
export function toByte(x) {
  let s = Math.round(Math.max(-1, Math.min(1, x)) * 32767);
  const sign = s < 0 ? 0x80 : 0;
  s = Math.min(32635, Math.abs(s)) + 0x84;
  let exp = 7;
  for (let mask = 0x4000; exp > 0 && !(s & mask); mask >>= 1) exp--;
  return ~(sign | (exp << 4) | ((s >> (exp + 3)) & 0x0f)) & 0xff;
}
export function fromByte(byte) {
  const b = ~byte & 0xff;
  const s = ((((b & 0x0f) << 3) + 0x84) << ((b >> 4) & 7)) - 0x84;
  return (b & 0x80 ? -s : s) / 32768;
}

// Recorded samples at the phone's own rate, brought down to 12 kHz and packed.
export function encodeVoice(samples, rate) {
  const step = rate / VOICE_RATE;
  const out = new Uint8Array(Math.min(VOICE_MAX, Math.floor(samples.length / step)));
  for (let i = 0; i < out.length; i++) {
    const from = Math.floor(i * step), to = Math.max(from + 1, Math.floor((i + 1) * step));
    let sum = 0;
    for (let j = from; j < to; j++) sum += samples[j];
    out[i] = toByte(sum / (to - from));
  }
  return out;
}

// A 16-bit WAV file of a note, for the phone to play.
export function toWav(note) {
  const out = new DataView(new ArrayBuffer(44 + note.length * 2));
  const text = (at, s) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); out.setUint32(4, 36 + note.length * 2, true); text(8, 'WAVE');
  text(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, VOICE_RATE, true); out.setUint32(28, VOICE_RATE * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  text(36, 'data'); out.setUint32(40, note.length * 2, true);
  note.forEach((b, i) => out.setInt16(44 + i * 2, Math.round(fromByte(b) * 32767), true));
  return new Uint8Array(out.buffer);
}

// One message holding a small label and the sound: 2 bytes of label length, the label, the sound.
export function pack(label, audio) {
  const head = new TextEncoder().encode(JSON.stringify(label));
  const out = new Uint8Array(2 + head.length + audio.length);
  out[0] = head.length >> 8;
  out[1] = head.length & 0xff;
  out.set(head, 2);
  out.set(audio, 2 + head.length);
  return out;
}
export function unpack(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const n = (bytes[0] << 8) | bytes[1];
  if (bytes.length < 2 || n > 2000 || 2 + n > bytes.length) return null;
  try {
    return { ...JSON.parse(new TextDecoder().decode(bytes.subarray(2, 2 + n))), audio: new Uint8Array(bytes.subarray(2 + n)) };
  } catch {
    return null;
  }
}
