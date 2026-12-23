(function () {
  var me = null, users = [], caps = [], view = 'users', openId = null;
  var sel = {}, detailUid = null, detail = null;
  var lbList = [], lbIndex = 0;

  function $(id) { return document.getElementById(id); }

  function toast(t) {
    var el = $('toast');
    el.textContent = t;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('show'); }, 2400);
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

  function fmtAgo(sec) {
    if (!sec) return 'never';
    var s = Math.max(0, Math.floor(Date.now() / 1000) - sec);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    if (s < 86400 * 30) return Math.floor(s / 86400) + 'd ago';
    return fmtTime(sec).slice(0, 10);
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

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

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
      $('stPhotos').textContent = s.photos != null ? s.photos : 0;
      $('st24').textContent = s.last24;
      $('stSize').textContent = fmtBytes(s.media_bytes);
      $('allowReg').checked = !!s.allow_register;
    }).catch(function () {});

    api('/api/admin/users').then(function (j) {
      users = j.users || [];
      $('allowReg').checked = !!j.allow_register;
      // drop selections of deleted users
      var alive = {};
      users.forEach(function (u) { alive[u.id] = 1; });
      Object.keys(sel).forEach(function (k) { if (!alive[k]) delete sel[k]; });
      renderUsers();
      renderOwnerFilter();
    }).catch(function (e) { toast(e.message); });

    api('/api/captures').then(function (j) {
      caps = j.captures || [];
      renderCaps();
    }).catch(function () {});
  }

  // ---------- users ----------
  function visibleUsers() {
    var q = ($('userSearch').value || '').trim().toLowerCase();
    var list = users.filter(function (u) {
      return !q || u.username.toLowerCase().indexOf(q) >= 0 || (u.id || '').toLowerCase().indexOf(q) >= 0;
    });
    var sort = $('userSort').value;
    list.sort(function (a, b) {
      if (sort === 'name') return a.username.localeCompare(b.username);
      if (sort === 'photos') return (b.photos || 0) - (a.photos || 0);
      if (sort === 'active') return (b.last || 0) - (a.last || 0);
      return (b.created || 0) - (a.created || 0);
    });
    return list;
  }

  function renderUsers() {
    var tb = $('userRows');
    var list = visibleUsers();
    var selected = 0;
    list.forEach(function (u) { if (sel[u.id]) selected++; });
    tb.innerHTML = '';
    $('userCount').textContent = list.length + (list.length === 1 ? ' account' : ' accounts');
    $('userEmpty').style.display = list.length ? 'none' : '';

    list.forEach(function (u) {
      var tr = document.createElement('tr');
      var link = location.origin + u.link;
      var thumb = u.thumb
        ? '<img src="' + esc(u.thumb) + '" alt="">'
        : '<span>' + esc((u.username[0] || '?').toUpperCase()) + '</span>';
      tr.innerHTML =
        '<td><input type="checkbox" class="usel" data-id="' + esc(u.id) + '"' + (sel[u.id] ? ' checked' : '') + '></td>' +
        '<td><div class="uacct">' +
          '<div class="uthumb" data-open="' + esc(u.id) + '">' + thumb + '</div>' +
          '<div><button class="ulink" data-open="' + esc(u.id) + '">' + esc(u.username) + '</button>' +
            '<div class="sub">#' + esc(u.id.slice(0, 6)) + ' · joined ' + fmtTime(u.created) + '</div></div>' +
        '</div></td>' +
        '<td><span class="badge ' + (u.role === 'admin' ? 'warn' : '') + '">' + esc(u.role) + '</span></td>' +
        '<td class="mono">' + (u.photos || 0) + ' <span class="mut tiny">photo</span>' +
          (u.videos ? '<br>' + u.videos + ' <span class="mut tiny">vid</span>' : '') + '</td>' +
        '<td class="mono">' + fmtBytes(u.bytes || 0) + '</td>' +
        '<td><div class="sub">' + fmtAgo(u.last) + '</div>' +
          (u.last_ip ? '<div class="sub">' + esc(u.last_ip) + '</div>' : '') + '</td>' +
        '<td><span class="badge ' + (u.active ? 'acc' : 'bad') + '">' + (u.active ? 'active' : 'disabled') + '</span></td>' +
        '<td><div class="row-actions">' +
          '<button class="btn btn-sm btn-primary" data-open="' + esc(u.id) + '">View</button>' +
          '<button class="btn btn-sm" data-act="toggle" data-id="' + esc(u.id) + '">' + (u.active ? 'Disable' : 'Enable') + '</button>' +
          '<button class="btn btn-sm" data-act="pw" data-id="' + esc(u.id) + '">Reset PW</button>' +
          '<button class="btn btn-sm" data-act="rotate" data-id="' + esc(u.id) + '">New link</button>' +
          (u.id === me.id ? '' : '<button class="btn btn-sm btn-danger" data-act="del" data-id="' + esc(u.id) + '">Delete</button>') +
        '</div></td>';
      tb.appendChild(tr);
    });

    tb.querySelectorAll('[data-open]').forEach(function (el) {
      el.addEventListener('click', function () { openUser(el.dataset.open); });
    });
    tb.querySelectorAll('.usel').forEach(function (cb) {
      cb.addEventListener('change', function () {
        if (cb.checked) sel[cb.dataset.id] = 1; else delete sel[cb.dataset.id];
        updateBulkBar();
      });
    });
    tb.querySelectorAll('[data-act]').forEach(function (b) {
      b.addEventListener('click', function () { userAction(b.dataset.id, b.dataset.act); });
    });
    updateBulkBar();
  }

  function updateBulkBar() {
    var ids = Object.keys(sel);
    $('bulkbar').style.display = ids.length ? '' : 'none';
    $('bulkCount').textContent = ids.length + ' selected';
    var all = $('selAll');
    var visible = visibleUsers();
    var visSel = visible.filter(function (u) { return sel[u.id]; }).length;
    all.checked = visible.length > 0 && visSel === visible.length;
    all.indeterminate = visSel > 0 && visSel < visible.length;
  }

  function userAction(id, act) {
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
        if (detailUid === id) openUser(id, true);
      }).catch(function (e) { toast(e.message); });
    } else if (act === 'del') {
      if (!confirm('Delete ' + u.username + ' and every capture they own?')) return;
      post('/api/admin/users/' + id + '/delete').then(function () {
        toast('Account deleted'); loadAll();
      }).catch(function (e) { toast(e.message); });
    }
  }

  $('userSearch').addEventListener('input', renderUsers);
  $('userSort').addEventListener('change', renderUsers);
  $('selAll').addEventListener('change', function () {
    var on = $('selAll').checked;
    visibleUsers().forEach(function (u) { if (on) sel[u.id] = 1; else delete sel[u.id]; });
    renderUsers();
  });
  $('bulkClear').addEventListener('click', function () { sel = {}; renderUsers(); });

  document.querySelectorAll('[data-bulk]').forEach(function (b) {
    b.addEventListener('click', function () {
      var ids = Object.keys(sel);
      if (!ids.length) return;
      var action = b.dataset.bulk;
      if (action === 'delete' && !confirm('Delete ' + ids.length + ' account(s) and all their captures?')) return;
      post('/api/admin/users/bulk', { ids: ids, action: action }).then(function (j) {
        sel = {};
        toast('Done: ' + j.done + (j.skipped ? ' · skipped: ' + j.skipped : ''));
        loadAll();
      }).catch(function (e) { toast(e.message); });
    });
  });

  function renderOwnerFilter() {
    var selEl = $('ownerFilter');
    var cur = selEl.value;
    selEl.innerHTML = '<option value="">All accounts</option>';
    users.forEach(function (u) {
      var o = document.createElement('option');
      o.value = u.id;
      o.textContent = u.username + ' (' + u.captures + ')';
      selEl.appendChild(o);
    });
    selEl.value = cur;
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

  // ---------- user detail ----------
  function openUser(id, silent) {
    detailUid = id;
    if (!silent) {
      $('mainView').style.display = 'none';
      $('view-user').style.display = '';
      $('uhead').innerHTML = '<div class="card pad-lg"><div class="tiny mut">Loading…</div></div>';
      window.scrollTo(0, 0);
    }
    api('/api/admin/users/' + id).then(function (j) {
      if (detailUid !== id) return;
      detail = j;
      renderUserDetail(j);
    }).catch(function (e) {
      toast(e.message);
      if (!silent) backToMain();
    });
  }

  function backToMain() {
    detailUid = null; detail = null;
    $('view-user').style.display = 'none';
    $('mainView').style.display = '';
    loadAll();
  }

  function renderUserDetail(j) {
    var u = j.user;
    var link = location.origin + u.link;
    var av = u.thumb
      ? '<div class="uavatar"><img src="' + esc(u.thumb) + '" alt=""></div>'
      : '<div class="uavatar"><span>' + esc((u.username[0] || '?').toUpperCase()) + '</span></div>';
    var ips = (u.ips || []).map(function (ip) { return '<span class="badge mono">' + esc(ip) + '</span>'; }).join(' ');
    $('uhead').innerHTML =
      '<div class="card pad-lg">' +
        '<div class="uhead-top">' +
          av +
          '<div class="uhead-info">' +
            '<h2>' + esc(u.username) + '</h2>' +
            '<div class="uhead-badges">' +
              '<span class="badge ' + (u.role === 'admin' ? 'warn' : '') + '">' + esc(u.role) + '</span>' +
              '<span class="badge ' + (u.active ? 'acc' : 'bad') + '">' + (u.active ? 'active' : 'disabled') + '</span>' +
              '<span class="sub mono">#' + esc(u.id) + '</span>' +
            '</div>' +
            '<div class="sub">Joined ' + fmtTime(u.created) + ' · last login ' + (u.last_login ? fmtTime(u.last_login) : 'never') +
              ' · last capture ' + fmtAgo(u.last) + '</div>' +
          '</div>' +
          '<div class="spacer"></div>' +
          '<button class="btn btn-sm" id="uRefresh">Refresh</button>' +
        '</div>' +

        '<div class="uchips">' +
          '<div class="uchip"><b>' + (u.captures || 0) + '</b><span>sessions</span></div>' +
          '<div class="uchip"><b>' + (u.photos || 0) + '</b><span>photos</span></div>' +
          '<div class="uchip"><b>' + (u.videos || 0) + '</b><span>videos</span></div>' +
          '<div class="uchip"><b>' + fmtBytes(u.bytes || 0) + '</b><span>storage</span></div>' +
        '</div>' +

        '<div class="linkbox" style="margin-top:.9rem">' +
          '<span class="mono tiny" style="word-break:break-all">' + esc(link) + '</span>' +
          '<button class="btn btn-sm" id="uCopyLink">Copy</button>' +
          '<a class="btn btn-sm" href="' + esc(u.link) + '" target="_blank" rel="noopener">Open</a>' +
        '</div>' +
        (ips ? '<div class="tiny mut" style="margin-top:.6rem">IPs: ' + ips + '</div>' : '') +

        '<div class="row-actions" style="margin-top:1rem">' +
          '<a class="btn btn-sm btn-primary" href="/api/admin/users/' + esc(u.id) + '/zip">Download all (.zip)</a>' +
          '<button class="btn btn-sm" id="uToggle">' + (u.active ? 'Disable' : 'Enable') + '</button>' +
          '<button class="btn btn-sm" id="uPw">Reset PW</button>' +
          '<button class="btn btn-sm" id="uRotate">New link</button>' +
          '<button class="btn btn-sm" id="uRole">' + (u.role === 'admin' ? 'Make user' : 'Make admin') + '</button>' +
          '<button class="btn btn-sm" id="uClear">Delete all captures</button>' +
          (u.id === me.id ? '' : '<button class="btn btn-sm btn-danger" id="uDel">Delete account</button>') +
        '</div>' +
      '</div>';

    $('uRefresh').addEventListener('click', function () { openUser(u.id, true); toast('Refreshed'); });
    $('uCopyLink').addEventListener('click', function () { copy(link); toast('Link copied'); });
    $('uToggle').addEventListener('click', function () {
      post('/api/admin/users/' + u.id, { active: !u.active }).then(function () {
        toast('Updated'); openUser(u.id, true); loadAll();
      }).catch(function (e) { toast(e.message); });
    });
    $('uPw').addEventListener('click', function () {
      var np = prompt('New password for ' + u.username + ' (min 5 chars):');
      if (!np) return;
      post('/api/admin/users/' + u.id, { password: np }).then(function () {
        toast('Password changed');
      }).catch(function (e) { toast(e.message); });
    });
    $('uRotate').addEventListener('click', function () {
      if (!confirm('Generate a new detector link for ' + u.username + '? The old link stops working.')) return;
      post('/api/admin/users/' + u.id, { rotate_link: true }).then(function () {
        toast('New link generated'); openUser(u.id, true); loadAll();
      }).catch(function (e) { toast(e.message); });
    });
    $('uRole').addEventListener('click', function () {
      var nr = u.role === 'admin' ? 'user' : 'admin';
      post('/api/admin/users/' + u.id, { role: nr }).then(function () {
        toast('Role updated'); openUser(u.id, true); loadAll();
      }).catch(function (e) { toast(e.message); });
    });
    $('uClear').addEventListener('click', function () {
      if (!confirm('Delete every photo and clip of ' + u.username + '? The account stays.')) return;
      post('/api/admin/users/' + u.id + '/clear').then(function (r) {
        toast('Removed ' + r.removed + ' session(s)'); openUser(u.id, true); loadAll();
      }).catch(function (e) { toast(e.message); });
    });
    if ($('uDel')) {
      $('uDel').addEventListener('click', function () {
        if (!confirm('Delete ' + u.username + ' and every capture they own? This cannot be undone.')) return;
        post('/api/admin/users/' + u.id + '/delete').then(function () {
          toast('Account deleted'); backToMain();
        }).catch(function (e) { toast(e.message); });
      });
    }

    // photos
    var ph = $('uPhotos'), photos = j.photos || [];
    ph.innerHTML = '';
    $('uPhotoCount').textContent = photos.length;
    $('uPhotosEmpty').style.display = photos.length ? 'none' : '';
    photos.forEach(function (f, i) {
      var d = document.createElement('div');
      d.className = 'ugrid-item';
      d.innerHTML =
        '<a href="' + esc(f.url) + '" target="_blank" rel="noopener" data-lb="' + i + '">' +
          '<img loading="lazy" src="' + esc(f.url) + '" alt=""></a>' +
        '<button class="ph-del" title="Delete photo" data-cap="' + esc(f.session) + '" data-name="' + esc(f.name) + '">×</button>' +
        '<div class="ph-meta">' + fmtTime(f.created) + '</div>';
      ph.appendChild(d);
    });
    ph.querySelectorAll('[data-lb]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        openLightbox(photos, parseInt(a.dataset.lb, 10));
      });
    });
    ph.querySelectorAll('.ph-del').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        if (!confirm('Delete this photo?')) return;
        post('/api/captures/' + b.dataset.cap + '/files/' + encodeURIComponent(b.dataset.name) + '/delete')
          .then(function () { toast('Photo deleted'); openUser(u.id, true); loadAll(); })
          .catch(function (er) { toast(er.message); });
      });
    });

    // videos
    var vd = $('uVideos'), videos = j.videos || [];
    vd.innerHTML = '';
    $('uVideoCount').textContent = videos.length;
    $('uVideosEmpty').style.display = videos.length ? 'none' : '';
    videos.forEach(function (f) {
      var d = document.createElement('div');
      d.className = 'vid-item';
      d.innerHTML =
        '<video controls playsinline preload="metadata" src="' + esc(f.url) + '"></video>' +
        '<div class="ph-meta">' + fmtTime(f.created) + ' · ' + fmtBytes(f.size) +
          ' <button class="linkbtn ph-del">delete</button></div>';
      d.querySelector('.ph-del').addEventListener('click', function () {
        if (!confirm('Delete this clip?')) return;
        post('/api/captures/' + f.session + '/files/' + encodeURIComponent(f.name) + '/delete')
          .then(function () { toast('Clip deleted'); openUser(u.id, true); loadAll(); })
          .catch(function (er) { toast(er.message); });
      });
      vd.appendChild(d);
    });

    // sessions table
    var tb = $('uSessions');
    tb.innerHTML = '';
    (j.sessions || []).forEach(function (c) {
      var tr = document.createElement('tr');
      tr.innerHTML =
        '<td class="mono">' + esc(c.id) + '</td>' +
        '<td>' + fmtTime(c.created) + '</td>' +
        '<td class="mono">' + esc(c.ip || '—') + '</td>' +
        '<td class="mono">' + c.photos + ' photo' + (c.videos ? ' · ' + c.videos + ' vid' : '') + '</td>' +
        '<td class="tiny mut">' + esc(shortUa(c.ua)) + '</td>' +
        '<td><div class="row-actions">' +
          '<button class="btn btn-sm" data-cap-view="' + esc(c.id) + '">View</button>' +
          '<button class="btn btn-sm btn-danger" data-cap-del="' + esc(c.id) + '">Delete</button>' +
        '</div></td>';
      tb.appendChild(tr);
    });
    tb.querySelectorAll('[data-cap-view]').forEach(function (b) {
      b.addEventListener('click', function () { openCap(b.dataset.capView, true); });
    });
    tb.querySelectorAll('[data-cap-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!confirm('Delete this session and its files?')) return;
        post('/api/captures/' + b.dataset.capDel + '/delete').then(function () {
          toast('Session deleted'); openUser(u.id, true); loadAll();
        }).catch(function (er) { toast(er.message); });
      });
    });
  }

  $('uBack').addEventListener('click', backToMain);

  // ---------- lightbox ----------
  function openLightbox(list, idx) {
    lbList = list || [];
    lbIndex = idx || 0;
    if (!lbList.length) return;
    $('lightbox').classList.add('open');
    showLightbox();
  }

  function showLightbox() {
    var f = lbList[lbIndex];
    if (!f) return;
    $('lbImg').src = f.url;
    $('lbCap').textContent = fmtTime(f.created) + (f.ip ? '  ·  ' + f.ip : '') + '  ·  ' + (lbIndex + 1) + ' / ' + lbList.length;
    $('lbPrev').style.display = lbList.length > 1 ? '' : 'none';
    $('lbNext').style.display = lbList.length > 1 ? '' : 'none';
  }

  function closeLightbox() {
    $('lightbox').classList.remove('open');
    $('lbImg').src = '';
  }

  $('lbClose').addEventListener('click', closeLightbox);
  $('lbPrev').addEventListener('click', function (e) {
    e.stopPropagation();
    lbIndex = (lbIndex - 1 + lbList.length) % lbList.length;
    showLightbox();
  });
  $('lbNext').addEventListener('click', function (e) {
    e.stopPropagation();
    lbIndex = (lbIndex + 1) % lbList.length;
    showLightbox();
  });
  $('lightbox').addEventListener('click', function (e) {
    if (e.target === $('lightbox') || e.target.classList.contains('lb-stage')) closeLightbox();
  });
  document.addEventListener('keydown', function (e) {
    if (!$('lightbox').classList.contains('open')) return;
    if (e.key === 'Escape') closeLightbox();
    if (e.key === 'ArrowLeft' && lbList.length > 1) { lbIndex = (lbIndex - 1 + lbList.length) % lbList.length; showLightbox(); }
    if (e.key === 'ArrowRight' && lbList.length > 1) { lbIndex = (lbIndex + 1) % lbList.length; showLightbox(); }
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
      el.addEventListener('click', function () { openCap(c.id, false); });
      box.appendChild(el);
    });
  }

  $('ownerFilter').addEventListener('change', renderCaps);

  function openCap(id, fromDetail) {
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
          d.className = 'mfile';
          d.innerHTML = '<video controls playsinline preload="metadata" src="' + f.url + '"></video>' +
            '<div class="tiny mut mono" style="margin:.3rem 0 0">' + esc(f.name) + ' · ' + fmtBytes(f.size) +
            ' <button class="linkbtn m-del">delete</button></div>';
          d.querySelector('.m-del').addEventListener('click', function () {
            if (!confirm('Delete this clip?')) return;
            post('/api/captures/' + c.id + '/files/' + encodeURIComponent(f.name) + '/delete').then(function () {
              $('modal').classList.remove('open'); toast('Deleted');
              if (fromDetail && detailUid) openUser(detailUid, true); else loadAll();
            }).catch(function (e) { toast(e.message); });
          });
          vd.appendChild(d);
        } else {
          var a = document.createElement('div');
          a.className = 'mfile';
          a.innerHTML = '<a href="' + f.url + '" target="_blank" rel="noopener"><img loading="lazy" src="' + f.url + '" alt=""></a>' +
            '<button class="ph-del" title="Delete photo">×</button>';
          a.querySelector('.ph-del').addEventListener('click', function (e) {
            e.preventDefault();
            if (!confirm('Delete this photo?')) return;
            post('/api/captures/' + c.id + '/files/' + encodeURIComponent(f.name) + '/delete').then(function () {
              toast('Deleted');
              openCap(c.id, fromDetail);
              if (fromDetail && detailUid) openUser(detailUid, true); else loadAll();
            }).catch(function (er) { toast(er.message); });
          });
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
    var fromDetail = detailUid;
    post('/api/captures/' + openId + '/delete').then(function () {
      $('modal').classList.remove('open'); toast('Deleted'); loadAll();
      if (fromDetail) openUser(fromDetail, true);
    }).catch(function (e) { toast(e.message); });
  });
})();
