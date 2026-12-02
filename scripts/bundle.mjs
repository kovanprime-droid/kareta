// Собирает готовую к запуску папку play/: сервер одним файлом + собранный клиент + запуск для Windows.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const out = 'play';
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
execSync('npm run build -w @kareta/client', { stdio: 'inherit' });
cpSync('packages/client/dist', `${out}/public`, { recursive: true });
await build({
  entryPoints: ['packages/server/src/index.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile: `${out}/server.mjs`,
  external: ['msgpackr-extract', 'bufferutil', 'utf-8-validate', 'uWebSockets.js'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
});
writeFileSync(
  `${out}/Start-Kareta.bat`,
  [
    '@echo off',
    'cd /d "%~dp0"',
    'where node >nul 2>nul || (echo Node.js not found. Install it from https://nodejs.org and run this file again. & pause & exit /b)',
    'echo Kareta server is starting. Do not close this window while playing.',
    'start "" /min cmd /c "timeout /t 3 >nul & start http://localhost:2567"',
    'node server.mjs',
    'pause',
    '',
  ].join('\r\n'),
);
console.log('Готово: папка play/');
