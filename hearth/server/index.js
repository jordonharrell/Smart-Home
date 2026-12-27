// Entry point: `npm start`.
import { resolve } from 'node:path';
import { createApp } from './app.js';

const port = Number(process.env.PORT) || 8080;
const dataDir = resolve(process.env.DATA_DIR || './data');

const app = await createApp({ dataDir });
app.server.listen(port, '0.0.0.0', () => {
  console.log(`Hearth is running on http://localhost:${port}  (data: ${dataDir}, mode: ${app.hub.connection.mode})`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    app.close();
    process.exit(0);
  });
}
