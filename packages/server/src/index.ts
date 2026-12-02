import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeServer } from './app.ts';

const port = Number(process.env.PORT ?? 2567);
const here = dirname(fileURLToPath(import.meta.url));
// Собранный клиент: рядом с бандлом сервера (public/) или в packages/client/dist.
const clientDir = [join(here, 'public'), join(here, '../../client/dist')].find((d) => existsSync(d));

const server = makeServer(clientDir);
await server.listen(port);
console.log(`Kareta server is running. Open http://localhost:${port} in your browser.`);
