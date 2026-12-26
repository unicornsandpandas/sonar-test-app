(() => {
  const CANDIDATE_FREQS = [18500, 17000, 15000, 12000, 9000, 6500];
  const MIN_TONES = 3;
  const MAX_TONES = 4;
  const FFT_SIZE = 4096;
  const CALIBRATION_MS = 2800;
  const DETECT_ON = 0.22;
  const DETECT_OFF = 0.12;
  const HOLD_FRAMES = 6;
  const TONE_LOCK_FLOOR = 0.0007;

  const els = {
    start: document.getElementById("start-btn"),
    stop: document.getElementById("stop-btn"),
    recal: document.getElementById("recal-btn"),
    volume: document.getElementById("volume"),
    runState: document.getElementById("run-state"),
    presence: document.getElementById("presence-status"),
    detail: document.getElementById("presence-detail"),
    notice: document.getElementById("notice"),
    micValue: document.getElementById("mic-level-value"),
    micBar: document.getElementById("mic-level-bar"),
    toneValue: document.getElementById("tone-level-value"),
    toneBar: document.getElementById("tone-level-bar"),
    deltaValue: document.getElementById("delta-level-value"),
    deltaBar: document.getElementById("delta-level-bar"),
    freq: document.getElementById("freq-readout"),
    canvas: document.getElementById("spectrum"),
    toneList: document.getElementById("tone-list"),
  };

  const ctx2d = els.canvas.getContext("2d");

  const session = {
    audio: null,
    stream: null,
    micSource: null,
    analyser: null,
    oscillators: [],
    masterGain: null,
    raf: 0,
    tones: [],
    calibratingUntil: 0,
    calibrationSamples: [],
    detected: false,
    hold: 0,
    timeData: null,
    freqData: null,
  };

  function setNotice(message, kind) {
    if (!message) {
      els.notice.hidden = true;
      els.notice.textContent = "";
      els.notice.className = "notice";
      return;
    }
    els.notice.hidden = false;
    els.notice.textContent = message;
    els.notice.className = kind === "error" ? "notice error" : "notice";
  }

  function setPresence(label, detail, mode) {
    els.presence.textContent = label;
    els.presence.className = "hero-status" + (mode ? " " + mode : "");
    els.detail.textContent = detail;
  }

  function setMeter(bar, valueEl, ratio) {
    const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
    bar.style.width = pct + "%";
    valueEl.textContent = pct + "%";
  }

  function permissionMessage(err) {
    const name = err && err.name;
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      return "Microphone permission was denied. Allow the microphone for this site in the browser address bar or site settings, then click Start sonar again.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return "No microphone was found. Plug in or enable a microphone, then try again.";
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return "The microphone is busy or could not be opened. Close other apps that may be using it, then try again.";
    }
    if (name === "SecurityError") {
      return "The browser blocked microphone access. Open this page from http://localhost, not as a local file.";
    }
    return "Could not start audio: " + (err && err.message ? err.message : "unknown error");
  }

  function binForFreq(freqHz, sampleRate) {
    return Math.round((freqHz * FFT_SIZE) / sampleRate);
  }

  function bandEnergy(freqData, centerBin, radius) {
    let sum = 0;
    let count = 0;
    const start = Math.max(1, centerBin - radius);
    const end = Math.min(freqData.length - 1, centerBin + radius);
    for (let i = start; i <= end; i += 1) {
      const mag = freqData[i] / 255;
      sum += mag * mag;
      count += 1;
    }
    return count ? sum / count : 0;
  }

  function rms(timeData) {
    let sum = 0;
    for (let i = 0; i < timeData.length; i += 1) {
      const v = (timeData[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / timeData.length);
  }

  function median(values) {
    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function formatFreqs(tones) {
    if (!tones.length) return "Tones: —";
    return "Tones: " + tones.map((tone) => tone.freqHz + " Hz").join(" · ");
  }

  function renderToneList(readings) {
    if (!session.tones.length) {
      els.toneList.innerHTML = "<p class=\"meter-note\">Per-tone echoes appear after start.</p>";
      return;
    }
    els.toneList.innerHTML = session.tones
      .map((tone, index) => {
        const reading = readings && readings[index];
        const echoPct = reading ? Math.round(Math.min(1, Math.sqrt(reading.energy) * 4.5) * 100) : 0;
        const deltaPct = reading ? Math.round(Math.min(1, reading.score) * 100) : 0;
        const lock = tone.locked ? "locked" : "weak";
        return (
          "<article class=\"tone-chip\">" +
          "<strong>" +
          tone.freqHz +
          " Hz</strong>" +
          "<span>" +
          lock +
          "</span>" +
          "<span>echo " +
          echoPct +
          "%</span>" +
          "<span>Δ " +
          deltaPct +
          "%</span>" +
          "</article>"
        );
      })
      .join("");
  }

  function drawSpectrum(freqData, sampleRate, tones) {
    const { width, height } = els.canvas;
    ctx2d.clearRect(0, 0, width, height);
    ctx2d.fillStyle = "#08141e";
    ctx2d.fillRect(0, 0, width, height);

    const maxHz = Math.min(20000, sampleRate / 2);
    const bins = Math.min(freqData.length, Math.floor((maxHz / sampleRate) * FFT_SIZE));
    ctx2d.beginPath();
    for (let i = 1; i < bins; i += 1) {
      const x = (i / bins) * width;
      const y = height - (freqData[i] / 255) * (height - 8) - 4;
      if (i === 1) ctx2d.moveTo(x, y);
      else ctx2d.lineTo(x, y);
    }
    ctx2d.strokeStyle = "#3ee0c5";
    ctx2d.lineWidth = 2;
    ctx2d.stroke();

    tones.forEach((tone) => {
      const x = (tone.freqHz / maxHz) * width;
      ctx2d.strokeStyle = tone.locked ? "#f0b429" : "#8aa4b8";
      ctx2d.beginPath();
      ctx2d.moveTo(x, 0);
      ctx2d.lineTo(x, height);
      ctx2d.stroke();
    });
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function makeToneState(freqHz) {
    return {
      freqHz,
      baseline: 0,
      noise: 0.0008,
      locked: false,
    };
  }

  function stopOscillators() {
    session.oscillators.forEach((osc) => {
      try {
        osc.stop();
      } catch (_) {
        /* already stopped */
      }
      try {
        osc.disconnect();
      } catch (_) {
        /* already disconnected */
      }
    });
    session.oscillators = [];
  }

  function startSimultaneousTones(freqs) {
    stopOscillators();
    const perToneGain = 1 / Math.sqrt(Math.max(freqs.length, 1));
    freqs.forEach((freqHz) => {
      const osc = session.audio.createOscillator();
      const gain = session.audio.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freqHz, session.audio.currentTime);
      gain.gain.value = perToneGain;
      osc.connect(gain);
      gain.connect(session.masterGain);
      osc.start();
      session.oscillators.push(osc);
    });
  }

  async function measureTone(freqHz) {
    session.oscillators[0].frequency.setValueAtTime(freqHz, session.audio.currentTime);
    await wait(220);
    session.analyser.getByteFrequencyData(session.freqData);
    const bin = binForFreq(freqHz, session.audio.sampleRate);
    const tone = bandEnergy(session.freqData, bin, 2);
    const floor = bandEnergy(session.freqData, Math.max(4, bin - 18), 3);
    return { tone, snr: tone / Math.max(floor, 1e-6) };
  }

  async function pickFrequencies() {
    const nyquist = session.audio.sampleRate / 2;
    const probe = session.audio.createOscillator();
    const probeGain = session.audio.createGain();
    probe.type = "sine";
    probeGain.gain.value = 1;
    probe.connect(probeGain);
    probeGain.connect(session.masterGain);
    probe.start();
    session.oscillators = [probe];

    const readings = [];
    for (const freq of CANDIDATE_FREQS) {
      if (freq >= nyquist - 500) continue;
      const reading = await measureTone(freq);
      readings.push({ freq, ...reading });
    }
    stopOscillators();

    const ranked = readings.slice().sort((a, b) => b.snr - a.snr || b.tone - a.tone);
    const locked = ranked.filter((item) => item.snr >= 4 && item.tone >= 0.002);
    const chosen = [];
    locked.forEach((item) => {
      if (chosen.length < MAX_TONES) chosen.push(item.freq);
    });
    ranked.forEach((item) => {
      if (chosen.length < MIN_TONES && !chosen.includes(item.freq)) chosen.push(item.freq);
    });
    if (!chosen.length) {
      CANDIDATE_FREQS.slice(-MIN_TONES).forEach((freq) => chosen.push(freq));
    }
    return chosen.sort((a, b) => b - a);
  }

  function readToneEnergies() {
    const sampleRate = session.audio.sampleRate;
    return session.tones.map((tone) =>
      bandEnergy(session.freqData, binForFreq(tone.freqHz, sampleRate), 2)
    );
  }

  function combinedEchoLevel(energies) {
    if (!energies.length) return 0;
    const meanSq = energies.reduce((sum, energy) => sum + energy, 0) / energies.length;
    return Math.sqrt(meanSq);
  }

  function toneScore(tone, energy) {
    const delta = Math.abs(energy - tone.baseline);
    return delta / Math.max(tone.noise * 6, tone.baseline * 0.35, 0.0008);
  }

  function combinedChange(energies) {
    const usable = [];
    session.tones.forEach((tone, index) => {
      if (tone.locked || energies[index] > TONE_LOCK_FLOOR || tone.baseline > TONE_LOCK_FLOOR) {
        usable.push(toneScore(tone, energies[index]));
      }
    });
    const scores = usable.length ? usable : session.tones.map((tone, index) => toneScore(tone, energies[index]));
    if (!scores.length) return 0;
    const meanSq = scores.reduce((sum, score) => sum + score * score, 0) / scores.length;
    return Math.sqrt(meanSq);
  }

  function beginCalibration() {
    session.calibrationSamples = [];
    session.calibratingUntil = performance.now() + CALIBRATION_MS;
    session.detected = false;
    session.hold = 0;
    els.runState.textContent = "Calibrating";
    setPresence(
      "NOT DETECTED",
      "Stay still. Measuring an empty-scene baseline for each tone.",
      "waiting"
    );
  }

  function finishCalibration() {
    session.tones.forEach((tone, index) => {
      const samples = session.calibrationSamples.map((frame) => frame[index]);
      if (samples.length < 8) {
        tone.baseline = 0.002;
        tone.noise = 0.001;
      } else {
        tone.baseline = median(samples);
        const deviations = samples.map((value) => Math.abs(value - tone.baseline));
        tone.noise = Math.max(median(deviations) * 1.8, tone.baseline * 0.08, 0.0004);
      }
      tone.locked = tone.baseline > TONE_LOCK_FLOOR;
    });
    els.runState.textContent = "Listening";
    setPresence(
      "NOT DETECTED",
      "Watching the combined echo change across all tones. Move in front of the laptop to test.",
      ""
    );
    renderToneList();
  }

  function tick() {
    if (!session.analyser) return;
    session.analyser.getByteTimeDomainData(session.timeData);
    session.analyser.getByteFrequencyData(session.freqData);

    const sampleRate = session.audio.sampleRate;
    const mic = rms(session.timeData);
    const energies = readToneEnergies();
    const now = performance.now();

    setMeter(els.micBar, els.micValue, Math.min(1, mic * 3.2));
    setMeter(els.toneBar, els.toneValue, Math.min(1, combinedEchoLevel(energies) * 4.5));
    drawSpectrum(session.freqData, sampleRate, session.tones);

    if (now < session.calibratingUntil) {
      session.calibrationSamples.push(energies);
      setMeter(els.deltaBar, els.deltaValue, 0);
      renderToneList(
        energies.map((energy) => ({
          energy,
          score: 0,
        }))
      );
      session.raf = requestAnimationFrame(tick);
      return;
    }

    if (session.calibrationSamples.length) {
      finishCalibration();
      session.calibrationSamples = [];
    }

    const readings = session.tones.map((tone, index) => ({
      energy: energies[index],
      score: toneScore(tone, energies[index]),
    }));
    const score = combinedChange(energies);
    setMeter(els.deltaBar, els.deltaValue, Math.min(1, score));
    renderToneList(readings);

    const lockedCount = session.tones.filter((tone) => tone.locked).length;
    const heardNow = energies.some((energy) => energy > TONE_LOCK_FLOOR);
    if (!lockedCount && !heardNow) {
      setNotice(
        "The microphone is not hearing the emitted tones. Unmute the laptop, raise speaker volume, and keep the mic uncovered. Detection will be unreliable until tone lock returns.",
        "warn"
      );
    } else if (els.notice.dataset.sticky !== "1") {
      setNotice("");
    }

    if (score >= DETECT_ON) session.hold += 1;
    else if (score <= DETECT_OFF) session.hold = Math.max(0, session.hold - 1);

    if (!session.detected && session.hold >= HOLD_FRAMES) session.detected = true;
    if (session.detected && session.hold === 0) session.detected = false;

    if (session.detected) {
      setPresence(
        "DETECTED",
        "The combined echo changed. Someone or something moved in front of the laptop.",
        "detected"
      );
    } else {
      setPresence("NOT DETECTED", "Combined echo is close to the calibrated baselines.", "");
    }

    session.raf = requestAnimationFrame(tick);
  }

  async function start() {
    setNotice("");
    els.notice.dataset.sticky = "0";
    els.start.disabled = true;
    els.runState.textContent = "Requesting mic";
    setPresence("NOT DETECTED", "Waiting for microphone permission…", "waiting");

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw Object.assign(new Error("This browser does not support microphone capture."), {
          name: "SecurityError",
        });
      }

      session.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
        video: false,
      });

      session.audio = new AudioContext();
      if (session.audio.state === "suspended") await session.audio.resume();

      session.analyser = session.audio.createAnalyser();
      session.analyser.fftSize = FFT_SIZE;
      session.analyser.smoothingTimeConstant = 0.35;
      session.timeData = new Uint8Array(session.analyser.fftSize);
      session.freqData = new Uint8Array(session.analyser.frequencyBinCount);

      session.micSource = session.audio.createMediaStreamSource(session.stream);
      session.micSource.connect(session.analyser);

      session.masterGain = session.audio.createGain();
      session.masterGain.gain.value = Number(els.volume.value);
      session.masterGain.connect(session.audio.destination);

      els.runState.textContent = "Probing tones";
      setPresence(
        "NOT DETECTED",
        "Checking which tones this laptop speaker and microphone can hear.",
        "waiting"
      );
      const freqs = await pickFrequencies();
      session.tones = freqs.map(makeToneState);
      startSimultaneousTones(freqs);
      els.freq.textContent = formatFreqs(session.tones);
      renderToneList();

      els.stop.disabled = false;
      els.recal.disabled = false;
      beginCalibration();
      session.raf = requestAnimationFrame(tick);
    } catch (err) {
      await stop(false);
      els.start.disabled = false;
      els.runState.textContent = "Blocked";
      setPresence("NOT DETECTED", "Sonar did not start.", "waiting");
      setNotice(permissionMessage(err), "error");
      els.notice.dataset.sticky = "1";
    }
  }

  async function stop(resetUi = true) {
    if (session.raf) cancelAnimationFrame(session.raf);
    session.raf = 0;
    stopOscillators();
    if (session.stream) session.stream.getTracks().forEach((track) => track.stop());
    if (session.audio) await session.audio.close().catch(() => {});

    session.audio = null;
    session.stream = null;
    session.micSource = null;
    session.analyser = null;
    session.masterGain = null;
    session.tones = [];
    session.detected = false;
    session.hold = 0;
    session.calibrationSamples = [];

    if (resetUi) {
      els.start.disabled = false;
      els.stop.disabled = true;
      els.recal.disabled = true;
      els.runState.textContent = "Idle";
      els.freq.textContent = "Tones: —";
      setMeter(els.micBar, els.micValue, 0);
      setMeter(els.toneBar, els.toneValue, 0);
      setMeter(els.deltaBar, els.deltaValue, 0);
      renderToneList();
      setPresence(
        "NOT DETECTED",
        "Start sonar, allow the microphone, then stay still while it calibrates.",
        ""
      );
    }
  }

  renderToneList();
  els.start.addEventListener("click", start);
  els.stop.addEventListener("click", () => stop(true));
  els.recal.addEventListener("click", () => {
    if (session.analyser) beginCalibration();
  });
  els.volume.addEventListener("input", () => {
    if (session.masterGain) session.masterGain.gain.value = Number(els.volume.value);
  });
})();
