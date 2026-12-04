// Minimal, dependency-free WebSocket server (RFC 6455) for the live speech stream.
// Supports text and binary messages, fragmentation, ping/pong and close.

import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export function acceptKey(key) {
  return createHash('sha1').update(key + GUID).digest('base64');
}

// Completes the handshake. Returns a WebSocket, or null if the request was rejected.
export function upgrade(req, socket, head, { maxMessageBytes = 1024 * 1024 } = {}) {
  const key = req.headers['sec-websocket-key'];
  const isUpgrade = (req.headers.upgrade || '').toLowerCase() === 'websocket';
  if (!isUpgrade || !key || req.headers['sec-websocket-version'] !== '13') {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return null;
  }
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`,
  );
  const ws = new WebSocket(socket, maxMessageBytes);
  if (head && head.length) ws.onData(head);
  return ws;
}

class WebSocket extends EventEmitter {
  constructor(socket, maxMessageBytes) {
    super();
    this.socket = socket;
    this.maxMessageBytes = maxMessageBytes;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.fragmentOpcode = 0;
    this.fragmentSize = 0;
    this.closed = false;
    socket.setNoDelay(true);
    socket.on('data', (d) => this.onData(d));
    socket.on('close', () => this.finish(1006));
    socket.on('error', () => this.finish(1006));
  }

  onData(data) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, data]) : data;
    while (!this.closed) {
      const frame = this.parseFrame();
      if (!frame) break;
      this.handleFrame(frame);
    }
  }

  parseFrame() {
    const b = this.buffer;
    if (b.length < 2) return null;
    const fin = (b[0] & 0x80) !== 0;
    const rsv = b[0] & 0x70;
    const opcode = b[0] & 0x0f;
    const masked = (b[1] & 0x80) !== 0;
    let len = b[1] & 0x7f;
    let offset = 2;
    if (len === 126) {
      if (b.length < 4) return null;
      len = b.readUInt16BE(2);
      offset = 4;
    } else if (len === 127) {
      if (b.length < 10) return null;
      const big = b.readBigUInt64BE(2);
      if (big > BigInt(this.maxMessageBytes)) {
        this.close(1009, 'Message too big');
        return null;
      }
      len = Number(big);
      offset = 10;
    }
    if (rsv !== 0) {
      this.close(1002, 'Unsupported extension bits');
      return null;
    }
    if (!masked) {
      this.close(1002, 'Client frames must be masked');
      return null;
    }
    if (len > this.maxMessageBytes) {
      this.close(1009, 'Message too big');
      return null;
    }
    if (b.length < offset + 4 + len) return null;
    const mask = b.subarray(offset, offset + 4);
    const payload = Buffer.from(b.subarray(offset + 4, offset + 4 + len));
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    this.buffer = b.subarray(offset + 4 + len);
    return { fin, opcode, payload };
  }

  handleFrame({ fin, opcode, payload }) {
    switch (opcode) {
      case 0x0: // continuation
        if (!this.fragmentOpcode) return this.close(1002, 'Unexpected continuation frame');
        this.addFragment(payload);
        if (fin) this.deliver(this.fragmentOpcode, Buffer.concat(this.fragments));
        return;
      case 0x1:
      case 0x2:
        if (this.fragmentOpcode) return this.close(1002, 'Expected continuation frame');
        if (fin) return this.deliver(opcode, payload);
        this.fragmentOpcode = opcode;
        this.fragments = [];
        this.fragmentSize = 0;
        this.addFragment(payload);
        return;
      case 0x8: {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
        this.close(code === 1005 ? 1000 : code);
        return;
      }
      case 0x9:
        if (!fin || payload.length > 125) return this.close(1002, 'Bad ping');
        this.sendFrame(0xa, payload);
        return;
      case 0xa:
        return;
      default:
        this.close(1002, 'Unknown opcode');
    }
  }

  addFragment(payload) {
    this.fragmentSize += payload.length;
    if (this.fragmentSize > this.maxMessageBytes) return this.close(1009, 'Message too big');
    this.fragments.push(payload);
  }

  deliver(opcode, data) {
    this.fragmentOpcode = 0;
    this.fragments = [];
    this.fragmentSize = 0;
    if (opcode === 0x1) this.emit('message', data.toString('utf8'), false);
    else this.emit('message', data, true);
  }

  send(data) {
    if (this.closed) return;
    if (typeof data === 'string') this.sendFrame(0x1, Buffer.from(data, 'utf8'));
    else this.sendFrame(0x2, data);
  }

  sendJson(obj) {
    this.send(JSON.stringify(obj));
  }

  sendFrame(opcode, payload) {
    if (this.socket.destroyed) return;
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.from([0x80 | opcode, len]);
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    this.socket.write(Buffer.concat([header, payload]));
  }

  close(code = 1000, reason = '') {
    if (this.closed) return;
    const r = Buffer.from(reason, 'utf8').subarray(0, 123);
    const body = Buffer.alloc(2 + r.length);
    body.writeUInt16BE(code, 0);
    r.copy(body, 2);
    this.sendFrame(0x8, body);
    this.socket.end();
    this.finish(code);
  }

  finish(code) {
    if (this.closed) return;
    this.closed = true;
    this.emit('close', code);
  }
}
