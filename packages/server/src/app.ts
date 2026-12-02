import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import express from 'express';
import { KaretaRoom } from './room.ts';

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
      if (clientDir) app.use(express.static(clientDir));
    },
  });
  server.define('kareta', KaretaRoom);
  return server;
}
