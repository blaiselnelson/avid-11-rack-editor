// SPDX-License-Identifier: MIT
// A simulated Eleven Rack: 104 made-up user rigs and answers to the queries the
// editor sends, following docs/ElevenEdit_Technical_Reference.txt. It shows that
// the app follows the documented protocol. It does not show that a real rack
// behaves the same way.
const HDR = [0xF0, 0x13, 0x0B, 0x0F];
const RESP = 0x12, ASYNC = 0x02;
const SLOTS = 104;
const BODY_SIZE = 968;

// slot id, model id, handle: chain order, as in the reference (section 4)
const CHAIN = [
  [0x0B, 0x37, 0x18], [0x02, 0x2B, 0x0E], [0x03, 0x23, 0x0F], [0x07, 0x19, 0x10],
  [0x04, 0x01, 0x11], [0x00, 0x00, 0x12], [0x08, 0x14, 0x13], [0x09, 0x12, 0x14],
  [0x01, 0x2D, 0x15], [0x06, 0x1C, 0x16], [0x05, 0x28, 0x17],
];
const AMP_HANDLE = 0x12;
const AMP_SELECT = [0x40, 0x44, 0x48, 0x4C, 0x50, 0x54];

function encode7bit(data) {
  const out = [];
  for (let i = 0; i < data.length; i += 7) {
    const chunk = data.slice(i, i + 7);
    let carry = 0;
    chunk.forEach(function(byte, k) {
      out.push(carry | (byte >> (k + 1)));
      carry = (byte << (6 - k)) & 0x7F;
    });
    out.push(carry);
  }
  return out;
}

function rigName(slot) {
  // Names that are awkward on purpose: case-only repeats, repeats, a name that
  // looks like a numbered repeat, and characters a file name cannot hold.
  const special = ['Clean Start', 'Lead', 'LEAD', 'Lead', 'Lead-1', 'AC/DC: Rhythm', '-unused-', '-unused-'];
  return special[slot] || 'Sim Rig ' + String(slot + 1).padStart(3, '0');
}

function makeBody(slot) {
  const body = new Uint8Array(BODY_SIZE);
  for (let i = 36; i < BODY_SIZE; i++) body[i] = (i * 31 + slot * 17) & 0xFF;
  const name = rigName(slot).padEnd(28, '\0');
  for (let i = 0; i < 28; i++) body[8 + (i & ~3) + (3 - (i & 3))] = name.charCodeAt(i);
  return body;
}

class SimulatedRack {
  // options.silentSlots: slots that never answer a body request
  constructor(send, options) {
    this.send = send;
    this.silentSlots = new Set((options && options.silentSlots) || []);
    this.slot = 0;
    this.bodies = Array.from({ length: SLOTS }, (_, s) => makeBody(s));
  }

  reply(cmd, data) { this.send([...HDR, RESP, cmd, ...data, 0xF7]); }

  // The user turning the rack's own wheel.
  frontPanelSelect(slot) {
    this.slot = slot;
    this.send([...HDR, ASYNC, 0x02, 0x00, slot, 0xF7]);
  }

  receive(m) {
    if (m.length === 6 && m[0] === 0xF0 && m[1] === 0x7E && m[3] === 0x06 && m[4] === 0x01) {
      this.send([0xF0, 0x7E, 0x7F, 0x06, 0x02, 0x00, 0x01, 0x3E, 0x0B, 0, 0, 0, 0x30, 0x31, 0x35, 0x37, 0xF7]);
      return;
    }
    if (HDR.every((x, i) => m[i] === x) && m[4] === 0x01) { this.query(m[5], m.slice(6, -1)); return; }
    console.log('Simulated rack received a write: ' + m.map(b => b.toString(16).padStart(2, '0')).join(' '));
    // Rig recall is the one write acted on, so --allow-writes can browse rigs.
    if (HDR.every((x, i) => m[i] === x) && m[4] === 0x00 && m[5] === 0x02 && m[6] === 0x00 && m[7] < SLOTS) {
      this.frontPanelSelect(m[7]);
    }
  }

  query(cmd, args) {
    const name = s => [...rigName(s)].map(c => c.charCodeAt(0));
    const value = n => [n, 0, 0, 0, 0];
    switch (cmd) {
      case 0x00:
        if (args[0] < SLOTS && !this.silentSlots.has(args[0])) {
          this.reply(0x00, [args[0], ...encode7bit(this.bodies[args[0]])]);
        }
        return;
      case 0x01: this.reply(0x01, encode7bit(this.bodies[this.slot])); return;
      case 0x02: this.reply(0x02, [0x00, this.slot]); return;
      case 0x04:
        if (args[0] === 0x00 && args[1] < SLOTS) this.reply(0x04, [0x00, args[1], ...name(args[1]), 0x00]);
        return;
      case 0x05: this.reply(0x05, [...name(this.slot), 0x00]); return;
      case 0x07: this.reply(0x07, value(0x30)); return;
      case 0x0D: this.reply(0x0D, [0x00]); return;
      case 0x11: this.reply(0x11, [args[0], args[1], ...value(this.param(args[0], args[1]))]); return;
      case 0x21: {
        const links = CHAIN.map((b, i) => [CHAIN[Math.max(0, i - 1)][0], b[1], b[2]]);
        this.reply(0x21, [...links.flat(), CHAIN[CHAIN.length - 1][0]]);
        return;
      }
      case 0x34: this.reply(0x34, [0x7F]); return;
      case 0x35: this.reply(0x35, [0x02]); return;
      case 0x36: if (args.length) this.reply(0x36, [args[0], ...value(0x10)]); return;
      case 0x37: this.reply(0x37, [args[0], 0x03]); return;
      case 0x38: case 0x3C: case 0x3D: case 0x3F: this.reply(cmd, [0x00]); return;
      case 0x3B: this.reply(0x3B, [args[0], 0x00]); return;
      case 0x50: {   // 120 BPM: microseconds per beat as four 6-bit digits
        const us = 500000;
        this.reply(0x50, [(us >> 18) & 63, (us >> 12) & 63, (us >> 6) & 63, us & 63]);
        return;
      }
    }
    // Anything else goes unanswered, as an unknown query would.
  }

  param(handle, lo) {
    if (handle !== AMP_HANDLE) return 0x40;            // block active, controls at zero
    if (lo === 0x0F) return AMP_SELECT[this.slot % AMP_SELECT.length];
    if (lo === 0x06 || lo === 0x14) return 0x40;       // amp and cab active
    return (this.slot * 5 + lo * 9) & 0x7F;
  }
}

module.exports = { SimulatedRack, encode7bit, makeBody, rigName, SLOTS };
