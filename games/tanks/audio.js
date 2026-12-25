/* 坦克大作战 · 网页版 音效模块 v3
 * 纯 Web Audio API 合成，无需外部音频文件，双击/离线/部署都能响。
 * 改动：音量整体调大 + 主增益/压缩器防爆音；移动端触发震动。
 */
(function () {
  "use strict";

  let ctx = null;
  let master = null;
  let enabled = true;
  let vibrateEnabled = true;

  function createCtx() {
    if (!enabled) return null;
    if (!ctx) {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        ctx = new AudioCtx();
        // 主增益 + 压缩器，避免多个音叠加爆音，整体也更响
        const comp = ctx.createDynamicsCompressor();
        master = ctx.createGain();
        master.gain.value = 0.85;
        comp.connect(master);
        master.connect(ctx.destination);
        ctx._comp = comp;
      } catch (e) {
        return null;
      }
    }
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(function () {});
    }
    return ctx;
  }

  function out() { return ctx ? ctx._comp : null; }

  function unlock() { createCtx(); }
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
  window.addEventListener("touchstart", unlock);

  window.setAudioEnabled = function (v) {
    enabled = !!v;
    if (enabled) createCtx();
  };
  window.setVibrateEnabled = function (v) { vibrateEnabled = !!v; };
  window.isAudioEnabled = function () { return enabled; };
  window.isVibrateEnabled = function () { return vibrateEnabled; };

  function vibrate(pattern) {
    if (vibrateEnabled && navigator.vibrate) {
      try { navigator.vibrate(pattern); } catch (e) {}
    }
  }

  function makeNoiseBuffer() {
    if (!ctx) return null;
    const len = Math.floor(ctx.sampleRate * 0.6);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  function playOsc(freq, type, dur, vol, slideTo, when) {
    const c = createCtx();
    if (!c) return;
    const t0 = c.currentTime + (when || 0);
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type || "square";
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol || 0.18, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(out());
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  window.SFX = {
    shoot: function () {
      playOsc(720, "square", 0.09, 0.16, 180);
    },
    hit: function () {
      playOsc(520, "triangle", 0.06, 0.18, 880);
    },
    explosion: function () {
      const c = createCtx();
      if (!c) return;
      const buf = makeNoiseBuffer();
      if (!buf) return;
      const src = c.createBufferSource();
      src.buffer = buf;
      const gain = c.createGain();
      const filter = c.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(1200, c.currentTime);
      filter.frequency.exponentialRampToValueAtTime(120, c.currentTime + 0.4);
      gain.gain.setValueAtTime(0.32, c.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.4);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(out());
      src.start(c.currentTime);
      src.stop(c.currentTime + 0.45);
      vibrate([50, 30, 50]);
    },
    powerup: function (type) {
      if (type === "shield") {
        playOsc(620, "sine", 0.2, 0.2, 1320);
        vibrate([30]);
      } else if (type === "bomb") {
        playOsc(220, "sawtooth", 0.3, 0.18, 60);
        playOsc(330, "square", 0.3, 0.12, 880);
        vibrate([70, 20, 70]);
      } else if (type === "curse") {
        playOsc(180, "sawtooth", 0.35, 0.16, 90);
        playOsc(120, "square", 0.35, 0.1, 60);
      } else {
        playOsc(440, "square", 0.22, 0.18, 1760);
        vibrate([30]);
      }
    },
    damage: function () {
      playOsc(150, "sawtooth", 0.14, 0.22, 80);
      vibrate([70, 30, 70]);
    },
    bulletTime: function () {
      playOsc(900, "sine", 0.5, 0.16, 120);
    },
    win: function () {
      const c = createCtx();
      if (!c) return;
      [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
        playOsc(f, "square", 0.3, 0.18, null, i * 0.09);
      });
      vibrate([30, 30, 30, 30, 30]);
    },
    lose: function () {
      const c = createCtx();
      if (!c) return;
      [880, 698.46, 587.33, 392].forEach(function (f, i) {
        playOsc(f, "sawtooth", 0.4, 0.2, null, i * 0.13);
      });
      vibrate([90, 40, 90, 40, 130]);
    },
    ui: function () {
      playOsc(900, "sine", 0.05, 0.1, 900);
    },
    combo: function (n) {
      playOsc(440 + n * 40, "square", 0.08, 0.16, 880 + n * 40);
    }
  };
})();
