import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createStreamRecovery } = require("../assets/js/stream-recovery.js");

// Relógio falso: timers só disparam quando o teste avança o tempo.
function fakeClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  const schedule = (fn, ms, interval) => {
    const id = ++seq;
    timers.set(id, { fn, at: now + ms, interval });
    return id;
  };
  return {
    now: () => now,
    setTimeout: (fn, ms) => schedule(fn, ms, 0),
    clearTimeout: (id) => timers.delete(id),
    setInterval: (fn, ms) => schedule(fn, ms, ms),
    clearInterval: (id) => timers.delete(id),
    advance(ms) {
      const target = now + ms;
      for (;;) {
        let next = null;
        for (const [id, t] of timers) {
          if (t.at <= target && (!next || t.at < next.t.at)) next = { id, t };
        }
        if (!next) break;
        now = next.t.at;
        if (next.t.interval) next.t.at = now + next.t.interval;
        else timers.delete(next.id);
        next.t.fn();
      }
      now = target;
    }
  };
}

class FakeAudio {
  constructor() {
    this.src = "";
    this.paused = true;
    this.ended = false;
    this.error = null;
    this.currentTime = 0;
    this.readyState = 0;
    this.listeners = new Map();
    this.playCalls = 0;
    this.loadCalls = 0;
    this.playBehavior = () => Promise.resolve();
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    this.listeners.set(type, list.filter((f) => f !== fn));
  }
  emit(type) {
    for (const fn of this.listeners.get(type) || []) fn();
  }
  play() {
    this.playCalls += 1;
    const result = this.playBehavior();
    if (result && typeof result.then === "function") {
      result.then(() => { this.paused = false; }, () => {});
    }
    return result;
  }
  pause() {
    this.paused = true;
    this.emit("pause");
  }
  load() {
    this.loadCalls += 1;
    this.ended = false;
    this.error = null;
    this.currentTime = 0;
  }
}

function setup(options = {}) {
  const clock = fakeClock();
  const audio = new FakeAudio();
  const events = [];
  const recovery = createStreamRecovery(audio, {
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    now: clock.now,
    isVisible: () => true,
    onEvent: (type, detail) => events.push({ type, ...detail }),
    ...options
  });
  return { clock, audio, events, recovery };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

test("ligação: pause externo retoma e, se o buffer morrer, reconecta com load()", async () => {
  const { clock, audio, events, recovery } = setup();
  recovery.setSource("https://stream.example/live");
  recovery.userPlay();
  await flush();
  audio.readyState = 4;
  audio.emit("playing");
  audio.currentTime = 30;
  audio.emit("timeupdate");
  clock.advance(25000); // reprodução estável zera tentativas
  assert.equal(recovery.state().attempts, 0);

  // Ligação entra: o sistema pausa e mata a conexão.
  audio.pause();
  assert.ok(events.some((e) => e.type === "interrupted"));

  // Ligação termina: retomada simples toca o resto do buffer...
  clock.advance(900);
  await flush();
  audio.readyState = 4;
  audio.emit("playing");
  // ...e segundos depois o stream morto dispara error.
  clock.advance(3000);
  audio.error = { code: 2 };
  audio.paused = true;
  audio.emit("error");
  assert.ok(events.some((e) => e.type === "stream-died"));

  // Backoff curto e reconexão de verdade (src + load + play), sem reload da página.
  const loadsBefore = audio.loadCalls;
  clock.advance(1000);
  await flush();
  assert.equal(audio.loadCalls, loadsBefore + 1);
  assert.equal(audio.src, "https://stream.example/live");
  assert.ok(events.some((e) => e.type === "reconnecting"));
  audio.readyState = 4;
  audio.emit("playing");
  clock.advance(20000);
  assert.equal(recovery.state().attempts, 0);
  assert.equal(recovery.state().recovering, false);
});

test("pausa do usuário nunca retoma sozinha", async () => {
  const { clock, audio, recovery } = setup();
  recovery.setSource("https://stream.example/live");
  recovery.userPlay();
  await flush();
  audio.emit("playing");
  const plays = audio.playCalls;
  recovery.userPause();
  clock.advance(120000);
  await flush();
  assert.equal(audio.playCalls, plays);
  assert.equal(recovery.state().intent, "paused");
});

test("watchdog: 'tocando' com currentTime congelado reconecta", async () => {
  const { clock, audio, events, recovery } = setup();
  recovery.setSource("https://stream.example/live");
  recovery.userPlay();
  await flush();
  audio.emit("playing");
  audio.currentTime = 10;
  audio.emit("timeupdate");
  audio.readyState = 2; // sem dados futuros: stream morto silencioso
  const loadsBefore = audio.loadCalls;
  clock.advance(12000);
  await flush();
  assert.ok(events.some((e) => e.type === "watchdog"));
  assert.equal(audio.loadCalls, loadsBefore + 1);
});

test("retry limitado: desiste após maxAttempts sem loop infinito", async () => {
  const { clock, audio, events, recovery } = setup({ maxAttempts: 3 });
  audio.playBehavior = () => Promise.reject(new Error("network"));
  recovery.setSource("https://stream.example/live");
  recovery.userPlay();
  for (let i = 0; i < 10; i += 1) {
    clock.advance(40000);
    await flush();
  }
  assert.ok(events.some((e) => e.type === "giveup"));
  assert.equal(recovery.state().attempts, 3);
  const plays = audio.playCalls;
  clock.advance(300000);
  await flush();
  assert.equal(audio.playCalls, plays);
});

test("play do usuário com stream morto reconecta em vez de play() no buffer", async () => {
  const { clock, audio, recovery } = setup({ maxAttempts: 1 });
  audio.playBehavior = () => Promise.reject(new Error("network"));
  recovery.setSource("https://stream.example/live");
  recovery.userPlay();
  clock.advance(40000);
  await flush();
  assert.equal(recovery.state().deadStream, true);
  audio.playBehavior = () => Promise.resolve();
  const loadsBefore = audio.loadCalls;
  recovery.userPlay(); // toque no ▶ depois da falha
  await flush();
  assert.equal(audio.loadCalls, loadsBefore + 1);
});

test("nudge (voltar à página/rede) retoma só se o usuário queria ouvir", async () => {
  const { clock, audio, recovery } = setup();
  recovery.setSource("https://stream.example/live");
  recovery.userPlay();
  await flush();
  audio.emit("playing");
  audio.pause(); // interrupção externa
  clock.advance(900);
  await flush();
  const playsAfterResume = audio.playCalls;
  assert.ok(playsAfterResume >= 2);
  recovery.userPause();
  recovery.nudge("online");
  clock.advance(60000);
  await flush();
  assert.equal(audio.playCalls, playsAfterResume);
});

test("troca de estação: setSource com URL nova reconecta nela, não toca a antiga", async () => {
  const { audio, recovery } = setup();
  recovery.setSource("https://stream.example/radio-a");
  recovery.userPlay();
  await flush();
  audio.emit("playing");
  assert.equal(audio.src, "https://stream.example/radio-a");
  const loadsBefore = audio.loadCalls;

  // Usuário escolhe outra rádio: UI muda e chama setSource + userPlay.
  recovery.setSource("https://stream.example/radio-b");
  recovery.userPlay();
  await flush();
  assert.equal(audio.src, "https://stream.example/radio-b");
  assert.ok(audio.loadCalls > loadsBefore, "troca precisa de load() na fonte nova");
});
