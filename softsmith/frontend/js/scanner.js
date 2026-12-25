(function () {
  const SOUND_KEY = 'ss_scan_sound';
  const HTML5_QRCODE_CDN = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';
  const activeScanners = new Set();
  let libPromise = null;

  function isSoundEnabled() {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  }

  function setSoundEnabled(enabled) {
    localStorage.setItem(SOUND_KEY, enabled ? 'on' : 'off');
  }

  function playBeep() {
    if (!isSoundEnabled()) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1040, ctx.currentTime);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.14);
    } catch {
      // Audio playback blocked or unavailable
    }
  }

  function loadHtml5Qrcode() {
    if (window.Html5Qrcode) return Promise.resolve();
    if (libPromise) return libPromise;
    libPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = HTML5_QRCODE_CDN;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        libPromise = null;
        reject(new Error('Gagal memuat pustaka scanner kamera.'));
      };
      document.head.appendChild(s);
    });
    return libPromise;
  }

  function stopAllScanners() {
    for (const stop of activeScanners) {
      try {
        stop();
      } catch {
        // ignore cleanup error
      }
    }
    activeScanners.clear();
  }

  function initScanner({ container, onDetected }) {
    if (!container) return null;
    let stream = null;
    let rafId = null;
    let html5Scanner = null;
    let lastCode = '';
    let lastTime = 0;
    const readerId = `ss-qr-${Math.random().toString(36).slice(2, 9)}`;

    container.innerHTML = `
      <div class="scanner-box">
        <video class="scanner-video" autoplay playsinline muted hidden></video>
        <div id="${readerId}" hidden style="width:100%;border-radius:var(--radius-sm);overflow:hidden;"></div>
        <p class="field-hint" data-scanner-status style="margin:0;">Kamera belum aktif. Klik Mulai Scan atau ketik barcode manual.</p>
        <div class="scanner-controls">
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary btn-sm" data-scan-start>Mulai Scan Kamera</button>
            <button type="button" class="btn btn-ghost btn-sm" data-scan-stop hidden>Hentikan Kamera</button>
          </div>
          <label style="display:inline-flex;align-items:center;gap:6px;font-size:0.84rem;color:var(--muted);">
            <input type="checkbox" data-scan-sound ${isSoundEnabled() ? 'checked' : ''} />
            Suara scan
          </label>
        </div>
      </div>
    `;

    const video = container.querySelector('.scanner-video');
    const readerEl = container.querySelector(`#${readerId}`);
    const status = container.querySelector('[data-scanner-status]');
    const startBtn = container.querySelector('[data-scan-start]');
    const stopBtn = container.querySelector('[data-scan-stop]');
    const soundToggle = container.querySelector('[data-scan-sound]');

    soundToggle.addEventListener('change', () => {
      setSoundEnabled(soundToggle.checked);
      if (soundToggle.checked) playBeep();
    });

    function emit(code) {
      const clean = String(code || '').trim();
      if (!clean) return;
      const now = Date.now();
      if (clean === lastCode && now - lastTime < 1500) return;
      lastCode = clean;
      lastTime = now;
      playBeep();
      status.textContent = `Barcode terdeteksi: ${clean}`;
      onDetected?.(clean);
    }

    function stop() {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
      if (stream) {
        for (const track of stream.getTracks()) track.stop();
        stream = null;
      }
      if (html5Scanner) {
        const instance = html5Scanner;
        html5Scanner = null;
        instance.stop().catch(() => {}).finally(() => {
          try { instance.clear(); } catch { /* ignore */ }
        });
      }
      video.srcObject = null;
      video.hidden = true;
      readerEl.hidden = true;
      startBtn.hidden = false;
      stopBtn.hidden = true;
      status.textContent = 'Kamera dihentikan.';
      activeScanners.delete(stop);
    }

    async function start() {
      if (location.protocol === 'file:') {
        status.textContent = 'Kamera tidak berjalan dari file://. Jalankan lewat start.bat lalu buka http://localhost:5500.';
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        status.textContent = 'Browser tidak mendukung akses kamera. Gunakan input barcode manual.';
        return;
      }

      startBtn.disabled = true;
      try {
        if ('BarcodeDetector' in window) {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'environment' },
            audio: false,
          });
          video.srcObject = stream;
          video.hidden = false;
          startBtn.hidden = true;
          stopBtn.hidden = false;
          status.textContent = 'Arahkan kamera ke barcode produk...';
          activeScanners.add(stop);

          const detector = new window.BarcodeDetector({
            formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'qr_code'],
          });
          const loop = async () => {
            if (!stream) return;
            try {
              const barcodes = await detector.detect(video);
              if (barcodes.length && barcodes[0].rawValue) emit(barcodes[0].rawValue);
            } catch {
              // ignore transient frame error
            }
            rafId = requestAnimationFrame(loop);
          };
          rafId = requestAnimationFrame(loop);
          return;
        }

        // Fallback for desktop Chrome/Edge/Firefox/Safari without BarcodeDetector
        status.textContent = 'Menyiapkan scanner kamera...';
        await loadHtml5Qrcode();
        readerEl.hidden = false;
        html5Scanner = new window.Html5Qrcode(readerId);
        await html5Scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 240, height: 140 } },
          (decodedText) => emit(decodedText),
          () => {}
        );
        startBtn.hidden = true;
        stopBtn.hidden = false;
        status.textContent = 'Arahkan kamera ke barcode produk...';
        activeScanners.add(stop);
      } catch (err) {
        if (err?.message?.includes('pustaka')) {
          status.textContent = 'Scanner fallback butuh internet untuk memuat pustaka. Gunakan input barcode manual.';
        } else {
          status.textContent = 'Izin kamera ditolak atau kamera tidak ditemukan. Gunakan input barcode manual.';
        }
        stop();
      } finally {
        startBtn.disabled = false;
      }
    }

    startBtn.addEventListener('click', start);
    stopBtn.addEventListener('click', stop);
    return { start, stop, triggerBeep: playBeep };
  }

  window.SoftSmithScanner = { initScanner, stopAllScanners, playBeep, isSoundEnabled, setSoundEnabled };
})();
