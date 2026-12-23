// SPDX-License-Identifier: MIT
// A simulated Eleven Rack: 104 made-up user rigs that can be read, edited, saved
// and restored, following docs/ElevenEdit_Technical_Reference.txt. It shows that
// the app follows the documented protocol. It does not show that a real rack
// behaves the same way.
//
// The current rig lives in an edit buffer. Edits change the buffer only; saving
// copies it into a slot, and recalling a rig throws unsaved edits away. All of a
// rig's settings are kept inside its 968-byte body, so a backup really contains
// them and a restore really brings them back. The name, the global values and
// the amp are where the reference says; the rest of the layout is made up, as is
// the checksum that decides whether an uploaded body is "bad patch data".
const HDR = [0xF0, 0x13, 0x0B, 0x0F];
const RESP = 0x12, ASYNC = 0x02;
const SLOTS = 104;
const BODY_SIZE = 968;

// slot id, model id: chain order, as in the reference (section 4)
const CHAIN = [
  [0x0B, 0x37], [0x02, 0x2B], [0x03, 0x23], [0x07, 0x19], [0x04, 0x01], [0x00, 0x00],
  [0x08, 0x14], [0x09, 0x12], [0x01, 0x2D], [0x06, 0x1C], [0x05, 0x28],
];
const INPUT = 0x0B, AMP = 0x00;
// Amp select value on the wire -> amp id stored in the body (section 12)
const AMP_IDS = new Map([
  [0x40, 0], [0x44, 1], [0x48, 2], [0x4C, 3], [0x50, 1112957526], [0x54, 1112764530],
  [0x58, 1447258221], [0x64, 5], [0x5C, 1247032373], [0x60, 4], [0x68, 1349277298], [0x6C, 1345663095],
  [0x70, 6], [0x74, 1095980628], [0x78, 7], [0x7C, 8], [0x00, 9], [0x03, 10], [0x07, 11], [0x0B, 12],
  [0x0F, 13], [0x13, 1296315184], [0x17, 1481917266], [0x1B, 1481917250], [0x1F, 1481917255], [0x23, 14],
  [0x27, 1145261362], [0x2B, 1128940365], [0x2F, 1129136945], [0x33, 15], [0x37, 1145263666],
  [0x3B, 1129726769], [0x3F, 1128428337],
]);
const AMP_SELECT = [0x40, 0x44, 0x48, 0x4C, 0x50, 0x54];

// Where things are in the body
const RIG_VOL = 0x28, TO_AMP = [0x30, 0x38], MONO = 0x40, TEMPO = 0x48, TRUE_Z = 0x58;
const CHAIN_AT = 160, AMP_AT = 192, PARAMS = 200, PARAMS_PER_BLOCK = 64;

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

function decode7bit(data) {
  const out = [];
  for (let i = 0; i < data.length; i += 8) {
    const chunk = data.slice(i, i + 8);
    for (let k = 0; k + 1 < chunk.length; k++) out.push(((chunk[k] << (k + 1)) | (chunk[k + 1] >> (6 - k))) & 0xFF);
  }
  return Uint8Array.from(out);
}

const ascii = s => [...s].map(c => c.charCodeAt(0));
const view = body => new DataView(body.buffer, body.byteOffset);
// Knobs travel as 0-127 shifted by 64 and are stored as a full-range int32.
const toV127 = v0 => (v0 + 64) & 0x7F;
const setKnob = (body, at, v127) => view(body).setInt32(at + 4, Math.round(v127 / 127 * 0xFFFFFFFF) - 0x80000000, true);
// Reads a stored knob back as its wire value.
const getKnob = (body, at) => toV127(Math.round((view(body).getInt32(at + 4, true) + 0x80000000) / 0xFFFFFFFF * 127));
const paramAt = (block, lo) => PARAMS + block * PARAMS_PER_BLOCK + lo;

function setKey(body, at, key, value) {
  for (let i = 0; i < 4; i++) body[at + i] = key.charCodeAt(3 - i);
  view(body).setInt32(at + 4, value | 0, true);
}

function setName(body, name) {
  const padded = name.slice(0, 27).padEnd(28, '\0');
  for (let i = 0; i < 28; i++) body[8 + (i & ~3) + (3 - (i & 3))] = padded.charCodeAt(i);
}

function getName(body) {
  let name = '';
  for (let i = 0; i < 28; i++) name += String.fromCharCode(body[8 + (i & ~3) + (3 - (i & 3))]);
  return name.split('\0')[0];
}

function checksum(body) {
  let sum = 0;
  for (let i = 8; i < body.length; i++) sum = (Math.imul(sum, 31) + body[i]) | 0;
  return sum;
}
const seal = body => { view(body).setInt32(4, checksum(body), true); return body; };
const isGood = body => body.length === BODY_SIZE && view(body).getInt32(4, true) === checksum(body);

function rigName(slot) {
  // Names that are awkward on purpose: case-only repeats, repeats, a name that
  // looks like a numbered repeat, and characters a file name cannot hold.
  const special = ['Clean Start', 'Lead', 'LEAD', 'Lead', 'Lead-1', 'AC/DC: Rhythm', '-unused-', '-unused-'];
  return special[slot] || 'Sim Rig ' + String(slot + 1).padStart(3, '0');
}

function setAmp(body, select) {
  body[paramAt(AMP, 0x0F)] = select;
  if (AMP_IDS.has(select)) setKey(body, AMP_AT, 'sld6', AMP_IDS.get(select));
}

function makeBody(slot, name) {
  const body = new Uint8Array(BODY_SIZE);
  for (let i = 36; i < BODY_SIZE; i++) body[i] = (i * 31 + slot * 17) & 0xFF;
  setName(body, name === undefined ? rigName(slot) : name);
  setKey(body, RIG_VOL, 'RVol', 0); setKnob(body, RIG_VOL, 112);
  setKey(body, TO_AMP[0], 'Vol1', 0); setKnob(body, TO_AMP[0], 80);
  setKey(body, TO_AMP[1], 'Vol2', 0); setKnob(body, TO_AMP[1], 80);
  setKey(body, MONO, 'RMno', 0);
  setKey(body, TEMPO, 'Tmpo', 120000);
  setKey(body, TRUE_Z, 'PIGI', 0x7F);
  CHAIN.forEach((b, i) => body.set(b, CHAIN_AT + i * 2));
  for (let block = 0; block < 10; block++) {
    for (let lo = 0; lo < PARAMS_PER_BLOCK; lo++) {
      body[paramAt(block, lo)] = block === AMP ? (slot * 5 + lo * 9) & 0x7F : 0x40;   // others: active, controls at zero
    }
  }
  body[paramAt(AMP, 0x06)] = body[paramAt(AMP, 0x14)] = 0x40;   // amp and cab active
  setAmp(body, AMP_SELECT[slot % AMP_SELECT.length]);
  return seal(body);
}

class SimulatedRack {
  // options.silentSlots: slots that never answer a body request
  constructor(send, options) {
    this.send = send;
    this.silentSlots = new Set((options && options.silentSlots) || []);
    this.bodies = Array.from({ length: SLOTS }, (_, s) => makeBody(s));
    this.lastHandle = 0x0D;
    // Settings that belong to the rack, not to a rig
    this.globals = {
      0x35: [0x02], 0x38: [0x00], 0x3C: [0x00], 0x3D: [0x00], 0x3F: [0x00],
      volume: [[0x10, 0, 0, 0, 0], [0x10, 0, 0, 0, 0]], source: [0x03, 0x03], mute: [0x00, 0x00],
    };
    this.load(0, 0);
  }

  reply(cmd, data) { this.send([...HDR, RESP, cmd, ...data, 0xF7]); }
  tell(cmd, data) { this.send([...HDR, ASYNC, cmd, ...data, 0xF7]); }

  // Puts a stored rig in the edit buffer, dropping any unsaved edits.
  load(space, slot) {
    this.space = space;
    this.slot = slot;
    this.buffer = Uint8Array.from(space === 0 ? this.bodies[slot] : makeBody(slot, 'Factory ' + (slot + 1)));
    this.dirty = false;
    this.saveTo = null;
    this.newHandles();
  }

  // Blocks get new handles whenever the rack rebuilds the rig.
  newHandles(only) {
    this.handles = this.handles || new Map();
    const chain = this.chain().map(b => b[0]);
    // Numbered along the chain, with the input block last.
    const ids = [...chain.filter(id => id !== INPUT), INPUT].filter(id => !only || only.includes(id));
    if (this.lastHandle + ids.length > 0x7F) this.lastHandle = 0x04;
    ids.forEach(id => this.handles.set(id, ++this.lastHandle));
  }

  chain() { return CHAIN.map((_, i) => [this.buffer[CHAIN_AT + i * 2], this.buffer[CHAIN_AT + i * 2 + 1]]); }

  chainMap() {
    const chain = this.chain();
    const links = chain.map((b, i) => [chain[Math.max(0, i - 1)][0], b[1], this.handles.get(b[0])]);
    return [...links.flat(), chain[chain.length - 1][0]];
  }

  edited() {
    if (this.dirty) return;
    this.dirty = true;
    this.tell(0x03, [this.slot, 0x01]);
  }

  // The user turning the rack's own wheel.
  frontPanelSelect(slot) {
    this.load(0, slot);
    this.tell(0x02, [0x00, slot]);
  }

  receive(m) {
    if (m.length === 6 && m[0] === 0xF0 && m[1] === 0x7E && m[3] === 0x06 && m[4] === 0x01) {
      this.send([0xF0, 0x7E, 0x7F, 0x06, 0x02, 0x00, 0x01, 0x3E, 0x0B, 0, 0, 0, 0x30, 0x31, 0x35, 0x37, 0xF7]);
      return;
    }
    const ours = HDR.every((x, i) => m[i] === x) && m[m.length - 1] === 0xF7;
    if (ours && m[4] === 0x01) { this.query(m[5], m.slice(6, -1)); return; }
    const shown = m.slice(0, 32).map(b => b.toString(16).padStart(2, '0')).join(' ');
    console.log('Simulated rack received a write: ' + shown + (m.length > 32 ? ' ... (' + m.length + ' bytes)' : ''));
    let done = false;
    if (ours && m[4] === 0x00) done = this.write(m[5], m.slice(6, -1));
    else if (m[0] === 0xB0 && m.length === 3) done = this.controlChange(m[1], m[2]);
    if (done === false) console.log('Simulated rack ignored that write');   // tests look for this
  }

  // Returns false for anything the rack would not accept.
  write(cmd, a) {
    const body = this.buffer;
    switch (cmd) {
      case 0x00: case 0x01: {   // upload a rig to a slot, or to the edit buffer
        const uploaded = decode7bit(cmd === 0x00 ? a.slice(1) : a);
        if (cmd === 0x00 && a[0] >= SLOTS) return false;
        if (!isGood(uploaded)) {
          this.tell(0x78, ascii('DSP1> DIALOG(Bad Patch Data)'));
          return;
        }
        if (cmd === 0x01) {
          this.buffer = uploaded;
          this.newHandles();
          this.tell(0x03, [0x01, 0x01]);
          this.dirty = true;
          this.tell(0x01, encode7bit(uploaded));
          return;
        }
        this.bodies[a[0]] = uploaded;
        // Whether a real rack also refreshes the rig being played is not documented.
        if (this.space === 0 && a[0] === this.slot) this.load(0, this.slot);
        this.tell(0x00, [a[0], ...encode7bit(uploaded)]);
        return;
      }
      case 0x02: {   // recall a rig, or the last step of a save
        const [space, slot] = a;
        if (a.length !== 2 || space > 1 || slot >= SLOTS) return false;
        if (space === 0 && this.saveTo === slot) {
          this.bodies[slot] = Uint8Array.from(seal(body));
          this.space = 0;
          this.slot = slot;
          this.dirty = false;
          this.saveTo = null;
          this.newHandles();
          this.tell(0x00, [slot, ...encode7bit(body)]);
          this.tell(0x04, [0x00, slot, ...ascii(getName(body)), 0x00]);
          this.tell(0x03, [slot, 0x00]);
        } else this.load(space, slot);
        this.tell(0x02, [space, slot]);
        return;
      }
      case 0x03:
        if (a[0] >= SLOTS || a[1] !== 0x00) return false;
        this.saveTo = a[0];
        return;
      case 0x04: {   // name in the slot list
        if (a[0] !== 0x00 || a[1] >= SLOTS) return false;
        if (this.saveTo === null) {
          setName(this.bodies[a[1]], this.text(a.slice(2)));
          seal(this.bodies[a[1]]);
          this.tell(0x04, a);
        }
        return;
      }
      case 0x05:
        setName(body, this.text(a));
        this.tell(0x05, a);
        this.edited();
        return;
      case 0x0D: {
        view(body).setInt32(MONO + 4, a[0] ? 1 : 0, true);
        const order = this.chain().map(b => b[0]);
        this.newHandles(order.slice(order.indexOf(AMP) + 1));
        this.tell(0x0D, [0x01]);   // always 01, whatever was sent
        this.tell(0x21, this.chainMap());
        this.edited();
        return;
      }
      case 0x11: {
        const block = this.blockOf(a[0]);
        if (block === undefined || a[1] >= PARAMS_PER_BLOCK || a.length !== 7) return false;
        if (block === AMP && a[1] === 0x0F) setAmp(body, a[2]);
        else body[paramAt(block, a[1])] = a[2];
        this.tell(0x11, a);
        this.edited();
        return;
      }
      case 0x21: {   // a whole chain map: reorder blocks or change their models
        if (a.length !== 34) return false;
        const ids = CHAIN.map((_, i) => i < 10 ? a[(i + 1) * 3] : a[33]);
        if (a[0] !== INPUT || ids[0] !== INPUT || new Set(ids).size !== 11 || !ids.every(id => this.handles.has(id))) return false;
        ids.forEach((id, i) => body.set([id, a[i * 3 + 1]], CHAIN_AT + i * 2));
        this.newHandles();
        this.tell(0x21, this.chainMap());
        this.edited();
        return;
      }
      case 0x34:
        view(body).setInt32(TRUE_Z + 4, a[0], true);
        this.tell(0x34, a);
        this.edited();
        return;
      case 0x36:
        if (a[0] > 3 || a.length !== 6) return false;
        if (a[0] < 2) this.globals.volume[a[0]] = a.slice(1);
        else { setKnob(body, TO_AMP[a[0] - 2], toV127(a[1])); this.edited(); }
        this.tell(0x36, a);
        return;
      case 0x37: case 0x3B:
        if (a[0] > 1 || a.length !== 2) return false;
        this.globals[cmd === 0x37 ? 'source' : 'mute'][a[0]] = a[1];
        this.tell(cmd, a);
        return;
      case 0x35: case 0x38: case 0x3C: case 0x3F:
        this.globals[cmd] = a;
        this.tell(cmd, a);
        return;
      case 0x50: {
        const us = (a[0] << 18) | (a[1] << 12) | (a[2] << 6) | a[3];
        if (!us) return false;
        view(body).setInt32(TEMPO + 4, Math.round(6e10 / us), true);
        this.tell(0x50, a);
        this.edited();
        return;
      }
    }
    return false;
  }

  controlChange(cc, value) {
    // Guitar or mic, line, digital
    const input = { 65: value ? 0x02 : 0x00, 66: 0x05, 67: 0x08 };
    if (cc === 17) {
      setKnob(this.buffer, RIG_VOL, value);
      this.tell(0x07, [getKnob(this.buffer, RIG_VOL), 0, 0, 0, 0]);
      this.edited();
    } else if (cc === 69) this.tell(0x40, [value ? 0x01 : 0x00]);
    else if (input[cc] !== undefined) {
      this.globals[0x3D] = [input[cc]];
      this.tell(0x3D, this.globals[0x3D]);
    } else return false;
  }

  text(bytes) {
    const end = bytes.indexOf(0);
    return String.fromCharCode(...(end < 0 ? bytes : bytes.slice(0, end)));
  }

  blockOf(handle) {
    for (const [id, h] of this.handles) if (h === handle && id !== INPUT) return id;
  }

  query(cmd, args) {
    const body = this.buffer;
    const value = n => [n, 0, 0, 0, 0];
    switch (cmd) {
      case 0x00:
        if (args[0] < SLOTS && !this.silentSlots.has(args[0])) {
          this.reply(0x00, [args[0], ...encode7bit(this.bodies[args[0]])]);
        }
        return;
      case 0x01: this.reply(0x01, encode7bit(seal(body))); return;
      case 0x02: this.reply(0x02, [this.space, this.slot]); return;
      case 0x04:
        if (args[0] > 1 || args[1] >= SLOTS) return;
        this.reply(0x04, [args[0], args[1],
          ...ascii(args[0] ? 'Factory ' + (args[1] + 1) : getName(this.bodies[args[1]])), 0x00]);
        return;
      case 0x05: this.reply(0x05, [...ascii(getName(body)), 0x00]); return;
      case 0x07: this.reply(0x07, value(getKnob(body, RIG_VOL))); return;
      case 0x0D: this.reply(0x0D, [view(body).getInt32(MONO + 4, true)]); return;
      case 0x11: {
        const block = this.blockOf(args[0]);
        if (block !== undefined && args[1] < PARAMS_PER_BLOCK) {
          this.reply(0x11, [args[0], args[1], ...value(body[paramAt(block, args[1])])]);
        }
        return;
      }
      case 0x21: this.reply(0x21, this.chainMap()); return;
      case 0x34: this.reply(0x34, [view(body).getInt32(TRUE_Z + 4, true)]); return;
      case 0x36:
        if (args[0] < 2) this.reply(0x36, [args[0], ...this.globals.volume[args[0]]]);
        else if (args[0] < 4) this.reply(0x36, [args[0], ...value(getKnob(body, TO_AMP[args[0] - 2]))]);
        return;
      case 0x37: if (args[0] < 2) this.reply(0x37, [args[0], this.globals.source[args[0]]]); return;
      case 0x3B: if (args[0] < 2) this.reply(0x3B, [args[0], this.globals.mute[args[0]]]); return;
      case 0x35: case 0x38: case 0x3C: case 0x3D: case 0x3F: this.reply(cmd, this.globals[cmd]); return;
      case 0x50: {   // microseconds per beat as four 6-bit digits
        const us = Math.round(6e10 / view(body).getInt32(TEMPO + 4, true));
        this.reply(0x50, [(us >> 18) & 63, (us >> 12) & 63, (us >> 6) & 63, us & 63]);
        return;
      }
    }
    // Anything else goes unanswered, as an unknown query would.
  }
}

module.exports = { SimulatedRack, encode7bit, decode7bit, makeBody, rigName, SLOTS };
