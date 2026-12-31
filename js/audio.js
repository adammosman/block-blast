const PREFS_KEY = 'blockblast.prefs.v1';

// Pentatonic C major scale (C5, D5, E5, G5, A5, C6, D6, E6, G6)
const PENTATONIC_HZ = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98];

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { sound: true, haptics: true };
    const parsed = JSON.parse(raw);
    return {
      sound: parsed.sound !== false,
      haptics: parsed.haptics !== false,
    };
  } catch {
    return { sound: true, haptics: true };
  }
}

function savePrefs(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}

export function createAudioAndHaptics() {
  const prefs = loadPrefs();
  let ctx = null;
  let lastHoverHaptic = 0;

  function ensureContext() {
    if (!prefs.sound) return null;
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function unlock() {
    if (prefs.sound) {
      ensureContext();
    }
  }

  function vibrate(pattern) {
    if (!prefs.haptics) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore browsers blocking vibration.
      }
    }
  }

  function playTone({ freq, endFreq = null, duration = 0.08, type = 'sine', gain = 0.14, delay = 0 }) {
    const audio = ensureContext();
    if (!audio) return;
    const now = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const amp = audio.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
    }

    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + 0.008);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(amp);
    amp.connect(audio.destination);
    osc.start(now);
    osc.stop(now + duration + 0.015);
  }

  return {
    get soundEnabled() {
      return prefs.sound;
    },
    get hapticsEnabled() {
      return prefs.haptics;
    },
    unlock,
    toggleSound() {
      prefs.sound = !prefs.sound;
      savePrefs(prefs);
      if (prefs.sound) {
        ensureContext();
        playTone({ freq: 523.25, endFreq: 659.25, duration: 0.07, type: 'triangle', gain: 0.09 });
      }
      return prefs.sound;
    },
    toggleHaptics() {
      prefs.haptics = !prefs.haptics;
      savePrefs(prefs);
      if (prefs.haptics) vibrate(10);
      return prefs.haptics;
    },
    pickup(magical = false) {
      if (magical) {
        playTone({ freq: 783.99, endFreq: 1174.66, duration: 0.09, type: 'sine', gain: 0.075 });
        playTone({ freq: 1567.98, duration: 0.07, type: 'sine', gain: 0.032, delay: 0.025 });
      } else {
        playTone({ freq: 340, endFreq: 490, duration: 0.055, type: 'sine', gain: 0.08 });
      }
      vibrate(8);
    },
    hoverSnap() {
      const now = performance.now();
      if (now - lastHoverHaptic < 42) return;
      lastHoverHaptic = now;
      vibrate(5);
    },
    place(magical = false) {
      // Crisp wooden "thock" using a quick triangle pitch drop + soft body click.
      playTone({ freq: 240, endFreq: 95, duration: 0.075, type: 'triangle', gain: 0.16 });
      playTone({ freq: 620, endFreq: 260, duration: 0.032, type: 'sine', gain: 0.06 });
      if (magical) {
        playTone({ freq: 1046.5, endFreq: 1318.51, duration: 0.12, type: 'sine', gain: 0.045, delay: 0.015 });
        playTone({ freq: 1567.98, duration: 0.1, type: 'sine', gain: 0.028, delay: 0.04 });
      }
      vibrate(16);
    },
    invalidDrop() {
      playTone({ freq: 170, endFreq: 115, duration: 0.09, type: 'sine', gain: 0.08 });
    },
    clear({ linesCleared, combo, isAllClear, magical = false }) {
      const baseIdx = Math.min(Math.max(0, combo - 1), PENTATONIC_HZ.length - 3);
      const root = PENTATONIC_HZ[baseIdx];
      const third = PENTATONIC_HZ[Math.min(baseIdx + 2, PENTATONIC_HZ.length - 1)];
      const fifth = PENTATONIC_HZ[Math.min(baseIdx + 4, PENTATONIC_HZ.length - 1)];

      playTone({ freq: root, duration: 0.2, type: 'triangle', gain: 0.13, delay: 0 });
      playTone({ freq: root * 2, duration: 0.18, type: 'sine', gain: 0.045, delay: 0.01 });

      if (linesCleared >= 2 || combo >= 2) {
        playTone({ freq: third, duration: 0.22, type: 'triangle', gain: 0.11, delay: 0.045 });
      }
      if (linesCleared >= 3 || combo >= 3) {
        playTone({ freq: fifth, duration: 0.28, type: 'triangle', gain: 0.11, delay: 0.09 });
      }
      if (magical) {
        const twinkle = [1046.5, 1318.51, 1567.98, 2093.0];
        twinkle.forEach((f, i) => {
          playTone({ freq: f, duration: 0.22, type: 'sine', gain: 0.04, delay: 0.02 + i * 0.042 });
        });
      }
      if (isAllClear) {
        const arp = [523.25, 659.25, 783.99, 1046.5, 1318.51];
        arp.forEach((f, i) => {
          playTone({ freq: f, duration: 0.34, type: 'triangle', gain: 0.1, delay: 0.05 + i * 0.055 });
        });
      }

      if (isAllClear || linesCleared >= 2 || combo >= 2) {
        vibrate([25, 25, 40, 25, 55]);
      } else {
        vibrate([20, 30, 35]);
      }
    },
    gameOver() {
      const notes = [392.0, 349.23, 311.13, 261.63];
      notes.forEach((f, i) => {
        playTone({ freq: f, duration: 0.28, type: 'triangle', gain: 0.09, delay: i * 0.09 });
      });
      vibrate([40, 50, 80]);
    },
    restart() {
      playTone({ freq: 440, endFreq: 587.33, duration: 0.08, type: 'triangle', gain: 0.08 });
      vibrate(10);
    },
  };
}
