(function () {
  var mode = 'login';
  var tabs = document.querySelectorAll('.tab');
  var form = document.getElementById('form');
  var msg = document.getElementById('msg');
  var btn = document.getElementById('submit');
  var userEl = document.getElementById('username');
  var passEl = document.getElementById('password');
  var hint = document.getElementById('hint');

  var clock = document.getElementById('clock');
  function tick() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    if (clock) clock.textContent = p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + ' local';
  }
  tick(); setInterval(tick, 1000);

  tabs.forEach(function (t) {
    t.addEventListener('click', function () {
      mode = t.dataset.mode;
      tabs.forEach(function (x) { x.classList.toggle('active', x === t); });
      btn.textContent = mode === 'login' ? 'Sign in' : 'Create account';
      hint.textContent = mode === 'login'
        ? 'Admin? use your admin credentials — you land in the admin console.'
        : 'New account gets its own private detector link right away.';
      msg.textContent = '';
      msg.className = 'msg';
    });
  });

  function show(text, good) {
    msg.textContent = text || '';
    msg.className = 'msg' + (good ? ' ok' : '');
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var u = userEl.value.trim();
    var p = passEl.value;
    if (!u || !p) return show('Fill in both fields');
    btn.disabled = true;
    btn.textContent = mode === 'login' ? 'Signing in…' : 'Creating…';
    fetch('/api/' + mode, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: u, password: p })
    })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) throw new Error(j.error || 'Failed');
        var role = (j.user && j.user.role) || 'user';
        location.href = role === 'admin' ? '/admin' : '/app';
      })
      .catch(function (err) {
        show(err.message || 'Something went wrong');
        btn.disabled = false;
        btn.textContent = mode === 'login' ? 'Sign in' : 'Create account';
      });
  });
})();
