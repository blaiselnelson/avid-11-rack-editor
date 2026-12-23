// SPDX-License-Identifier: MIT
// Stands in for the native MIDI bridge: same WebSocket messages on the same
// port, with a simulated rack behind it instead of CoreMIDI.
const http = require('http');
const crypto = require('crypto');
const { SimulatedRack } = require('./rack.js');

const PORTS = [
  { index: 0, kind: 'in',  name: 'Eleven Rack Rig (simulated)', desc: '' },
  { index: 1, kind: 'out', name: 'Eleven Rack Rig (simulated)', desc: '' },
];

function frame(text) {
  const data = Buffer.from(text);
  let head;
  if (data.length < 126) head = Buffer.from([0x81, data.length]);
  else { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(data.length, 2); }
  return Buffer.concat([head, data]);
}

function startBridge(options) {
  options = options || {};
  const clients = new Set();
  let connected = false;
  const broadcast = msg => clients.forEach(s => s.write(frame(JSON.stringify(msg))));
  const rack = new SimulatedRack(function(bytes) {
    const hex = bytes.map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
    setImmediate(() => broadcast({ type: 'midi_in', hex, bytes }));
  }, options);

  function handle(msg) {
    if (msg.cmd === 'list_ports') broadcast({ type: 'ports', devices: PORTS });
    else if (msg.cmd === 'connect') {
      connected = true;
      broadcast({ type: 'connected', inPort: msg.inPort, outPort: msg.outPort });
    } else if (msg.cmd === 'disconnect') { connected = false; broadcast({ type: 'disconnected' }); }
    else if (msg.cmd === 'simulate_select') rack.frontPanelSelect(msg.slot);   // someone turns the rack's wheel
    else if (msg.cmd === 'send' && connected) rack.receive(msg.hex.trim().split(/\s+/).map(x => parseInt(x, 16)));
    else broadcast({ type: 'error', message: connected ? 'unknown cmd' : 'Not connected' });
  }

  const server = http.createServer((req, res) => { res.statusCode = 426; res.end(); });
  server.on('upgrade', function(req, socket) {
    const accept = crypto.createHash('sha1')
      .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    clients.add(socket);
    socket.on('close', () => clients.delete(socket));
    socket.on('error', () => clients.delete(socket));
    socket.write(frame(JSON.stringify({ type: 'ports', devices: PORTS })));
    let buf = Buffer.alloc(0);
    socket.on('data', function(chunk) {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        if (buf.length < 6) return;
        let len = buf[1] & 0x7F, at = 2;
        if (len === 126) { len = buf.readUInt16BE(2); at = 4; }
        if (buf.length < at + 4 + len) return;
        const mask = buf.subarray(at, at + 4);
        const data = Buffer.from(buf.subarray(at + 4, at + 4 + len)).map((b, i) => b ^ mask[i & 3]);
        const opcode = buf[0] & 0x0F;
        buf = buf.subarray(at + 4 + len);
        if (opcode === 8) { socket.end(); return; }
        if (opcode === 1) handle(JSON.parse(data.toString()));
      }
    });
  });
  return new Promise(function(resolve, reject) {
    server.on('error', reject);
    server.listen(options.port === undefined ? 57121 : options.port, '127.0.0.1', () => resolve({
      rack,
      close: () => { clients.forEach(s => s.destroy()); server.close(); },
    }));
  });
}

module.exports = { startBridge };

if (require.main === module) {
  // SIMULATOR_SILENT_SLOTS=5,17 makes those slots never answer.
  const silentSlots = (process.env.SIMULATOR_SILENT_SLOTS || '').split(',').filter(Boolean).map(Number);
  startBridge({ silentSlots }).then(function() {
    console.log('Simulated Eleven Rack ready');
    process.stdin.on('data', d => { if (String(d).includes('SHUTDOWN')) process.exit(0); });
    process.stdin.on('end', () => process.exit(0));
  }).catch(function(e) { console.error(e.message); process.exit(1); });
}
