import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import express from 'express';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KaretaRoom } from './room.ts';

const port = Number(process.env.PORT ?? 2567);
const here = dirname(fileURLToPath(import.meta.url));
// Собранный клиент: рядом с бандлом сервера (public/) или в packages/client/dist.
const clientDir = [join(here, 'public'), join(here, '../../client/dist')].find((d) => existsSync(d));

const server = new Server({
  greet: false,
  transport: new WebSocketTransport(),
  express: (app) => {
    if (clientDir) app.use(express.static(clientDir));
  },
});
server.define('kareta', KaretaRoom);
await server.listen(port);
console.log(`Kareta server is running. Open http://localhost:${port} in your browser.`);
