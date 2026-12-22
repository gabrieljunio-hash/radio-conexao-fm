/*
 * Conexão FM — recuperação de stream ao vivo.
 *
 * Problema que isto resolve: uma interrupção externa (ligação telefônica,
 * outro app pegando o áudio, perda de rede) pausa o <audio> e costuma matar
 * a conexão do stream. Ao voltar, um play() simples toca só o resto do
 * buffer por alguns segundos e depois o áudio morre (waiting/stalled/ended/
 * error) sem ninguém reconectar — o usuário tinha que recarregar a página.
 *
 * Estratégia (a mesma dos players consolidados):
 *  - guardar a INTENÇÃO do usuário (querendo ouvir x pausado por ele);
 *  - pause não solicitado => tentar retomar; se o stream morrer em seguida,
 *    reconectar de verdade (src + load() + play()), não só play();
 *  - watchdog de currentTime: "tocando" sem o tempo avançar = stream morto;
 *  - retry com backoff limitado (sem loop infinito) em error/ended/stall;
 *  - retomar ao voltar a visibilidade/foco e ao recuperar a rede (online);
 *  - só zerar o contador de tentativas depois de reprodução estável, para o
 *    "toca um pouco e para" não resetar a recuperação.
 */
(function (global) {
  "use strict";

  var DEFAULTS = {
    maxAttempts: 6,
    resumeDelayMs: 900,
    stallTimeoutMs: 8000,
    watchdogIntervalMs: 2000,
    stablePlaybackMs: 20000,
    backoffBaseMs: 1000,
    backoffCapMs: 30000
  };

  function createStreamRecovery(audio, options) {
    var opts = {};
    var key;
    for (key in DEFAULTS) opts[key] = DEFAULTS[key];
    options = options || {};
    for (key in options) opts[key] = options[key];

    var setTimer = opts.setTimeout || setTimeout;
    var clearTimer = opts.clearTimeout || clearTimeout;
    var setTick = opts.setInterval || setInterval;
    var clearTick = opts.clearInterval || clearInterval;
    var now = opts.now || function () { return Date.now(); };
    var isVisible = opts.isVisible || function () {
      return typeof document === "undefined" || document.visibilityState !== "hidden";
    };
    var onEvent = typeof opts.onEvent === "function" ? opts.onEvent : function () {};

    var streamUrl = "";
    var intent = "paused"; // "playing" = usuário quer ouvir; "paused" = pausou ele
    var wasPlaying = false; // já houve 'playing' desde o último play do usuário
    var attempts = 0;
    var recovering = false;
    var suppressPause = false;
    var destroyed = false;
    var retryTimer = null;
    var stallTimer = null;
    var stableTimer = null;
    var watchdog = null;
    var lastTime = 0;
    var lastProgressAt = 0;
    var deadStream = false; // stream morreu; próximo play precisa reconectar
    var connecting = false; // load()/play() de reconexão em andamento
    var gaveUp = false;

    function emit(type, detail) {
      try { onEvent(type, detail || {}); } catch (e) { /* UI não pode quebrar a recuperação */ }
    }

    function clearRetry() {
      if (retryTimer !== null) { clearTimer(retryTimer); retryTimer = null; }
    }
    function clearStall() {
      if (stallTimer !== null) { clearTimer(stallTimer); stallTimer = null; }
    }
    function clearStable() {
      if (stableTimer !== null) { clearTimer(stableTimer); stableTimer = null; }
    }

    function backoffDelay() {
      return Math.min(opts.backoffCapMs, opts.backoffBaseMs * Math.pow(2, Math.max(0, attempts - 1)));
    }

    function giveUp(reason) {
      if (gaveUp) return;
      gaveUp = true;
      recovering = false;
      connecting = false;
      deadStream = true;
      clearRetry(); clearStall(); clearStable();
      emit("giveup", { reason: reason, attempts: attempts });
    }

    // Reconexão de verdade: nova conexão com o stream, não play() no buffer morto.
    function reconnect(reason) {
      if (destroyed || intent !== "playing" || !streamUrl) return Promise.resolve();
      if (attempts >= opts.maxAttempts) { giveUp(reason); return Promise.resolve(); }
      attempts += 1;
      recovering = true;
      connecting = true;
      deadStream = false;
      clearRetry(); clearStall(); clearStable();
      emit("reconnecting", { reason: reason, attempt: attempts });
      suppressPause = true;
      try {
        audio.src = streamUrl;
        if (typeof audio.load === "function") audio.load();
      } catch (e) { /* segue para o play */ }
      suppressPause = false;
      lastTime = 0;
      lastProgressAt = now();
      var result;
      try { result = audio.play(); } catch (e) { result = Promise.reject(e); }
      if (result && typeof result.catch === "function") {
        result.catch(function (error) {
          connecting = false;
          if (destroyed || intent !== "playing") return;
          if (error && error.name === "NotAllowedError") { giveUp("not-allowed"); return; }
          scheduleRetry(reason);
        });
      }
      armStallTimer(reason);
      return result && typeof result.then === "function" ? result : Promise.resolve();
    }

    function scheduleRetry(reason) {
      if (destroyed || intent !== "playing" || retryTimer !== null) return;
      if (attempts >= opts.maxAttempts) { giveUp(reason); return; }
      recovering = true;
      var delay = attempts === 0 ? opts.resumeDelayMs : backoffDelay();
      emit("retry-scheduled", { reason: reason, attempt: attempts + 1, delayMs: delay });
      retryTimer = setTimer(function () {
        retryTimer = null;
        if (destroyed || intent !== "playing") return;
        if (!isVisible()) { scheduleRetry(reason); return; }
        reconnect(reason);
      }, delay);
    }

    // Retomada pós-interrupção: primeiro play() simples (conexão pode ter
    // sobrevivido); se morrer logo depois, error/ended/watchdog reconectam.
    function resumeAfterInterruption(reason) {
      if (destroyed || intent !== "playing" || !streamUrl || retryTimer !== null) return;
      if (!audio.paused && !deadStream) return;
      if (deadStream || audio.ended || audio.error) { scheduleRetry(reason); return; }
      recovering = true;
      emit("resuming", { reason: reason });
      retryTimer = setTimer(function () {
        retryTimer = null;
        if (destroyed || intent !== "playing" || !audio.paused) return;
        if (!isVisible()) { resumeAfterInterruption(reason); return; }
        var result;
        try { result = audio.play(); } catch (e) { result = Promise.reject(e); }
        if (result && typeof result.catch === "function") {
          result.catch(function (error) {
            if (destroyed || intent !== "playing") return;
            if (error && error.name === "NotAllowedError") { giveUp("not-allowed"); return; }
            scheduleRetry(reason);
          });
        }
        armStallTimer(reason);
      }, opts.resumeDelayMs);
    }

    function armStallTimer(reason) {
      clearStall();
      stallTimer = setTimer(function () {
        stallTimer = null;
        if (destroyed || intent !== "playing") return;
        var progressed = now() - lastProgressAt < opts.stallTimeoutMs;
        if (!progressed && (audio.paused || audio.readyState < 3)) {
          deadStream = true;
          scheduleRetry(reason || "stall");
        }
      }, opts.stallTimeoutMs);
    }

    function markProgress() {
      var t = Number(audio.currentTime) || 0;
      if (t !== lastTime) {
        lastTime = t;
        lastProgressAt = now();
      }
    }

    function onPlaying() {
      wasPlaying = true;
      connecting = false;
      gaveUp = false;
      deadStream = false;
      lastTime = Number(audio.currentTime) || 0;
      lastProgressAt = now();
      clearStall();
      emit("playing", { attempt: attempts });
      // Só considera recuperado depois de tocar estável: o resto do buffer
      // pós-ligação dispara 'playing' mas morre segundos depois.
      clearStable();
      stableTimer = setTimer(function () {
        stableTimer = null;
        if (intent === "playing" && !audio.paused) {
          attempts = 0;
          recovering = false;
          emit("stable", {});
        }
      }, opts.stablePlaybackMs);
    }

    function onPause() {
      clearStable();
      if (suppressPause || destroyed) return;
      if (connecting || retryTimer !== null) return; // pause do próprio load()/retry
      if (intent !== "playing") return; // pausa do usuário (ou estado inicial)
      if (!wasPlaying && !recovering) return; // nunca tocou: não é interrupção
      emit("interrupted", {});
      resumeAfterInterruption("pause");
    }

    function onFailure(reason) {
      connecting = false;
      clearStable();
      if (destroyed || intent !== "playing") return;
      if (!wasPlaying && !recovering && attempts === 0) {
        // Falha na primeira conexão: quem chamou play() trata o erro inicial.
        deadStream = true;
        emit("initial-failure", { reason: reason });
        return;
      }
      deadStream = true;
      emit("stream-died", { reason: reason, attempt: attempts });
      scheduleRetry(reason);
    }

    function onWaiting() {
      if (intent !== "playing") return;
      emit("waiting", {});
      armStallTimer("waiting");
    }

    function onTimeUpdate() {
      markProgress();
      if (intent === "playing" && !audio.paused) clearStall();
    }

    function watchdogTick() {
      if (destroyed || intent !== "playing" || audio.paused || audio.ended) return;
      var before = lastTime;
      markProgress();
      var frozenFor = now() - lastProgressAt;
      if (lastTime === before && frozenFor >= opts.stallTimeoutMs && audio.readyState < 3) {
        deadStream = true;
        emit("watchdog", { frozenForMs: frozenFor });
        scheduleRetry("watchdog");
      }
    }

    var listeners = [
      ["playing", onPlaying],
      ["pause", onPause],
      ["error", function () { onFailure("error"); }],
      ["ended", function () { onFailure("ended"); }],
      ["waiting", onWaiting],
      ["stalled", onWaiting],
      ["timeupdate", onTimeUpdate]
    ];
    listeners.forEach(function (pair) { audio.addEventListener(pair[0], pair[1]); });
    watchdog = setTick(watchdogTick, opts.watchdogIntervalMs);

    return {
      // Troca de estação / nova fonte: zera a recuperação.
      setSource: function (url) {
        streamUrl = String(url || "");
        attempts = 0;
        recovering = false;
        connecting = false;
        gaveUp = false;
        wasPlaying = false;
        // Troca de estação: o <audio> ainda aponta para a rádio anterior.
        // Marcar como morto força o userPlay() a reconectar na fonte nova,
        // em vez de dar play() no stream antigo (ícone mudava, som não).
        deadStream = Boolean(streamUrl && audio.src && audio.src !== streamUrl);
        clearRetry(); clearStall(); clearStable();
      },
      getSource: function () { return streamUrl; },
      // Usuário apertou play (ou escolheu a estação). Se o stream está morto,
      // reconecta em vez de play() no buffer — é o que dispensa recarregar a página.
      userPlay: function () {
        intent = "playing";
        attempts = 0;
        gaveUp = false;
        if (!streamUrl && audio.src) streamUrl = audio.src;
        if (deadStream || audio.ended || audio.error || !audio.src) {
          return reconnect("user-play");
        }
        var result;
        try { result = audio.play(); } catch (e) { result = Promise.reject(e); }
        if (result && typeof result.catch === "function") {
          result.catch(function () { /* quem chamou trata a falha inicial */ });
        }
        return result;
      },
      // Usuário pausou: nunca retomar sozinho depois disso.
      userPause: function () {
        intent = "paused";
        recovering = false;
        clearRetry(); clearStall(); clearStable();
        suppressPause = true;
        try { audio.pause(); } catch (e) { /* noop */ }
        suppressPause = false;
      },
      // Parar de vez (botão stop): intenção pausada e fonte esquecida.
      userStop: function () {
        intent = "paused";
        recovering = false;
        wasPlaying = false;
        // Troca de estação: o <audio> ainda aponta para a rádio anterior.
        // Marcar como morto força o userPlay() a reconectar na fonte nova,
        // em vez de dar play() no stream antigo (ícone mudava, som não).
        deadStream = Boolean(streamUrl && audio.src && audio.src !== streamUrl);
        clearRetry(); clearStall(); clearStable();
      },
      // Voltar à página / rede de volta: retomar se o usuário queria ouvir.
      nudge: function (reason) {
        if (destroyed || intent !== "playing") return;
        if (audio.paused || deadStream || audio.ended || audio.error) {
          resumeAfterInterruption(reason || "nudge");
        }
      },
      state: function () {
        return {
          intent: intent,
          attempts: attempts,
          recovering: recovering,
          deadStream: deadStream,
          wasPlaying: wasPlaying
        };
      },
      destroy: function () {
        destroyed = true;
        clearRetry(); clearStall(); clearStable();
        if (watchdog !== null) { clearTick(watchdog); watchdog = null; }
        listeners.forEach(function (pair) {
          if (typeof audio.removeEventListener === "function") audio.removeEventListener(pair[0], pair[1]);
        });
      }
    };
  }

  var api = { createStreamRecovery: createStreamRecovery };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.ConexaoFmStreamRecovery = api;
})(typeof window !== "undefined" ? window : globalThis);
