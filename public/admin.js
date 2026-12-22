(function () {
  var me = null, users = [], caps = [], view = 'users', openId = null;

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

  function post(url, body) {
    return api(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    });
  }

  function fmtTime(sec) {
    if (!sec) return '—';
    var d = new Date(sec * 1000), p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function fmtBytes(n) {
    if (!n) return '0 B';
    var u = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (n < 10 ? n.toFixed(1) : Math.round(n)) + ' ' + u[i];
  }

  function shortUa(ua) {
    if (!ua) return 'unknown device';
    var os = /iPhone/i.test(ua) ? 'iPhone' : /iPad/i.test(ua) ? 'iPad' : /Android/i.test(ua) ? 'Android' :
      /Windows/i.test(ua) ? 'Windows' : /Mac OS X/i.test(ua) ? 'Mac' : 'device';
    var b = /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : '';
    return os + (b ? ' · ' + b : '');
  }

  // ---------- boot ----------
  api('/api/me').then(function (j) {
    me = j.user;
    if (me.role !== 'admin') { location.href = '/app'; return; }
    $('whoName').textContent = me.username;
    $('avatar').textContent = (me.username[0] || '?').toUpperCase();
    loadAll();
  }).catch(function () { location.href = '/'; });

  function loadAll() {
    api('/api/admin/stats').then(function (s) {
      $('stUsers').textContent = s.users;
      $('stCaps').textContent = s.captures;
      $('st24').textContent = s.last24;
      $('stSize').textContent = fmtBytes(s.media_bytes);
      $('allowReg').checked = !!s.allow_register;
    }).catch(function () {});

    api('/api/admin/users').then(function (j) {
      users = j.users || [];
      $('allowReg').checked = !!j.allow_register;
      renderUsers();
      renderOwnerFilter();
    }).catch(function (e) { toast(e.message); });

    api('/api/captures').then(function (j) {
      caps = j.captures || [];
      renderCaps();
    }).catch(function () {});
  }

  // ---------- users ----------
  function renderUsers() {
    var tb = $('userRows');
    tb.innerHTML = '';
    users.forEach(function (u) {
      var tr = document.createElement('tr');
      var link = location.origin + u.link;
      tr.innerHTML =
        '<td><div class="name">' + esc(u.username) + '</div>' +
          '<div class="sub">#' + u.id.slice(0, 6) + ' · joined ' + fmtTime(u.created) + '</div></td>' +
        '<td><span class="badge ' + (u.role === 'admin' ? 'warn' : '') + '">' + u.role + '</span></td>' +
        '<td><span class="sub mono" style="color:var(--acc);cursor:pointer" data-copy="' + esc(link) + '">' + esc(link.replace(location.origin, '')) + '</span></td>' +
        '<td class="mono">' + u.captures + ' <span class="mut tiny">/ ' + u.media + ' files</span></td>' +
        '<td><span class="badge ' + (u.active ? 'acc' : 'bad') + '">' + (u.active ? 'active' : 'disabled') + '</span></td>' +
        '<td><div class="row-actions">' +
          '<button class="btn btn-sm" data-act="toggle" data-id="' + u.id + '">' + (u.active ? 'Disable' : 'Enable') + '</button>' +
          '<button class="btn btn-sm" data-act="pw" data-id="' + u.id + '">Reset PW</button>' +
          '<button class="btn btn-sm" data-act="rotate" data-id="' + u.id + '">New link</button>' +
          (u.id === me.id ? '' : '<button class="btn btn-sm btn-danger" data-act="del" data-id="' + u.id + '">Delete</button>') +
        '</div></td>';
      tb.appendChild(tr);
    });

    tb.querySelectorAll('[data-copy]').forEach(function (el) {
      el.addEventListener('click', function () {
        copy(el.dataset.copy);
        toast('Link copied');
      });
    });

    tb.querySelectorAll('[data-act]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.dataset.id, act = b.dataset.act;
        var u = users.filter(function (x) { return x.id === id; })[0];
        if (!u) return;
        if (act === 'toggle') {
          post('/api/admin/users/' + id, { active: !u.active }).then(function () {
            toast('Updated'); loadAll();
          }).catch(function (e) { toast(e.message); });
        } else if (act === 'pw') {
          var np = prompt('New password for ' + u.username + ' (min 5 chars):');
          if (!np) return;
          post('/api/admin/users/' + id, { password: np }).then(function () {
            toast('Password changed'); loadAll();
          }).catch(function (e) { toast(e.message); });
        } else if (act === 'rotate') {
          if (!confirm('Generate a new detector link for ' + u.username + '? The old link stops working.')) return;
          post('/api/admin/users/' + id, { rotate_link: true }).then(function () {
            toast('New link generated'); loadAll();
          }).catch(function (e) { toast(e.message); });
        } else if (act === 'del') {
          if (!confirm('Delete ' + u.username + ' and every capture they own?')) return;
          post('/api/admin/users/' + id + '/delete').then(function () {
            toast('Account deleted'); loadAll();
          }).catch(function (e) { toast(e.message); });
        }
      });
    });
  }

  function renderOwnerFilter() {
    var sel = $('ownerFilter');
    var cur = sel.value;
    sel.innerHTML = '<option value="">All accounts</option>';
    users.forEach(function (u) {
      var o = document.createElement('option');
      o.value = u.id;
      o.textContent = u.username + ' (' + u.captures + ')';
      sel.appendChild(o);
    });
    sel.value = cur;
  }

  $('createForm').addEventListener('submit', function (e) {
    e.preventDefault();
    post('/api/admin/users', {
      username: $('nu').value.trim(),
      password: $('np').value,
      role: $('nr').value,
      brand: $('nb').value.trim()
    }).then(function () {
      $('nu').value = ''; $('np').value = ''; $('nb').value = '';
      toast('Account created'); loadAll();
    }).catch(function (e2) { toast(e2.message); });
  });

  // ---------- captures ----------
  function renderCaps() {
    var flt = $('ownerFilter') ? $('ownerFilter').value : '';
    var list = caps.filter(function (c) { return !flt || c.owner === flt; });
    var box = $('caps');
    box.innerHTML = '';
    $('capCount').textContent = list.length + ' sessions';
    $('empty').style.display = list.length ? 'none' : '';
    list.forEach(function (c) {
      var el = document.createElement('div');
      el.className = 'cap';
      el.innerHTML =
        '<div class="shot">' + (c.thumb ? '<img loading="lazy" src="' + c.thumb + '" alt="">' : '<div class="noimg">NO FRAME</div>') +
          (c.done ? '' : '<div class="live">● live</div>') + '</div>' +
        '<div class="tags"><span class="badge acc">' + c.photos + ' photo</span>' +
          (c.videos ? '<span class="badge">' + c.videos + ' vid</span>' : '') + '</div>' +
        '<div class="meta"><div class="t">' + fmtTime(c.created) + '</div>' +
        '<div class="o">' + esc(c.owner_name) + '</div></div>';
      el.addEventListener('click', function () { openCap(c.id); });
      box.appendChild(el);
    });
  }

  $('ownerFilter').addEventListener('change', renderCaps);

  function openCap(id) {
    openId = id;
    api('/api/captures/' + id).then(function (j) {
      var c = j.capture;
      $('mTitle').textContent = 'Session ' + c.id.slice(0, 8) + ' · ' + c.owner_name;
      $('mSub').textContent = fmtTime(c.created) + '  ·  ' + (c.ip || 'ip unknown') + '  ·  ' + shortUa(c.ua) +
        (c.device ? '  ·  ' + c.device : '');
      var ph = $('mPhotos'), vd = $('mVideos');
      ph.innerHTML = ''; vd.innerHTML = '';
      (c.files || []).forEach(function (f) {
        if (f.kind === 'video') {
          var d = document.createElement('div');
          d.innerHTML = '<video controls playsinline preload="metadata" src="' + f.url + '"></video>' +
            '<div class="tiny mut mono" style="margin:.3rem 0 0">' + f.name + ' · ' + fmtBytes(f.size) + '</div>';
          vd.appendChild(d);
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

  // ---------- settings ----------
  $('allowReg').addEventListener('change', function () {
    post('/api/admin/config', { allow_register: $('allowReg').checked })
      .then(function (j) { $('allowReg').checked = !!j.allow_register; toast('Saved'); })
      .catch(function (e) { toast(e.message); });
  });

  $('pwForm').addEventListener('submit', function (e) {
    e.preventDefault();
    post('/api/me/password', { old: $('pOld').value, new: $('pNew').value })
      .then(function () { $('pOld').value = ''; $('pNew').value = ''; toast('Password updated'); })
      .catch(function (er) { toast(er.message); });
  });

  // ---------- shell ----------
  document.querySelectorAll('.tab[data-view]').forEach(function (t) {
    t.addEventListener('click', function () {
      view = t.dataset.view;
      document.querySelectorAll('.tab[data-view]').forEach(function (x) { x.classList.toggle('active', x === t); });
      $('view-users').style.display = view === 'users' ? '' : 'none';
      $('view-caps').style.display = view === 'caps' ? '' : 'none';
      $('view-settings').style.display = view === 'settings' ? '' : 'none';
    });
  });

  $('refresh').addEventListener('click', function () { loadAll(); toast('Refreshed'); });
  $('logout').addEventListener('click', function () {
    post('/api/logout').catch(function () {}).then(function () { location.href = '/'; });
  });
  $('mClose').addEventListener('click', function () { $('modal').classList.remove('open'); });
  $('modal').addEventListener('click', function (e) { if (e.target === $('modal')) $('modal').classList.remove('open'); });
  $('mDelete').addEventListener('click', function () {
    if (!openId || !confirm('Delete this session?')) return;
    post('/api/captures/' + openId + '/delete').then(function () {
      $('modal').classList.remove('open'); toast('Deleted'); loadAll();
    }).catch(function (e) { toast(e.message); });
  });

  function copy(v) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(v).catch(function () {});
    } else {
      var ta = document.createElement('textarea');
      ta.value = v; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
    }
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
})();
