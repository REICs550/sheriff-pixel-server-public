// ssh ProxyCommand: tunnel stdin/stdout to host:port via the box's HTTP CONNECT egress proxy.
const net = require('net'); const [h, p] = process.argv.slice(2);
const [ph, pp] = (process.env.SAND_EGRESS_TUNNEL_PROXY_ADDR || '127.0.0.1:8791').split(':');
const s = net.connect(+pp, ph, () => s.write(`CONNECT ${h}:${p} HTTP/1.1\r\nHost: ${h}:${p}\r\n\r\n`));
let buf = Buffer.alloc(0);
const onData = d => { buf = Buffer.concat([buf, d]); const i = buf.indexOf('\r\n\r\n'); if (i < 0) return;
  if (!/^HTTP\/1\.[01] 200/.test(buf.toString())) { process.stderr.write(buf.slice(0, i).toString()); process.exit(1); }
  s.off('data', onData); const rest = buf.slice(i + 4); if (rest.length) process.stdout.write(rest); s.pipe(process.stdout); process.stdin.pipe(s); };
s.on('data', onData); s.on('close', () => process.exit(0)); s.on('error', e => { process.stderr.write(e.message); process.exit(1); });
