import net from 'node:net';
import dgram from 'node:dgram';
import { spawnSync } from 'node:child_process';
const ports = [3000, 5000, 5433, 8000, 1234, 9000, 1025, 8025, 7880, 7881];
if (process.argv.includes('--knowledge')) ports.push(55436);
let failed = false;
for (const port of ports) {
  await new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => {
      failed = true;
      console.error(`TCP ${port} is occupied.`);
      resolve();
    });
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}
await new Promise((resolve) => {
  const socket = dgram.createSocket('udp4');
  socket.once('error', () => {
    failed = true;
    console.error('UDP 7882 is occupied.');
    socket.close(resolve);
  });
  socket.bind(7882, '127.0.0.1', () => socket.close(resolve));
});
if (failed) {
  const result = spawnSync('ss', ['-ltnup'], { encoding: 'utf8' });
  if (result.stdout) console.error(result.stdout);
  console.error(
    'Inspect the listed owner; stop host-run Vaartiva applications before starting their Docker equivalents. Do not change system PostgreSQL on 5432.',
  );
  process.exitCode = 1;
} else console.info('All requested local development ports are available.');
