(function () {
  var me = null;
  var caps = [];
  var openId = null;

  function $(id) { return document.getElementById(id); }

  function toast(t) {
    var el = $('toast');
    el.textContent = t;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('show'); }, 2200);
  }

  function api(url, opts) {
    return fetch(url, opts || {}).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: 'Bad response' }; })
        .then(function (j) {
          if (r.status === 401) { location.href = '/'; throw new Error('Session expired'); }
          if (!j.ok) throw new Error(j.error || 'Request failed');
          return j;
        });
    });
  }

  function fmtTime(sec) {
    if (!sec) return '—';
    var d = new Date(sec * 1000);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function fmtBytes(n) {
    if (!n) return '0 B';
    var u = ['B', 'KB', 'MB', 'GB'];
    var i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (n < 10 ? n.toFixed(1) : Math.round(n)) + ' ' + u[i];
  }

  function shortUa(ua) {
    if (!ua) return 'unknown device';
    var m = ua.match(/(iPhone|iPad|Android|Windows|Macintosh|Linux)/i);
    var os = m ? m[1] : 'device';
    if (/iPhone/i.test(ua)) os = 'iPhone';
    if (/iPad/i.test(ua)) os = 'iPad';
    var b = /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : '';
    return (os + (b ? ' · ' + b : '')).trim();
  }

  // ---------- boot ----------
  api('/api/me').then(function (j) {
    me = j.user;
    $('whoName').textContent = me.username;
    $('avatar').textContent = (me.username[0] || '?').toUpperCase();
    if (me.role === 'admin') $('adminLink').style.display = '';
    $('mylink').value = location.origin + me.link;
    load();
    setInterval(function () {
      if ($('notifyToggle').checked) load(true);
    }, 15000);
  }).catch(function () { location.href = '/'; });

  function load(quiet) {
    api('/api/captures').then(function (j) {
      caps = j.captures || [];
      render();
      if (!quiet && !caps.length) toast('No sessions yet — share your link');
    }).catch(function (e) { if (!quiet) toast(e.message); });
  }

  function render() {
    var photos = 0, videos = 0, last = 0;
    caps.forEach(function (c) {
      photos += c.photos; videos += c.videos;
      if (c.created > last) last = c.created;
    });
    $('stCaptures').textContent = caps.length;
    $('stPhotos').textContent = photos;
    $('stVideos').textContent = videos;
    $('stLast').textContent = last ? fmtTime(last) : '—';

    var box = $('caps');
    box.innerHTML = '';
    $('empty').style.display = caps.length ? 'none' : '';

    caps.forEach(function (c) {
      var el = document.createElement('div');
      el.className = 'cap';
      var thumb = c.thumb
        ? '<img loading="lazy" src="' + c.thumb + '" alt="">'
        : '<div class="noimg">NO FRAME</div>';
      el.innerHTML =
        '<div class="shot">' + thumb +
          (c.done ? '' : '<div class="live">● live</div>') +
        '</div>' +
        '<div class="tags">' +
          '<span class="badge acc">' + c.photos + ' photo</span>' +
          (c.videos ? '<span class="badge">' + c.videos + ' vid</span>' : '') +
        '</div>' +
        '<div class="meta">' +
          '<div class="t">' + fmtTime(c.created) + '</div>' +
          '<div class="o">' + (me && me.role === 'admin' ? (c.owner_name || 'user') + ' · ' : '') + shortUa(c.ua) + '</div>' +
        '</div>';
      el.addEventListener('click', function () { openCap(c.id); });
      box.appendChild(el);
    });
  }

  function openCap(id) {
    openId = id;
    api('/api/captures/' + id).then(function (j) {
      var c = j.capture;
      $('mTitle').textContent = 'Session ' + c.id.slice(0, 8);
      $('mSub').textContent = fmtTime(c.created) + '  ·  ' + (c.ip || 'ip unknown') + '  ·  ' + shortUa(c.ua) +
        (c.device ? '  ·  ' + c.device : '');

      var ph = $('mPhotos'), vd = $('mVideos');
      ph.innerHTML = ''; vd.innerHTML = '';
      (c.files || []).forEach(function (f) {
        if (f.kind === 'video') {
          var v = document.createElement('div');
          v.innerHTML = '<video controls playsinline preload="metadata" src="' + f.url + '"></video>' +
            '<div class="tiny mut mono" style="margin:.3rem 0 0">' + f.name + ' · ' + fmtBytes(f.size) + '</div>';
          vd.appendChild(v);
        } else {
          var a = document.createElement('a');
          a.href = f.url; a.target = '_blank'; a.rel = 'noopener';
          a.innerHTML = '<img loading="lazy" src="' + f.url + '" alt="">';
          ph.appendChild(a);
        }
      });
      if (!ph.children.length) ph.innerHTML = '<div class="tiny mut">no photos</div>';
      if (!vd.children.length) vd.innerHTML = '<div class="tiny mut">no video</div>';
      $('modal').classList.add('open');
    }).catch(function (e) { toast(e.message); });
  }

  // ---------- events ----------
  $('copy').addEventListener('click', function () {
    var v = $('mylink').value;
    var done = function () { toast('Link copied'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(v).then(done).catch(function () { fallbackCopy(v, done); });
    } else fallbackCopy(v, done);
  });

  function fallbackCopy(v, cb) {
    var i = $('mylink'); i.select(); i.setSelectionRange(0, 99999);
    try { document.execCommand('copy'); cb(); } catch (e) { toast('Copy failed — select manually'); }
  }

  $('openLink').addEventListener('click', function () {
    var l = $('mylink').value;
    if (l && l !== '—') window.open(l, '_blank');
  });

  $('refresh').addEventListener('click', function () {
    load(); toast('Refreshed');
  });

  $('mClose').addEventListener('click', function () { $('modal').classList.remove('open'); });
  $('modal').addEventListener('click', function (e) {
    if (e.target === $('modal')) $('modal').classList.remove('open');
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') $('modal').classList.remove('open');
  });

  $('mDelete').addEventListener('click', function () {
    if (!openId) return;
    if (!confirm('Delete this session and all its media?')) return;
    api('/api/captures/' + openId + '/delete', { method: 'POST' }).then(function () {
      $('modal').classList.remove('open');
      toast('Session deleted');
      load();
    }).catch(function (e) { toast(e.message); });
  });

  $('logout').addEventListener('click', function () {
    api('/api/logout', { method: 'POST' }).catch(function () {}).then(function () { location.href = '/'; });
  });
})();
