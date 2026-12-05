// Голосовой чат: звук идёт напрямую между браузерами (WebRTC), сервер игры только знакомит их.
import { useEffect, useRef, useState } from 'react';
import { onVoiceMessage } from './net';
import type { Status } from './net';

export interface VoicePeer {
  id: string;
  name: string;
  muted: boolean;
  /** false — только слушает (зритель). */
  talk: boolean;
  /** Браузер не дал микрофон. */
  noMic?: boolean;
  gen?: number;
}

export interface VoiceState {
  /** Мы в голосе (или входим). */
  on: boolean;
  /** Входим: ждём микрофон и сервер. */
  busy: boolean;
  me: string | null;
  peers: VoicePeer[];
  muted: boolean;
  /** Микрофона нет: только слушаем. */
  listenOnly: boolean;
  speaking: Set<string>;
  /** С кем связь не установилась (сеть не пропускает). */
  failed: Set<string>;
  /** Связь есть, но звук от участника не приходит. */
  silent: Set<string>;
  /** Браузер не дал воспроизвести звук без нажатия: нужно нажать на страницу. */
  needClick: boolean;
  error: string | null;
}

type Send = (type: string, payload?: unknown) => void;

interface Link {
  pc: RTCPeerConnection;
  pending: RTCIceCandidateInit[];
  audio: HTMLAudioElement | null;
  level: AnalyserNode | null;
  sentTrack: boolean;
  since: number;
  gen?: number;
  packets: number;
  packetsAt: number;
  /** Связь через посредника в обёртке TLS (запасной путь, если обычная зависла). */
  tls: boolean;
}

/** Через сколько секунд зависшую связь пересобираем через посредника по TLS. */
const RETRY_TLS_MS = 10000;

/** Сколько секунд связь есть, а пакетов звука нет, прежде чем показать ⚠ «нет звука». */
const SILENT_MS = 10000;

/** Через сколько секунд без связи показываем ⚠. */
const CONNECT_WAIT_MS = 15000;
const BLOCKED = 'Браузер блокирует голосовую связь (WebRTC). Часто это делает VPN-расширение или защита от «утечек WebRTC»: выключите её и обновите страницу.';

const SPEAK_LEVEL = 0.02;

class VoiceSession {
  links = new Map<string, Link>();
  stream: MediaStream | null = null;
  ctx: AudioContext | null = null;
  myLevel: AnalyserNode | null = null;
  ice: RTCIceServer[] = [];
  state: VoiceState;
  private tick: number | null = null;
  private statsTick: number | null = null;
  /** Когда впервые увидели участника: если связи с ним так и нет — ⚠. */
  private seen = new Map<string, number>();

  constructor(
    private send: Send,
    private emit: (s: VoiceState) => void,
    peers: VoicePeer[],
  ) {
    this.state = { on: false, busy: false, me: null, peers, muted: false, listenOnly: false, speaking: new Set(), failed: new Set(), silent: new Set(), needClick: false, error: null };
  }

  private set(p: Partial<VoiceState>) {
    this.state = { ...this.state, ...p };
    this.emit(this.state);
  }

  async join(spectator: boolean) {
    if (this.state.on) return;
    this.set({ on: true, busy: true, error: null, failed: new Set() });
    try {
      this.ctx = new AudioContext();
      void this.ctx.resume();
    } catch {
      this.ctx = null;
    }
    let listenOnly = spectator;
    if (!spectator) {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        this.myLevel = this.analyser(this.stream);
      } catch {
        listenOnly = true;
        this.set({ error: 'Нет доступа к микрофону. Вы только слушаете. Разрешите микрофон в браузере и войдите в голос снова.' });
      }
    }
    if (!this.state.on) return this.stopMedia(); // успели выйти, пока ждали микрофон
    this.set({ listenOnly });
    this.tick = window.setInterval(() => this.measure(), 150);
    this.statsTick = window.setInterval(() => void this.checkAudio(), 3000);
    this.send('voice:join');
    this.sendMute();
  }

  private sendMute() {
    if (this.state.muted || this.state.listenOnly) this.send('voice:mute', { muted: this.state.muted, noMic: this.state.listenOnly });
  }

  /** Звук не заиграл сам (браузер ждёт нажатия): пробуем снова по любому нажатию. */
  resumeAudio() {
    void this.ctx?.resume().catch(() => {});
    for (const l of this.links.values()) if (l.audio && l.audio.paused) void l.audio.play().catch(() => {});
    if (this.state.needClick) this.set({ needClick: false });
  }

  leave(notify = true) {
    if (!this.state.on) return;
    if (notify) this.send('voice:leave');
    this.closeAll();
    this.stopMedia();
    this.set({ on: false, busy: false, me: null, speaking: new Set(), failed: new Set() });
  }

  setMuted(muted: boolean) {
    this.stream?.getAudioTracks().forEach((t) => (t.enabled = !muted));
    this.set({ muted });
    if (this.state.me) this.send('voice:mute', { muted, noMic: this.state.listenOnly });
  }

  onPeers(msg: { you: string | null; peers: VoicePeer[]; iceServers?: RTCIceServer[] }) {
    if (Array.isArray(msg.iceServers)) this.ice = msg.iceServers;
    const wasIn = !!this.state.me;
    this.set({ peers: msg.peers });
    if (!this.state.on) return;
    if (!msg.you) {
      // Сервер убрал нас из голоса (например, зритель сел за стол): переподключимся заново.
      if (wasIn) {
        this.closeAll();
        this.set({ me: null });
        this.send('voice:join');
      }
      return;
    }
    this.set({ me: msg.you, busy: false });
    const ids = new Set(msg.peers.map((p) => p.id));
    for (const id of [...this.links.keys()]) if (!ids.has(id)) this.drop(id);
    // Участник перезашёл в голос: старая связь с ним больше не работает.
    for (const p of msg.peers) {
      const l = this.links.get(p.id);
      if (l && p.gen !== undefined && l.gen !== undefined && l.gen !== p.gen) this.drop(p.id);
      if (this.links.has(p.id) && l) l.gen ??= p.gen;
    }
    for (const id of [...this.seen.keys()]) if (!ids.has(id)) this.seen.delete(id);
    for (const id of ids) if (!this.seen.has(id)) this.seen.set(id, Date.now());
    const iTalk = !this.state.listenOnly;
    for (const p of msg.peers) {
      if (p.id === msg.you || this.links.has(p.id)) continue;
      if (!(p.talk && !p.noMic) && !iTalk) continue; // двум слушателям связь не нужна
      // Предложение связи шлёт тот, у кого id меньше, — так оба не начнут одновременно.
      if (msg.you < p.id) void this.offer(p.id).catch(() => this.blocked(p.id));
    }
  }

  async onSignal(msg: { from: string; data: any }) {
    if (!this.state.on || !this.state.me) return;
    const { from, data } = msg;
    try {
      if (data?.sdp) {
        const desc = data.sdp as RTCSessionDescriptionInit;
        let link = this.links.get(from);
        if (desc.type === 'offer') {
          if (link) this.drop(from); // собеседник начал заново
          link = this.link(from, data.tls === true);
          await link.pc.setRemoteDescription(desc);
          this.addMic(link);
          await link.pc.setLocalDescription(await link.pc.createAnswer());
          this.send('voice:signal', { to: from, data: { sdp: link.pc.localDescription!.toJSON() } });
        } else if (link) {
          await link.pc.setRemoteDescription(desc);
        }
        if (link) for (const c of link.pending.splice(0)) await link.pc.addIceCandidate(c).catch(() => {});
      } else if (data?.retry === 'tls') {
        if (this.state.me < from) {
          const l = this.links.get(from);
          if (l && !l.tls) {
            this.drop(from);
            void this.offer(from, true).catch(() => this.blocked(from));
          }
        }
      } else if (data?.candidate) {
        const link = this.links.get(from);
        if (!link) return;
        if (link.pc.remoteDescription) await link.pc.addIceCandidate(data.candidate).catch(() => {});
        else link.pending.push(data.candidate);
      }
    } catch {
      this.blocked(from);
    }
  }

  /** Связь даже не начала устанавливаться: скорее всего, браузер её запрещает. */
  private blocked(id: string) {
    this.markFailed(id, true);
    if (typeof RTCPeerConnection === 'undefined' || !this.links.has(id)) this.set({ error: BLOCKED });
  }

  private async offer(id: string, tls = false) {
    const link = this.link(id, tls);
    this.addMic(link);
    if (!link.sentTrack) link.pc.addTransceiver('audio', { direction: 'recvonly' });
    try {
      await link.pc.setLocalDescription(await link.pc.createOffer());
      this.send('voice:signal', { to: id, data: { sdp: link.pc.localDescription!.toJSON(), tls } });
    } catch {
      this.markFailed(id, true);
    }
  }

  /** Серверы посредника, работающие поверх TLS/TCP: в них блокировка не видит голосовую связь. */
  private tlsIce(): RTCIceServer[] {
    const pick = (re: RegExp) =>
      this.ice
        .map((s) => ({ ...s, urls: ([] as string[]).concat(s.urls).filter((u) => re.test(u)) }))
        .filter((s) => s.urls.length > 0);
    const tls = pick(/^turns:/);
    return tls.length ? tls : pick(/^turn:.*transport=tcp/);
  }

  /** Связь не поднялась: пересобираем через посредника по TLS. Решает тот, кто начинал связь. */
  private retryTls(id: string) {
    const l = this.links.get(id);
    if (!l || l.tls || !this.tlsIce().length || !this.state.me) return;
    if (this.state.me < id) {
      this.drop(id);
      void this.offer(id, true).catch(() => this.blocked(id));
    } else {
      l.tls = true; // ждём новое предложение и второй раз не просим
      this.send('voice:signal', { to: id, data: { retry: 'tls' } });
    }
  }

  private addMic(link: Link) {
    if (link.sentTrack || !this.stream) return;
    for (const t of this.stream.getAudioTracks()) link.pc.addTrack(t, this.stream);
    link.sentTrack = true;
  }

  private link(id: string, tls = false): Link {
    const pc = new RTCPeerConnection(tls ? { iceServers: this.tlsIce(), iceTransportPolicy: 'relay' } : { iceServers: this.ice });
    const gen = this.state.peers.find((p) => p.id === id)?.gen;
    const link: Link = { pc, pending: [], audio: null, level: null, sentTrack: false, since: Date.now(), gen, packets: 0, packetsAt: Date.now(), tls };
    this.links.set(id, link);
    pc.onicecandidate = (e) => {
      if (e.candidate) this.send('voice:signal', { to: id, data: { candidate: e.candidate.toJSON() } });
    };
    pc.ontrack = (e) => {
      const peer = this.state.peers.find((p) => p.id === id);
      if (peer && !peer.talk) return; // зрители только слушают: их звук не играем
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      if (!link.audio) {
        link.audio = new Audio();
        link.audio.autoplay = true;
      }
      link.audio.srcObject = stream;
      void link.audio.play().catch(() => this.set({ needClick: true }));
      link.level = this.analyser(stream);
    };
    pc.onconnectionstatechange = () => {
      if (this.links.get(id) !== link) return;
      if (pc.connectionState === 'failed') this.markFailed(id, true);
      if (pc.connectionState === 'connected') this.markFailed(id, false);
    };
    return link;
  }

  private markSilent(id: string, bad: boolean) {
    if (this.state.silent.has(id) === bad) return;
    const silent = new Set(this.state.silent);
    if (bad) silent.add(id);
    else silent.delete(id);
    this.set({ silent });
  }

  /** Связь есть, а пакетов звука от собеседника нет — помечаем «нет звука». */
  private async checkAudio() {
    const now = Date.now();
    for (const [id, l] of this.links) {
      const peer = this.state.peers.find((p) => p.id === id);
      if (!peer || !peer.talk || peer.noMic || l.pc.connectionState !== 'connected') {
        l.packetsAt = now;
        this.markSilent(id, false);
        continue;
      }
      let packets = 0;
      try {
        (await l.pc.getStats()).forEach((r: any) => {
          if (r.type === 'inbound-rtp' && r.kind === 'audio') packets += r.packetsReceived ?? 0;
        });
      } catch {
        continue;
      }
      if (packets > l.packets) {
        l.packets = packets;
        l.packetsAt = now;
        this.markSilent(id, false);
      } else if (!peer.muted && now - l.packetsAt > SILENT_MS) this.markSilent(id, true);
    }
  }

  private markFailed(id: string, bad: boolean) {
    if (this.state.failed.has(id) === bad) return;
    const failed = new Set(this.state.failed);
    if (bad) failed.add(id);
    else failed.delete(id);
    this.set({ failed });
  }

  private analyser(stream: MediaStream): AnalyserNode | null {
    if (!this.ctx) return null;
    try {
      const a = this.ctx.createAnalyser();
      a.fftSize = 512;
      this.ctx.createMediaStreamSource(stream).connect(a);
      return a;
    } catch {
      return null;
    }
  }

  private measure() {
    const buf = new Float32Array(512);
    const loud = (a: AnalyserNode | null) => {
      if (!a) return false;
      a.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const x of buf) sum += x * x;
      return Math.sqrt(sum / buf.length) > SPEAK_LEVEL;
    };
    const speaking = new Set<string>();
    if (this.state.me && !this.state.muted && loud(this.myLevel)) speaking.add(this.state.me);
    for (const [id, l] of this.links) {
      const peer = this.state.peers.find((p) => p.id === id);
      if (peer && peer.talk && !peer.muted && loud(l.level)) speaking.add(id);
    }
    // Связь не установилась за CONNECT_WAIT_MS — показываем ⚠ (в том числе если собеседник так и не начал соединение).
    const now = Date.now();
    const iTalk = !this.state.listenOnly;
    for (const p of this.state.peers) {
      if (!this.state.me || p.id === this.state.me) continue;
      if (!(p.talk && !p.noMic) && !iTalk) continue; // двум слушателям связь не нужна
      const l = this.links.get(p.id);
      const start = l ? l.since : (this.seen.get(p.id) ?? now);
      if (l && !l.tls && l.pc.connectionState !== 'connected' && now - start > RETRY_TLS_MS) {
        this.retryTls(p.id);
        continue;
      }
      if (l?.pc.connectionState !== 'connected' && now - start > CONNECT_WAIT_MS) this.markFailed(p.id, true);
    }
    const old = this.state.speaking;
    if (speaking.size !== old.size || [...speaking].some((x) => !old.has(x))) this.set({ speaking });
  }

  private drop(id: string) {
    const l = this.links.get(id);
    if (!l) return;
    this.links.delete(id);
    l.pc.close();
    if (l.audio) l.audio.srcObject = null;
    this.markFailed(id, false);
    this.markSilent(id, false);
  }

  private closeAll() {
    for (const id of [...this.links.keys()]) this.drop(id);
    this.seen.clear();
  }

  private stopMedia() {
    if (this.tick !== null) clearInterval(this.tick);
    if (this.statsTick !== null) clearInterval(this.statsTick);
    this.tick = null;
    this.statsTick = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.myLevel = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }

  /** Связь с сервером восстановилась: старые соединения уже недействительны, входим заново. */
  rejoin() {
    if (!this.state.on) return;
    this.closeAll();
    this.set({ me: null, busy: true });
    this.send('voice:join');
    this.sendMute();
  }
}

export function useVoice(send: Send, status: Status, spectator: boolean) {
  const [state, setState] = useState<VoiceState | null>(null);
  const session = useRef<VoiceSession | null>(null);
  const sendRef = useRef(send);
  sendRef.current = send;
  if (!session.current) session.current = new VoiceSession((t, p) => sendRef.current(t, p), setState, []);
  const s = session.current;

  useEffect(
    () =>
      onVoiceMessage((type, msg) => {
        if (type === 'voice:peers') s.onPeers(msg);
        else void s.onSignal(msg);
      }),
    [],
  );

  const prev = useRef(status);
  useEffect(() => {
    if (status === 'joined' && prev.current === 'reconnecting') s.rejoin();
    if (status === 'idle' || status === 'lost') {
      s.leave(false);
      s.state = { ...s.state, peers: [] };
      setState(s.state);
    }
    prev.current = status;
  }, [status]);

  // Зритель сел за стол: заходим в голос заново, уже с микрофоном.
  const prevSpec = useRef(spectator);
  useEffect(() => {
    if (prevSpec.current && !spectator && s.state.on) {
      s.leave();
      void s.join(false);
    }
    prevSpec.current = spectator;
  }, [spectator]);

  useEffect(() => () => s.leave(false), []);

  return {
    state: state ?? s.state,
    join: () => void s.join(spectator),
    leave: () => s.leave(),
    setMuted: (m: boolean) => s.setMuted(m),
    resumeAudio: () => s.resumeAudio(),
  };
}
