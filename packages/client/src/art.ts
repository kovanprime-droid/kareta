/// <reference types="vite/client" />
// Картинки карт: файлы из папки art/ в корне репозитория (имя файла = код карты, см. art/README.md).
// Собираются при сборке; нет файла — карта без картинки.
const files = import.meta.glob('../../../art/*.{jpg,jpeg,png,webp,JPG,JPEG,PNG,WEBP}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const ART: Record<string, string> = {};
for (const [path, url] of Object.entries(files)) {
  const name = path.split('/').pop()!.replace(/\.[^.]+$/, '');
  ART[name] = url;
}

export const artUrl = (id: string): string | undefined => ART[id];
