import { defineConfig } from 'vitest/config';

// Colyseus пишет в IPC-канал дочернего процесса, поэтому тесты сервера идут в потоках, а не в процессах.
export default defineConfig({ test: { pool: 'threads' } });
