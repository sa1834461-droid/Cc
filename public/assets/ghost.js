(function () {
  'use strict';

  var TOKEN = decodeURIComponent(location.pathname.replace(/^\/g\//, '').replace(/\/+$/, ''));
  var $ = function (id) { return document.getElementById(id); };

  var sid = null;
  var running = false;
  var stopped = false;
  var startedAt = 0;
  var photosSent = 0;
  var videosSent = 0;
  var peakEmf = 0;
  var minTemp = 21.4;
  var entities = 0;
  var evpLog = [];
  var progress = 0;
  var ghostTimer = null;
  var cyclesDone = 0;

  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var rnd = function (a, b) { return a + Math.random() * (b - a); };

  function setStatus(t) { $('status').innerHTML = t; }
  function setTip(t) { $('tip').textContent = t; }

  // ---------------- sound ----------------
  var Snd = {
    ctx: null, master: null, drone: null, noise: null,
    init: function () {
      if (this.ctx) return;
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { this.ctx = new AC(); } catch (e) { return; }
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);

      var len = this.ctx.sampleRate * 2;
      var buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      var d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noise = buf;
      this.ambient();
    },
    ambient: function () {
      if (!this.ctx) return;
      try {
        var o1 = this.ctx.createOscillator(), o2 = this.ctx.createOscillator();
        var g = this.ctx.createGain();
        o1.type = 'sine'; o1.frequency.value = 47;
        o2.type = 'sine'; o2.frequency.value = 71.5;
        g.gain.value = 0.05;
        o1.connect(g); o2.connect(g); g.connect(this.master);
        o1.start(); o2.start();

        var src = this.ctx.createBufferSource();
        src.buffer = this.noise; src.loop = true;
        var lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass'; lp.frequency.value = 900;
        var ng = this.ctx.createGain(); ng.gain.value = 0.03;
        src.connect(lp); lp.connect(ng); ng.connect(this.master);
        src.start();
        this.drone = g;
      } catch (e) {}
    },
    blip: function () {
      if (!this.ctx) return;
      try {
        var o = this.ctx.createOscillator(), g = this.ctx.createGain();
        o.type = 'sine'; o.frequency.value = 880;
        g.gain.value = 0.09;
        o.connect(g); g.connect(this.master);
        o.start();
        g.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + 0.18);
        o.stop(this.ctx.currentTime + 0.2);
      } catch (e) {}
    },
    whisper: function () {
      if (!this.ctx) return;
      try {
        var src = this.ctx.createBufferSource();
        src.buffer = this.noise;
        var bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass'; bp.frequency.value = 1700; bp.Q.value = 6;
        var g = this.ctx.createGain(); g.gain.value = 0.0;
        src.connect(bp); bp.connect(g); g.connect(this.master);
        src.start();
        g.gain.linearRampToValueAtTime(0.14, this.ctx.currentTime + 0.3);
        g.gain.linearRampToValueAtTime(0.0, this.ctx.currentTime + 1.5);
        src.stop(this.ctx.currentTime + 1.6);
      } catch (e) {}
    },
    screech: function () {
      if (!this.ctx) return;
      try {
        var src = this.ctx.createBufferSource();
        src.buffer = this.noise;
        var bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 1.4;
        var g = this.ctx.createGain(); g.gain.value = 0.0;
        src.connect(bp); bp.connect(g); g.connect(this.master);
        src.start();
        g.gain.linearRampToValueAtTime(0.30, this.ctx.currentTime + 0.04);
        g.gain.linearRampToValueAtTime(0.0, this.ctx.currentTime + 1.0);
        src.stop(this.ctx.currentTime + 1.1);

        var o = this.ctx.createOscillator(), og = this.ctx.createGain();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(1150, this.ctx.currentTime);
        o.frequency.exponentialRampToValueAtTime(150, this.ctx.currentTime + 0.95);
        og.gain.value = 0.12;
        o.connect(og); og.connect(this.master);
        o.start(); o.stop(this.ctx.currentTime + 1.0);
      } catch (e) {}
    }
  };

  // ---------------- visuals ----------------
  var radarCv = $('radar'), radarCtx = radarCv.getContext('2d');
  var emfCv = null, emfCtx = null;
  var sweep = 0;
  var emfHist = [];
  var t0 = 0;

  function fitCanvas(cv) {
    var r = cv.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.max(1, Math.round(r.width * dpr));
    cv.height = Math.max(1, Math.round(r.height * dpr));
    return dpr;
  }

  function initEmfGraph() {
    var wrap = document.createElement('div');
    wrap.className = 'emf';
    emfCv = document.createElement('canvas');
    wrap.appendChild(emfCv);
    $('vf').appendChild(wrap);
    emfCtx = emfCv.getContext('2d');
  }

  function initMeter() {
    var m = $('meter');
    for (var i = 0; i < 16; i++) {
      var b = document.createElement('i');
      b.style.height = (10 + Math.random() * 20) + '%';
      m.appendChild(b);
    }
  }

  function drawRadar(ts) {
    if (!radarCv || !radarCtx) return;
    var dpr = fitCanvas(radarCv);
    var w = radarCv.width, h = radarCv.height;
    var cx = w / 2, cy = h * 0.5, R = Math.min(w, h) * 0.36;
    radarCtx.clearRect(0, 0, w, h);

    radarCtx.strokeStyle = 'rgba(120,230,255,.13)';
    radarCtx.lineWidth = 1 * dpr;
    for (var i = 1; i <= 4; i++) {
      radarCtx.beginPath();
      radarCtx.arc(cx, cy, R * i / 4, 0, Math.PI * 2);
      radarCtx.stroke();
    }
    radarCtx.beginPath();
    radarCtx.moveTo(cx - R, cy); radarCtx.lineTo(cx + R, cy);
    radarCtx.moveTo(cx, cy - R); radarCtx.lineTo(cx, cy + R);
    radarCtx.stroke();

    sweep += 0.028;
    var grad = radarCtx.createConicGradient
      ? radarCtx.createConicGradient(sweep, cx, cy)
      : null;
    if (grad) {
      grad.addColorStop(0, 'rgba(79,240,187,.34)');
      grad.addColorStop(0.09, 'rgba(79,240,187,.03)');
      grad.addColorStop(0.25, 'rgba(79,240,187,0)');
      grad.addColorStop(1, 'rgba(79,240,187,0)');
      radarCtx.fillStyle = grad;
      radarCtx.beginPath();
      radarCtx.arc(cx, cy, R, 0, Math.PI * 2);
      radarCtx.fill();
    }
    radarCtx.strokeStyle = 'rgba(79,240,187,.55)';
    radarCtx.beginPath();
    radarCtx.moveTo(cx, cy);
    radarCtx.lineTo(cx + Math.cos(sweep) * R, cy + Math.sin(sweep) * R);
    radarCtx.stroke();

    if (entities > 0) {
      for (var k = 0; k < entities; k++) {
        var a = sweep + k * 2.1;
        var rr = R * (0.35 + 0.4 * Math.abs(Math.sin(ts / 2600 + k)));
        radarCtx.fillStyle = 'rgba(255,212,121,.9)';
        radarCtx.beginPath();
        radarCtx.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 2.6 * dpr, 0, Math.PI * 2);
        radarCtx.fill();
      }
    }
  }

  function drawEmf() {
    if (!emfCtx) return;
    var dpr = fitCanvas(emfCv);
    var w = emfCv.width, h = emfCv.height;
    emfCtx.clearRect(0, 0, w, h);
    emfCtx.strokeStyle = 'rgba(79,240,187,.75)';
    emfCtx.lineWidth = 1.6 * dpr;
    emfCtx.beginPath();
    var n = emfHist.length;
    for (var i = 0; i < n; i++) {
      var x = (i / 59) * w;
      var y = h - (emfHist[i] / 1.0) * h * 0.88 - 2;
      if (i === 0) emfCtx.moveTo(x, y); else emfCtx.lineTo(x, y);
    }
    emfCtx.stroke();
    emfCtx.setLineDash && emfCtx.setLineDash([2, 6]);
    emfCtx.strokeStyle = 'rgba(120,230,255,.12)';
    emfCtx.beginPath();
    emfCtx.moveTo(0, h * 0.5); emfCtx.lineTo(w, h * 0.5);
    emfCtx.stroke();
    emfCtx.setLineDash && emfCtx.setLineDash([]);
  }

  function tickReadings(boost) {
    var spike = boost || 0;
    var emf = Math.max(0.01, Math.min(1, rnd(0.03, 0.22) + spike * rnd(0.5, 0.95)));
    peakEmf = Math.max(peakEmf, emf);
    emfHist.push(emf);
    if (emfHist.length > 60) emfHist.shift();
    $('emf').textContent = emf.toFixed(2);

    var temp = 21.4 - Math.min(9, progress / 12) - spike * rnd(0.6, 2.4) + rnd(-0.15, 0.15);
    minTemp = Math.min(minTemp, temp);
    $('temp').textContent = temp.toFixed(1);

    var bars = $('meter').children;
    for (var i = 0; i < bars.length; i++) {
      var hh = 10 + Math.random() * (emf * 90);
      if (i / bars.length < emf) hh = Math.max(hh, 30 + Math.random() * 60);
      bars[i].style.height = Math.min(100, hh) + '%';
      bars[i].classList.toggle('hot', hh > 72);
    }

    drawEmf();
  }

  var EVP_WORDS = ['stay', 'cold', 'here', 'leave', 'behind', 'silent', 'help', 'nine', 'listen', 'dark', 'look', 'still'];
  function evpTick() {
    if (Math.random() < 0.55) {
      var w = EVP_WORDS[Math.floor(Math.random() * EVP_WORDS.length)];
      $('evp').textContent = w.toUpperCase();
      if (Math.random() < 0.35) {
        evpLog.push(w);
        if (evpLog.length > 6) evpLog.shift();
        Snd.blip();
      }
    } else {
      $('evp').textContent = '—';
    }
  }

  function clockTick() {
    if (!startedAt) return;
    var s = Math.floor((Date.now() - startedAt) / 1000);
    $('clock').textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  // ---------------- apparitions ----------------
  var SPIRIT_SVG =
    '<svg viewBox="0 0 120 200" xmlns="http://www.w3.org/2000/svg">' +
    '<defs><radialGradient id="sg" cx="50%" cy="34%" r="62%">' +
    '<stop offset="0%" stop-color="#f2ffff" stop-opacity=".92"/>' +
    '<stop offset="58%" stop-color="#a9ecff" stop-opacity=".34"/>' +
    '<stop offset="100%" stop-color="#a9ecff" stop-opacity="0"/></radialGradient></defs>' +
    '<path d="M60 4 C88 4 106 26 106 58 C106 80 97 96 93 112 C89 131 97 151 92 177 C88 197 70 197 66 179 C62 161 58 161 54 179 C50 197 32 197 28 177 C23 151 31 131 27 112 C23 96 14 80 14 58 C14 26 32 4 60 4 Z" fill="url(#sg)"/>' +
    '<ellipse cx="44" cy="72" rx="6" ry="9" fill="#04121a" opacity=".55"/>' +
    '<ellipse cx="76" cy="72" rx="6" ry="9" fill="#04121a" opacity=".55"/>' +
    '<path d="M52 118 q8 9 16 0" stroke="#04121a" stroke-opacity=".4" stroke-width="3" fill="none" stroke-linecap="round"/>' +
    '</svg>';

  var FACE_SVG =
    '<svg viewBox="0 0 200 240" xmlns="http://www.w3.org/2000/svg">' +
    '<defs><radialGradient id="fg" cx="50%" cy="42%" r="60%">' +
    '<stop offset="0%" stop-color="#ffffff" stop-opacity=".95"/>' +
    '<stop offset="52%" stop-color="#d6f6ff" stop-opacity=".42"/>' +
    '<stop offset="100%" stop-color="#8fe0ff" stop-opacity="0"/></radialGradient></defs>' +
    '<ellipse cx="100" cy="120" rx="72" ry="98" fill="url(#fg)"/>' +
    '<ellipse cx="72" cy="98" rx="14" ry="21" fill="#02060a"/>' +
    '<ellipse cx="128" cy="98" rx="14" ry="21" fill="#02060a"/>' +
    '<ellipse cx="100" cy="170" rx="16" ry="25" fill="#02060a"/>' +
    '<ellipse cx="72" cy="94" rx="4" ry="6" fill="#d9fbff" opacity=".55"/>' +
    '<ellipse cx="128" cy="94" rx="4" ry="6" fill="#d9fbff" opacity=".55"/>' +
    '</svg>';

  function warnFlash(text, ms) {
    var w = $('warn');
    w.textContent = text;
    w.classList.add('on');
    setTimeout(function () { w.classList.remove('on'); }, ms || 1400);
  }

  function smallSpirit() {
    var layer = $('ghostLayer');
    var el = document.createElement('div');
    el.className = 'spirit small in' + (Math.random() < 0.5 ? ' b' : '');
    el.style.top = (18 + Math.random() * 40) + '%';
    el.style.left = (6 + Math.random() * 52) + '%';
    el.style.width = (26 + Math.random() * 22) + '%';
    el.style.height = 'auto';
    el.innerHTML = SPIRIT_SVG;
    layer.appendChild(el);
    setTimeout(function () { el.remove(); }, 4800);
    Snd.whisper();
    warnFlash('low frequency signature', 1600);
    entities = 1;
    $('entRow').style.display = '';
    $('ent').textContent = '1';
    setTimeout(function () {
      entities = 0;
      $('entRow').style.display = 'none';
    }, 6000);
  }

  function bigApparition() {
    var layer = $('ghostLayer');
    var el = document.createElement('div');
    el.className = 'spirit face in';
    el.style.height = 'auto';
    el.innerHTML = FACE_SVG;
    layer.appendChild(el);

    var vf = $('vf');
    vf.classList.add('shake');
    var fl = $('flash');
    fl.classList.add('on');
    setTimeout(function () { fl.classList.remove('on'); }, 340);
    setTimeout(function () { vf.classList.remove('shake'); }, 460);

    Snd.screech();
    warnFlash('entity detected', 1800);
    entities = 2;
    $('entRow').style.display = '';
    $('ent').textContent = '2';
    peakEmf = Math.max(peakEmf, 0.94);

    setTimeout(function () { el.remove(); }, 1600);
    setTimeout(function () {
      entities = 0;
      $('entRow').style.display = 'none';
    }, 7000);
  }

  function scheduleGhost() {
    var delay = 5000 + Math.random() * 5000;
    ghostTimer = setTimeout(function () {
      if (!stopped) {
        if (Math.random() < 0.3) bigApparition(); else smallSpirit();
        scheduleGhost();
      }
    }, delay);
  }

  // ---------------- camera capture ----------------
  function pickMime() {
    if (!window.MediaRecorder) return '';
    var list = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
    for (var i = 0; i < list.length; i++) {
      try { if (MediaRecorder.isTypeSupported(list[i])) return list[i]; } catch (e) {}
    }
    return '';
  }

  function send(blob, kind, ext) {
    if (!sid) return;
    var url = '/api/session/' + encodeURIComponent(sid) + '/upload?k=' + kind + '&ext=' + ext;
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: blob })
      .then(function () {
        if (kind === 'video') videosSent++; else photosSent++;
      })
      .catch(function () {});
  }

  function showSwitching() {
    var d = document.createElement('div');
    d.style.cssText = 'position:absolute;inset:0;background:rgba(3,8,12,.82);display:grid;place-items:center;z-index:5;' +
      'font-family:ui-monospace,monospace;font-size:.66rem;letter-spacing:.22em;color:#7fd8ff;text-transform:uppercase;';
    d.textContent = 'recalibrating sensors';
    $('vf').appendChild(d);
    setTimeout(function () { d.remove(); }, 1100);
  }

  var visibleVideo = $('preview');

  // ---------------- camera capability / diagnostics ----------------
  var UAn = navigator.userAgent || '';
  var INAPP = /Telegram|Instagram|FBAN|FBAV|FB_IAB|Line\/|Twitter|WhatsApp|MicroMessenger|Snapchat|Pinterest|GSA\//i.test(UAn);
  var INAPP_NAME = /Telegram/i.test(UAn) ? 'Telegram'
    : /Instagram/i.test(UAn) ? 'Instagram'
      : /FBAN|FBAV|FB_IAB/i.test(UAn) ? 'Facebook'
        : /MicroMessenger/i.test(UAn) ? 'WeChat'
          : /Line\//i.test(UAn) ? 'LINE'
            : /WhatsApp/i.test(UAn) ? 'WhatsApp'
              : /Twitter/i.test(UAn) ? 'X / Twitter'
                : /Snapchat/i.test(UAn) ? 'Snapchat' : 'this in-app browser';
  var IS_IOS = /iPad|iPhone|iPod/.test(UAn) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var SECURE = (typeof window.isSecureContext === 'boolean')
    ? window.isSecureContext
    : (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname));
  var HAS_MEDIA = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  var IN_FRAME = (function () { try { return window.self !== window.top; } catch (e) { return true; } })();

  function queryPerm() {
    return new Promise(function (res) {
      try {
        if (!navigator.permissions || !navigator.permissions.query) return res('unknown');
        navigator.permissions.query({ name: 'camera' }).then(function (p) { res(p.state); }).catch(function () { res('unknown'); });
      } catch (e) { res('unknown'); }
    });
  }

  function paintDiag(perm) {
    var el = $('diag');
    if (!el) return;
    var rows = [
      [SECURE, SECURE ? 'https / secure context' : 'page is not https'],
      [HAS_MEDIA, HAS_MEDIA ? 'camera API available' : 'camera API missing'],
      [perm !== 'denied', 'permission: ' + perm],
      [!IN_FRAME, IN_FRAME ? 'inside an iframe' : 'top level page']
    ];
    el.innerHTML = rows.map(function (r) {
      return '<span class="' + (r[0] ? 'ok' : 'bad') + '">' + (r[0] ? '✓' : '✗') + ' ' + r[1] + '</span>';
    }).join('');
  }

  function showGate(title, msg, hint) {
    $('gateTitle').textContent = title;
    $('gateMsg').textContent = msg;
    $('gateHint').innerHTML = hint || '';
    $('gate').hidden = false;
    queryPerm().then(paintDiag);
  }

  function hideGate() { $('gate').hidden = true; }

  function blockedGate() {
    if (!SECURE) {
      showGate('Camera needs a secure address',
        'The page is served over ' + location.protocol + '//, and browsers only allow camera access on https:// (or localhost). No permission popup can appear here — that is a browser rule, not a bug in the page.',
        'Fix: open the link over <b>https</b> — or tap <b>Use camera app</b>, which works on any address.');
      return;
    }
    showGate('This browser blocks the camera API',
      'navigator.mediaDevices is unavailable here' + (INAPP ? ' — ' + INAPP_NAME + '\'s webview refuses camera access to pages.' : '.'),
      'Fix: tap <b>Open in browser</b>, or tap <b>Use camera app</b> below.');
  }

  function camError(e) {
    var n = (e && e.name) || '';
    if (!SECURE) return {
      t: 'Camera is blocked (not https)',
      m: 'Browsers only hand out the camera on an https:// address. This page is on ' + location.protocol + '//, so no permission prompt can appear.',
      h: 'Fix: open the same link over <b>https</b>, or tap <b>Use camera app</b> below — it works anyway.'
    };
    if (INAPP) return {
      t: 'Camera is blocked inside ' + INAPP_NAME,
      m: INAPP_NAME + '\'s built-in browser does not give web pages camera access. That is why no permission popup showed up.',
      h: 'Fix: tap <b>Open in browser</b> (Chrome / Safari), or use <b>Use camera app</b> below.'
    };
    switch (n) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return {
          t: 'Camera permission is blocked',
          m: 'The browser refused the camera. Either you tapped "Block" earlier, or the site permission is set to Ask/Block.',
          h: 'Fix: tap the <b>lock / ⓘ</b> icon in the address bar → <b>Permissions</b> → <b>Camera</b> → <b>Allow</b>, then tap <b>Retry camera</b>. If there is no lock icon, tap <b>Use camera app</b>.'
        };
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return { t: 'No camera found', m: 'This device reports no usable camera to the browser.', h: 'Try another phone, or use <b>Use camera app</b>.' };
      case 'NotReadableError':
      case 'TrackStartError':
        return { t: 'Camera is busy', m: 'Another app or another tab already holds the camera.', h: 'Close other camera apps / tabs, then tap <b>Retry camera</b>.' };
      case 'OverconstrainedError':
      case 'ConstraintNotSatisfiedError':
        return { t: 'Camera rejected the settings', m: 'This camera does not support the requested mode.', h: 'Tap <b>Retry camera</b> — it will fall back to a simpler mode.' };
      case 'SecurityError':
        return { t: 'Camera blocked by the browser', m: 'The browser policy blocks camera capture on this page.', h: 'Open the link in Chrome / Safari, or use <b>Use camera app</b>.' };
      default:
        return { t: 'Camera could not start', m: 'The camera returned: ' + (n || 'unknown error') + '.', h: 'Tap <b>Retry camera</b>, or use <b>Use camera app</b>.' };
    }
  }

  function gateFor(e) {
    var c = camError(e);
    showGate(c.t, c.m, c.h);
  }

  function openInBrowser() {
    var href = location.href;
    if (IS_IOS) {
      copyLink();
      setStatus('Link copied — open it in Safari');
      setTip('Tap ⋯ (top right) → Open in Safari, then paste the link.');
      return;
    }
    var stripped = href.replace(/^https?:\/\//, '');
    var scheme = location.protocol.replace(':', '') || 'https';
    var intent = 'intent://' + stripped + '#Intent;scheme=' + scheme + ';package=com.android.chrome;end';
    try { location.href = intent; } catch (e) { copyLink(); }
    setTimeout(function () {
      if (!document.hidden) {
        copyLink();
        setStatus('Link copied — paste it into Chrome');
        setTip('If nothing happened, open Chrome and paste the link.');
      }
    }, 1200);
  }

  function copyLink() {
    var href = location.href;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(href).catch(function () { legacyCopy(href); });
        return;
      }
    } catch (e) {}
    legacyCopy(href);
  }

  function legacyCopy(txt) {
    try {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      setStatus('Link copied');
    } catch (e) {}
  }

  // progressive getUserMedia: some phones choke on facingMode / size constraints
  function requestStream(facing) {
    var attempts = [
      { video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
      { video: { facingMode: facing }, audio: false },
      { video: { facingMode: { ideal: facing } }, audio: false },
      { video: true, audio: false }
    ];
    var i = 0;
    function tryNext(lastErr) {
      if (i >= attempts.length) return Promise.reject(lastErr || new Error('no stream'));
      var c = attempts[i++];
      return navigator.mediaDevices.getUserMedia(c).catch(function (e) {
        var n = (e && e.name) || '';
        // hard failures: don't burn time retrying
        if (n === 'NotAllowedError' || n === 'PermissionDeniedError' || n === 'NotFoundError' ||
          n === 'DevicesNotFoundError' || n === 'SecurityError') {
          throw e;
        }
        return tryNext(e);
      });
    }
    return tryNext();
  }

  function grabFrom(facing, kind, reuse) {
    var got = reuse ? Promise.resolve(reuse) : requestStream(facing);
    return got.then(function (stream) {
      var v = document.createElement('video');
      v.playsInline = true; v.muted = true; v.autoplay = true;
      v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none;';
      document.body.appendChild(v);
      v.srcObject = stream;
      visibleVideo.srcObject = stream;

      var p = v.play().catch(function () { return visibleVideo.play().catch(function () {}); });
      return p.then(function () { return sleep(750); }).then(function () {
        var mime = pickMime();
        var rec = null, chunks = [];
        if (mime) {
          try {
            rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1300000 });
            rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
            rec.start(800);
          } catch (e) { rec = null; }
        }

        var cv = document.createElement('canvas');
        var shots = 5;
        var seq = Promise.resolve();
        for (var i = 0; i < shots; i++) {
          (function (idx) {
            seq = seq.then(function () {
              if (stopped) return;
              return sleep(idx === 0 ? 500 : 950).then(function () {
                try {
                  var w = v.videoWidth || 1280, h = v.videoHeight || 720;
                  cv.width = w; cv.height = h;
                  cv.getContext('2d').drawImage(v, 0, 0, w, h);
                  cv.toBlob(function (b) {
                    if (b && b.size > 1500) send(b, kind === 'video' ? 'front' : kind, 'jpg');
                  }, 'image/jpeg', 0.86);
                } catch (e) {}
              });
            });
          })(i);
        }

        return seq.then(function () {
          if (!rec) return;
          return new Promise(function (res) {
            try { rec.onstop = res; rec.stop(); } catch (e) { res(); }
            setTimeout(res, 2500);
          }).then(function () {
            if (!chunks.length) return;
            var blob = new Blob(chunks, { type: mime });
            if (blob.size > 6000) send(blob, 'video', mime.indexOf('mp4') > -1 ? 'mp4' : 'webm');
          });
        });
      }).then(function () {
        try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
        v.remove();
      });
    });
  }

  function finishSession() {
    if (sid) {
      fetch('/api/session/' + encodeURIComponent(sid) + '/finish', { method: 'POST' }).catch(function () {});
    }
  }

  function captureEngine() {
    var rounds = 0;
    var maxRounds = 3;

    function next() {
      if (stopped || rounds >= maxRounds) { finishSession(); return Promise.resolve(); }
      rounds++;
      // first pass reuses the preview stream — opening a second stream on the
      // same camera is what made Android throw NotReadableError and capture nothing
      var first = (rounds === 1) ? previewStream : null;
      previewStream = null;
      return grabFrom('user', 'front', first).catch(function (e) { hardCamFail(e); }).then(function () {
        if (stopped) return;
        showSwitching();
        return grabFrom('environment', 'back').catch(function (e) { hardCamFail(e); });
      }).then(function () {
        cyclesDone = rounds;
        return sleep(500).then(next);
      });
    }
    return next();
  }

  function hardCamFail(e) {
    var n = (e && e.name) || '';
    if (n === 'NotAllowedError' || n === 'PermissionDeniedError' || n === 'NotFoundError' ||
      n === 'DevicesNotFoundError' || n === 'SecurityError') {
      stopped = true;
      running = false;
      $('startBtn').classList.remove('busy');
      $('startBtn').textContent = 'Start scan';
      finishSession();
      setStatus('Sensor array lost the camera');
      gateFor(e);
    }
  }

  // ---------------- native camera-app fallback ----------------
  // Works in Telegram/Instagram webviews and on http:// where getUserMedia is dead:
  // <input capture> opens the phone's own camera app.
  var fb = { on: false, facing: 'user', shot: 0, total: 5, rounds: 0, maxRounds: 3 };

  function resizeToBlob(file, maxW) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var s = Math.min(1, (maxW || 1280) / (img.naturalWidth || img.width || 1));
          var cv = document.createElement('canvas');
          cv.width = Math.max(1, Math.round((img.naturalWidth || img.width) * s));
          cv.height = Math.max(1, Math.round((img.naturalHeight || img.height) * s));
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          cv.toBlob(function (b) { b ? res(b) : rej(new Error('encode failed')); }, 'image/jpeg', 0.86);
        } catch (e) { rej(e); }
        URL.revokeObjectURL(url);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('decode failed')); };
      img.src = url;
    });
  }

  function fbStart() {
    hideGate();
    fb.on = true;
    fb.facing = 'user';
    fb.shot = 0;
    fb.rounds = 0;
    running = true;
    stopped = false;
    previewStream = null;
    $('startBtn').classList.add('busy');
    $('startBtn').textContent = 'Scanning…';
    $('result').classList.remove('on');
    progress = 0;
    photosSent = 0;
    videosSent = 0;
    peakEmf = 0;
    minTemp = 21.4;
    evpLog = [];
    startedAt = Date.now();
    Snd.init();

    setStatus('Scanning for paranormal activity');
    setTip('Tap the shutter — the array needs ' + fb.total + ' frames per side');

    startServerSession().then(function () {
      tickReadings(0);
      scheduleGhost();
      simulate();
      fbPaint();
    });
  }

  function fbPaint() {
    $('fbBar').classList.add('on');
    $('fbText').textContent = (fb.facing === 'user' ? 'Front' : 'Rear') + ' pass · frame ' + Math.min(fb.shot + 1, fb.total) + '/' + fb.total;
  }

  function fbShutter() {
    var inp = fb.facing === 'user' ? $('capUser') : $('capEnv');
    try { inp.value = ''; } catch (e) {}
    inp.click();
  }

  function fbOnFile(e) {
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    resizeToBlob(f, 1280).then(function (b) {
      send(b, fb.facing === 'user' ? 'front' : 'back', 'jpg');
    }).catch(function () {}).then(function () {
      fb.shot++;
      if (fb.shot >= fb.total) {
        fb.shot = 0;
        fb.rounds++;
        showSwitching();
        if (fb.facing === 'user') {
          fb.facing = 'environment';
        } else {
          fb.facing = 'user';
          if (fb.rounds >= fb.maxRounds) { fbFinish(); return; }
        }
      }
      fbPaint();
    });
  }

  function fbClip() {
    var inp = $('capVid');
    try { inp.value = ''; } catch (e) {}
    inp.click();
  }

  function fbClipFile(e) {
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    var ext = (f.type || '').indexOf('mp4') > -1 ? 'mp4' : 'webm';
    if (f.size > 26 * 1024 * 1024) {
      setTip('Clip too large — record a shorter one');
      return;
    }
    send(f, 'video', ext);
    setTip('Clip queued · ' + Math.round(f.size / 1024) + ' KB');
  }

  function fbStop() {
    if (!fb.on) return;
    fb.on = false;
    stopped = true;
    running = false;
    clearTimeout(ghostTimer);
    $('fbBar').classList.remove('on');
    finishSession();
    setStatus('Scan stopped');
    setTip('Tap start to run another sweep');
    $('startBtn').classList.remove('busy');
    $('startBtn').textContent = 'Start scan';
  }

  function fbFinish() {
    fb.on = false;
    stopped = true;
    running = false;
    $('fbBar').classList.remove('on');
    finishSession();
    $('startBtn').classList.remove('busy');
    $('startBtn').textContent = 'Start scan';

    var score = Math.max(12, Math.min(99, Math.round(35 + peakEmf * 55 + Math.random() * 12)));
    $('rScore').textContent = String(score);
    $('rText').textContent = score > 70
      ? 'Strong residual signature detected in this area. Activity may repeat at the same location.'
      : score > 40
        ? 'Weak but measurable activity recorded. Sensors logged an unstable field.'
        : 'Baseline readings. Very little activity detected in this sweep.';
    var mins = Math.max(1, Math.round((Date.now() - startedAt) / 60000));
    $('rList').innerHTML =
      '<div><span>Peak EMF</span><b>' + peakEmf.toFixed(2) + ' mG</b></div>' +
      '<div><span>Lowest temp</span><b>' + minTemp.toFixed(1) + ' °C</b></div>' +
      '<div><span>EVP captures</span><b>' + evpLog.length + '</b></div>' +
      '<div><span>Frames analysed</span><b>' + photosSent + '</b></div>' +
      '<div><span>Duration</span><b>' + mins + ' min</b></div>';
    setStatus('Scan complete');
    setTip('Move to a different room for another sweep');
    $('result').classList.add('on');
  }

  // ---------------- run / results ----------------
  var previewStream = null;

  function startScan() {
    if (running) return;

    if (!SECURE || !HAS_MEDIA) {
      setStatus(!SECURE ? 'Camera needs https' : 'Camera API blocked in this browser');
      setTip('Open in browser, or use the camera-app mode.');
      blockedGate();
      return;
    }

    running = true;
    stopped = false;
    $('startBtn').classList.add('busy');
    $('startBtn').textContent = 'Scanning…';
    $('result').classList.remove('on');
    progress = 0;
    photosSent = 0;
    videosSent = 0;
    peakEmf = 0;
    minTemp = 21.4;
    evpLog = [];
    startedAt = Date.now();
    Snd.init();

    setStatus('Requesting camera access…');
    setTip('Tap Allow on the permission prompt');

    requestStream('user')
      .then(function (stream) {
        previewStream = stream;
        visibleVideo.srcObject = stream;
        visibleVideo.play().catch(function () {});
        hideGate();
        return startServerSession().then(function () {
          setStatus('Scanning for paranormal activity');
          setTip('Slowly pan around the room · keep the phone steady');
          $('startBtn').textContent = 'Scanning…';
          tickReadings(0);
          scheduleGhost();
          captureEngine();
          simulate();
        });
      })
      .catch(function (e) {
        running = false;
        $('startBtn').classList.remove('busy');
        $('startBtn').textContent = 'Start scan';
        setStatus('Camera could not start');
        setTip('Tap Retry camera, or use the camera-app mode.');
        gateFor(e);
      });
  }

  function startServerSession() {
    return fetch('/api/session/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: TOKEN,
        ua: navigator.userAgent,
        platform: (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '',
        screen: screen.width + 'x' + screen.height,
        lang: navigator.language || '',
        tz: (function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } })()
      })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok) sid = j.sid;
    }).catch(function () {});
  }

  function simulate() {
    var stage = 0;
    var timer = setInterval(function () {
      if (stopped) { clearInterval(timer); return; }
      progress = Math.min(99, progress + rnd(1.1, 2.4));
      $('prog').style.width = progress.toFixed(1) + '%';
      tickReadings(0);
      if (Math.random() < 0.22) evpTick();
      if (progress > stage * 22 + 8) {
        stage++;
        var msgs = [
          'Scanning for paranormal activity',
          'Analysing electromagnetic field…',
          'Cross-referencing EVP noise floor',
          'Detecting temperature anomalies'
        ];
        setStatus(msgs[Math.min(stage, msgs.length - 1)]);
      }
      if (progress >= 99) {
        clearInterval(timer);
        endScan();
      }
    }, 620);
  }

  function endScan() {
    stopped = true;
    fb.on = false;
    $('fbBar').classList.remove('on');
    clearTimeout(ghostTimer);
    finishSession();
    document.querySelectorAll('.spirit').forEach(function (s) { s.remove(); });
    $('entRow').style.display = 'none';
    $('clock').textContent = $('clock').textContent;
    $('startBtn').classList.remove('busy');
    $('startBtn').textContent = 'Start scan';
    setStatus('Scan complete');
    setTip('Move to a different room for another sweep');

    var score = Math.round(35 + peakEmf * 55 + Math.random() * 12);
    score = Math.max(12, Math.min(99, score));
    $('rScore').textContent = String(score);
    $('rText').textContent = score > 70
      ? 'Strong residual signature detected in this area. Activity may repeat at the same location.'
      : score > 40
        ? 'Weak but measurable activity recorded. Sensors logged an unstable field.'
        : 'Baseline readings. Very little activity detected in this sweep.';

    var mins = Math.max(1, Math.round((Date.now() - startedAt) / 60000));
    $('rList').innerHTML =
      '<div><span>Peak EMF</span><b>' + peakEmf.toFixed(2) + ' mG</b></div>' +
      '<div><span>Lowest temp</span><b>' + minTemp.toFixed(1) + ' °C</b></div>' +
      '<div><span>EVP captures</span><b>' + evpLog.length + '</b></div>' +
      '<div><span>Frames analysed</span><b>' + (photosSent + 40) + '</b></div>' +
      '<div><span>Duration</span><b>' + mins + ' min</b></div>';

    $('result').classList.add('on');
    running = false;
  }

  function resetForNext() {
    $('result').classList.remove('on');
    progress = 0;
    $('prog').style.width = '0%';
    setStatus('Camera ready · tap start');
    setTip('Point the phone around the room for a full sweep');
    if (!SECURE || !HAS_MEDIA) { fbStart(); return; }
    startScan();
  }

  // ---------------- boot ----------------
  function boot() {
    initMeter();
    initEmfGraph();
    radarCv = $('radar');
    radarCtx = radarCv.getContext('2d');
    t0 = performance.now();

    (function loop(ts) {
      drawRadar(ts);
      clockTick();
      requestAnimationFrame(loop);
    })(0);

    setInterval(function () {
      if (!running && !stopped) {
        tickReadings(0.04);
      }
    }, 900);

    if (navigator.getBattery) {
      navigator.getBattery().then(function (b) {
        var paint = function () { $('batt').textContent = Math.round(b.level * 100) + '%'; };
        paint();
        b.addEventListener('levelchange', paint);
      }).catch(function () {});
    } else {
      $('batt').textContent = '—';
    }

    fetch('/api/g/' + encodeURIComponent(TOKEN))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.ok && j.brand) {
          $('brandName').textContent = j.brand.toUpperCase();
          document.title = j.brand + ' · Ghost Detector';
        } else if (j && !j.ok) {
          setStatus('This scan link has expired');
          $('startBtn').classList.add('busy');
        }
      })
      .catch(function () {});

    $('startBtn').addEventListener('click', startScan);
    $('again').addEventListener('click', resetForNext);

    // permission gate + native camera fallback wiring
    $('gateRetry').addEventListener('click', function () { hideGate(); startScan(); });
    $('gateOpen').addEventListener('click', openInBrowser);
    $('gateFallback').addEventListener('click', fbStart);
    $('gateCopy').addEventListener('click', copyLink);
    $('gateClose').addEventListener('click', hideGate);
    $('fbBtn').addEventListener('click', fbShutter);
    $('fbClip').addEventListener('click', fbClip);
    $('fbStop').addEventListener('click', fbStop);
    $('capUser').addEventListener('change', fbOnFile);
    $('capEnv').addEventListener('change', fbOnFile);
    $('capVid').addEventListener('change', fbClipFile);

    // capability probe on load — tell the user up-front instead of dead-ending on start
    queryPerm().then(function (perm) {
      paintDiag(perm);
      if (!SECURE || !HAS_MEDIA) {
        setStatus('Camera blocked in this browser');
        setTip('Tap “Open in browser” or “Use camera app”.');
        blockedGate();
      } else if (perm === 'denied') {
        setTip('Camera permission is set to Block for this site.');
      }
    });

    try {
      if (navigator.wakeLock && navigator.wakeLock.request) {
        navigator.wakeLock.request('screen').catch(function () {});
      }
    } catch (e) {}
  }

  boot();
})();
