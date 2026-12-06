import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadRecords, saveRecord } from '../src/records.ts';

const rec: any = { seats: [{ id: 'p1', name: 'А', bot: false }, { id: 'p2', name: 'Бот', bot: true }], finishedAt: 'x', final: { result: { winner: 'A', reason: 'declared' } } };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('записи партий в Supabase', () => {
  it('без настроек ничего не отправляет', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    vi.stubEnv('SUPABASE_URL', '');
    await saveRecord(rec);
    expect(f).not.toHaveBeenCalled();
  });

  it('сохраняет запись в таблицу game_records с секретным ключом', async () => {
    const f = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', f);
    vi.stubEnv('SUPABASE_URL', 'https://abc.supabase.co/');
    vi.stubEnv('SUPABASE_KEY', 'sb_secret_xyz');
    await saveRecord(rec);
    const [url, init] = f.mock.calls[0] as any;
    expect(url).toBe('https://abc.supabase.co/rest/v1/game_records');
    expect(init.headers.apikey).toBe('sb_secret_xyz');
    expect(init.headers.Authorization).toBeUndefined();
    expect(JSON.parse(init.body)).toMatchObject({ players: 2, bots: 1, finished: true, winner: 'A', reason: 'declared' });
  });

  it('ошибка базы не роняет сервер', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('нет сети'); }));
    vi.stubEnv('SUPABASE_URL', 'https://abc.supabase.co');
    vi.stubEnv('SUPABASE_KEY', 'eyJold');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(saveRecord(rec)).resolves.toBeUndefined();
  });

  it('выгрузка последних записей', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify([{ id: 1 }]), { status: 200 }));
    vi.stubGlobal('fetch', f);
    vi.stubEnv('SUPABASE_URL', 'https://abc.supabase.co');
    vi.stubEnv('SUPABASE_KEY', 'sb_secret_xyz');
    expect(await loadRecords(5)).toEqual([{ id: 1 }]);
    expect((f.mock.calls[0] as any)[0]).toContain('order=id.desc&limit=5');
  });
});
