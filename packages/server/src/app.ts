import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import express from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { KaretaRoom } from './room.ts';
import { loadRecords } from './records.ts';

function keyOk(given: unknown, want: string): boolean {
  if (typeof given !== 'string') return false;
  const h = (x: string) => createHash('sha256').update(x).digest();
  return timingSafeEqual(h(given), h(want));
}

/** Сервер игры: комнаты-столы + раздача собранного клиента из clientDir. */
export function makeServer(clientDir?: string): Server {
  const server = new Server({
    greet: false,
    transport: new WebSocketTransport(),
    express: (app) => {
      // Проверка, что сервер жив (для хостинга и чтобы бесплатный сервер не засыпал во время игры).
      app.get('/health', (_req, res) => {
        res.json({ ok: true });
      });
      // Выгрузка записей партий: /records?key=RECORDS_KEY[&limit=50]. Без ключа на сервере — выключено.
      app.get('/records', async (req, res) => {
        const want = process.env.RECORDS_KEY?.trim();
        if (!want || !keyOk(req.query.key, want)) {
          res.status(404).send('Not found');
          return;
        }
        try {
          const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 50));
          const rows = await loadRecords(limit);
          const day = new Date().toISOString().slice(0, 10);
          res.setHeader('Content-Disposition', `attachment; filename="kareta-records-${day}.json"`);
          res.json(rows);
        } catch (e) {
          res.status(502).send(String((e as Error).message));
        }
      });
      if (clientDir) app.use(express.static(clientDir));
    },
  });
  server.define('kareta', KaretaRoom);
  return server;
}
