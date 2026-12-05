/* ИСР — проверка доступа на стороне сайта (работает вместе с Cloudflare Worker).
 *
 * Подключается ПЕРВЫМ скриптом в <head> страницы:  <script src="/isr-gate.js"></script>
 * Эта строка должна быть в index.html. Остальное в index.html можно менять как угодно.
 *
 * Войти в аккаунт (профиль, бейджи) может участник с одной из ролей из списка MEMBER_ROLE_ID (на Worker).
 * json/accessFILE решает только, закрыт ли САЙТ для обычных участников:
 *   {"enabled": true}   сайт закрыт: пускаем только роли из ROLE_ID на Worker
 *   {"enabled": false}  сайт открыт всем; вход нужен лишь для профиля, бейджей и админ-панели
 * Если файл не читается или в нём ошибка — сайт считается ЗАКРЫТЫМ (так безопаснее).
 */
(function () {
  var WORKER_URL = 'https://isr-auth.isr-auth.workers.dev';   // без слеша в конце
  var GATE_PAGE = '/gate.html';
  var ACCESS_FILE = '/json/accessFILE';   // {"enabled": true|false} — включает/выключает вход через Discord
  var KEY = 'isr-auth-token';
  var RECHECK_MS = 60000;   // как часто перепроверять доступ, пока сайт открыт (мс)

  var isGate = !!(document.currentScript && document.currentScript.getAttribute('data-page') === 'gate');
  var store = {
    get: function () { try { return localStorage.getItem(KEY); } catch (e) { return null; } },
    set: function (v) { try { localStorage.setItem(KEY, v); } catch (e) {} },
    del: function () { try { localStorage.removeItem(KEY); } catch (e) {} },
  };

  // токен, пришедший от Worker после входа: #isr_token=...
  var m = location.hash.match(/isr_token=([^&]+)/);
  if (m) {
    store.set(decodeURIComponent(m[1]));
    var back = '';
    try { back = sessionStorage.getItem('isr-after') || ''; sessionStorage.removeItem('isr-after'); } catch (e) {}
    try { history.replaceState(null, '', location.pathname + location.search + (/^#(u\/[\w-]+|admin)$/.test(back) ? back : '')); } catch (e) {}
  }

  /* detail и until нужны только для бана: причина и срок блокировки показываются на странице входа */
  function goGate(reason, detail, until) {
    // запоминаем ссылку на профиль (#u/ID), чтобы после входа открыть именно её
    try { if (/^#(u\/[\w-]+|admin)$/.test(location.hash)) sessionStorage.setItem('isr-after', location.hash); } catch (e) {}
    location.replace(GATE_PAGE + (reason ? '?reason=' + reason + (detail ? '&why=' + encodeURIComponent(String(detail).slice(0, 200)) : '') + (until ? '&until=' + Number(until) : '') : ''));
  }
  /* Возвращает { user } если пускаем, иначе { reason } (reason может быть пустым: просто нужен вход). */
  function check() {
    var token = store.get();
    if (!token) return Promise.resolve({ reason: null });
    return fetch(WORKER_URL + '/api/me', { headers: { Authorization: 'Bearer ' + token } }).then(function (r) {
      if (r.ok) return r.json().then(function (u) { return { user: u }; });
      if (r.status === 401) { store.del(); return { reason: null }; }
      if (r.status === 403) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          store.del(); return { reason: d.error || 'no_role', detail: d.reason || '', until: d.until || null };
        });
      }
      throw new Error('worker ' + r.status);
    });
  }

  /* true — вход отключён в json/accessFILE (сайт открыт всем). Любая ошибка = false (закрыто). */
  function loadAccess() {
    return fetch(ACCESS_FILE + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (c) { return !!c && c.enabled === false; })
      .catch(function () { return false; });
  }
  /* Результат: { open, user, reason }.
     open  — сайт открыт всем (accessFILE enabled:false); user — вошедший (может быть и при open);
     reason — почему не пускаем. Пускаем, если open или (user и user.access: роль из ROLE_ID). */
  function evaluate() {
    return loadAccess().then(function (open) {
      if (!window.ISRGate.configured) return open ? { open: true, user: null } : { reason: 'not_configured' };
      if (open) {
        if (!store.get()) return { open: true, user: null };
        return check().then(function (r) { return { open: true, user: r.user || null }; }, function () { return { open: true, user: null }; });
      }
      return check().then(function (r) {
        if (!r.user) return r;
        return r.user.access ? { user: r.user } : { reason: 'no_role', user: r.user };
      });
    });
  }
  function denied(res) { return !res.open && !(res.user && !res.reason); }

  /* Значок модератора (встроенный SVG, без внешних шрифтов): щит со звездой */
  function staffIcon(px) {
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', px || 16); svg.setAttribute('height', px || 16);
    svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Модератор');
    svg.style.flex = 'none'; svg.style.verticalAlign = '-3px';
    var t = document.createElementNS(NS, 'title'); t.textContent = 'Модератор ИСР'; svg.appendChild(t);
    var p = document.createElementNS(NS, 'path'); p.setAttribute('d', 'M12 1.8 3.6 5v6.2c0 5.2 3.6 9.6 8.4 11 4.8-1.4 8.4-5.8 8.4-11V5L12 1.8Z');
    p.setAttribute('fill', '#F5C400'); p.setAttribute('stroke', '#1E1D18'); p.setAttribute('stroke-width', '1.6'); p.setAttribute('stroke-linejoin', 'round');
    var st = document.createElementNS(NS, 'path'); st.setAttribute('d', 'm12 6.6 1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5L12 6.6Z');
    st.setAttribute('fill', '#1E1D18');
    svg.appendChild(p); svg.appendChild(st); return svg;
  }

  /* ---------- Плашка «Вы вошли как…» (только когда вход включён и человек вошёл) ---------- */
  /* Плашка стоит чуть ниже шапки (шапка липкая, её высота может отличаться на разных экранах и темах) */
  function positionBadge() {
    var el = document.getElementById('isr-badge'); if (!el) return;
    var h = document.querySelector('header.top'), b = h ? h.getBoundingClientRect().bottom : 0;
    el.style.top = Math.max(12, Math.round(b) + 10) + 'px';
  }
  var posTick = 0;
  function posSoon() { if (posTick) return; posTick = requestAnimationFrame(function () { posTick = 0; positionBadge(); }); }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { var b = document.getElementById('isr-badge'); if (b) b.classList.remove('open'); } });   // Esc закрывает меню профиля
  window.addEventListener('resize', posSoon); window.addEventListener('scroll', posSoon, { passive: true });
  function renderBadge(user, open) {
    var old = document.getElementById('isr-badge');
    var showLogin = !user && open && window.ISRGate.configured;     // сайт открыт, человек не вошёл: кнопка «Войти»
    if (!user && !showLogin) { if (old) old.remove(); return; }
    if (!document.body) { document.addEventListener('DOMContentLoaded', function () { renderBadge(user, open); }); return; }

    if (!document.getElementById('isr-badge-style')) {
      var st = document.createElement('style');
      st.id = 'isr-badge-style';
      st.textContent =
        '#isr-badge{position:fixed;right:14px;top:92px;z-index:400;font:13px/1.35 var(--font-body,system-ui,sans-serif);color:var(--ink,#F4E9D8)}' +
        '#isr-badge .b-login{display:inline-flex;align-items:center;padding:8px 14px;border:1px solid var(--line-strong,#5B3A85);background:var(--paper-2,#1E1030);color:inherit;text-decoration:none;font:600 12px var(--font-body,system-ui,sans-serif);letter-spacing:.06em;text-transform:uppercase;border-radius:var(--radius,0)}' +
        '#isr-badge .b-login:hover{border-color:var(--yellow,#FF7A00);color:var(--yellow,#FF7A00)}' +
        '#isr-badge .b-main{display:flex;align-items:center;gap:8px;max-width:210px;padding:4px 10px 4px 4px;cursor:pointer;border:1px solid var(--line-strong,#5B3A85);' +
        'background:var(--paper-2,#1E1030);color:inherit;box-shadow:0 4px 18px rgba(0,0,0,.35);font:inherit;border-radius:var(--radius,0)}' +
        '#isr-badge .b-main:hover{border-color:var(--yellow,#FF7A00)}' +
        '#isr-badge .b-ava{width:26px;height:26px;border-radius:50%;object-fit:cover;background:var(--yellow,#FF7A00);color:var(--paper,#140A1E);' +
        'display:grid;place-items:center;font-weight:700;font-size:13px;flex:none;overflow:hidden}' +
        '#isr-badge .b-txt{display:flex;flex-direction:column;min-width:0;line-height:1.15;text-align:left}' +
        '#isr-badge .b-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600;font-size:13px}' +
        '#isr-badge .b-bal{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:10px;color:var(--ink-soft,#B9A3C9)}' +
        '#isr-badge .b-panel{display:none;position:absolute;right:0;top:calc(100% + 8px);width:280px;max-width:calc(100vw - 24px);padding:14px;' +
        'background:var(--paper-2,#1E1030);border:1px solid var(--line-strong,#5B3A85);border-top:3px solid var(--yellow,#FF7A00);' +
        'box-shadow:0 10px 30px rgba(0,0,0,.45);border-radius:var(--radius,0)}' +
        '#isr-badge.open .b-panel{display:block}' +
        '#isr-badge .b-lbl{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-soft,#B9A3C9);margin:0 0 4px}' +
        '#isr-badge .b-who{font-weight:700;font-size:15px;word-break:break-word}' +
        '#isr-badge .b-id{font-size:11px;color:var(--ink-soft,#B9A3C9);margin-bottom:10px}' +
                                        '#isr-badge .b-out{width:100%;padding:8px;cursor:pointer;border:1px solid var(--line-strong,#5B3A85);background:transparent;color:inherit;font:inherit}' +
        '#isr-badge .b-out:hover{border-color:var(--yellow,#FF7A00);color:var(--yellow,#FF7A00)}' +
        '#isr-badge .b-prof{display:block;text-align:center;text-decoration:none;margin-bottom:6px}' +
        '#isr-badge .b-staff{display:inline-flex;align-items:center;gap:5px;margin-left:6px;font-size:11px;color:var(--yellow,#FF7A00);font-weight:700}' +
        '@media (max-width:900px){#isr-badge .b-txt{display:none}#isr-badge .b-main{padding:3px}}' +
        '@media print{#isr-badge{display:none}}';
      document.head.appendChild(st);
    }

    var el = document.createElement('div');
    el.id = 'isr-badge';
    function mk(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
    function place() {                                   // плашка висит под шапкой в правом верхнем углу
      var wasOpen = old && old.classList.contains('open');
      if (old) old.remove();
      document.body.appendChild(el);
      if (wasOpen) el.classList.add('open');
      positionBadge();
    }
    if (showLogin) {
      var lg = dcButton('Войти через Discord', window.ISRGate.loginUrl()); lg.classList.add('sm');                // кнопка в стиле Discord
      lg.addEventListener('click', function () { try { if (/^#(u\/[\w-]+|admin)$/.test(location.hash)) sessionStorage.setItem('isr-after', location.hash); } catch (e) {} });
      el.appendChild(lg); place(); return;
    }

    // кнопка-плашка: аватар + ник
    var main = mk('button', 'b-main'); main.type = 'button'; main.title = 'Профиль Discord';
    var name = user.name || 'Пользователь';
    var ava;
    if (user.avatar && /^[a-zA-Z0-9_]+$/.test(user.avatar) && /^\d+$/.test(user.id)) {
      ava = document.createElement('img'); ava.className = 'b-ava'; ava.alt = '';
      ava.src = 'https://cdn.discordapp.com/avatars/' + user.id + '/' + user.avatar + '.png?size=64';
      ava.onerror = function () { var f = mk('span', 'b-ava', name.charAt(0).toUpperCase()); ava.replaceWith(f); };
    } else { ava = mk('span', 'b-ava', name.charAt(0).toUpperCase()); }
    var txt = mk('span', 'b-txt'), nm = mk('span', 'b-name', name);
    if (user.staff) { nm.appendChild(document.createTextNode(' ')); nm.appendChild(staffIcon(13)); }
    var tot = user.balance && isFinite(Number(user.balance.total)) ? Number(user.balance.total).toLocaleString('ru-RU') : '—';
    txt.appendChild(nm); txt.appendChild(mk('span', 'b-bal', 'Итоговый баланс: ' + tot));
    main.appendChild(ava); main.appendChild(txt);

    // выпадающая панель: кто вошёл, профиль, админ-панель, выход
    var panel = mk('div', 'b-panel');
    panel.appendChild(mk('div', 'b-lbl', 'Вы вошли как'));
    var who = mk('div', 'b-who', name); if (user.staff) { who.appendChild(document.createTextNode(' ')); who.appendChild(staffIcon(16)); } panel.appendChild(who);
    panel.appendChild(mk('div', 'b-id', 'Discord ID: ' + user.id));
    if (/^\d+$/.test(user.id)) {
      var prof = mk('a', 'b-out b-prof', 'Мой профиль'); prof.href = '#u/' + user.id;
      prof.addEventListener('click', function () { el.classList.remove('open'); });
      panel.appendChild(prof);
    }
    if (user.staff) {
      var adm = mk('a', 'b-out b-prof', 'Админ-панель'); adm.href = '#admin';
      adm.addEventListener('click', function () { el.classList.remove('open'); });
      panel.appendChild(adm);
    }
    var out = mk('button', 'b-out', 'Выйти'); out.type = 'button';
    out.onclick = function () { window.ISRGate.logout(); };
    panel.appendChild(out);

    main.onclick = function (e) { e.stopPropagation(); el.classList.toggle('open'); };
    if (!window.__isrBadgeClose) {
      window.__isrBadgeClose = true;
      document.addEventListener('click', function (e) {
        var b = document.getElementById('isr-badge');
        if (b && !b.contains(e.target)) b.classList.remove('open');
      });
    }

    el.appendChild(panel); el.appendChild(main);
    place();
  }

  /* Кнопка «Войти через Discord» в стиле Discord (фирменный синий, скруглённая, логотип слева).
     Стили вставляются отсюда, поэтому кнопка одинаково выглядит на плашке, на странице входа (gate.html) и в профилях. */
  var DC_PATH = 'M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z';
  function injectDcStyle() {
    if (document.getElementById('isr-dc-style')) return;
    var st = document.createElement('style'); st.id = 'isr-dc-style';
    st.textContent =
      ".dc-btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;box-sizing:border-box;min-height:46px;padding:0 24px;border:0;border-radius:8px;background:#5865F2;color:#fff;" +
      "font:600 15px/1 'IBM Plex Sans','Segoe UI',system-ui,sans-serif;letter-spacing:0;text-transform:none;text-decoration:none;cursor:pointer;" +
      "box-shadow:0 2px 0 rgba(0,0,0,.28),0 10px 24px -10px rgba(88,101,242,.8);transition:background .15s,transform .12s,box-shadow .15s}" +
      ".dc-btn:hover{background:#4752C4;color:#fff}.dc-btn:active{background:#3C45A5;transform:translateY(1px);box-shadow:0 1px 0 rgba(0,0,0,.28)}" +
      ".dc-btn:focus-visible{outline:3px solid #fff;outline-offset:2px;box-shadow:0 0 0 6px #5865F2}" +
      ".dc-btn svg{width:24px;height:24px;fill:#fff;flex:none}.dc-btn.off{opacity:.45;pointer-events:none}.dc-btn.noicon svg{display:none}" +
      ".dc-btn.sm{min-height:36px;padding:0 14px;font-size:13px;gap:8px;border-radius:6px}.dc-btn.sm svg{width:20px;height:20px}.dc-btn.full{width:100%;max-width:360px}" +
      "@media (prefers-reduced-motion:reduce){.dc-btn{transition:none}}";
    (document.head || document.documentElement).appendChild(st);
  }
  function dcButton(text, href) {
    injectDcStyle();
    var a = document.createElement('a'); a.className = 'dc-btn'; a.href = href || '#';
    var ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); p.setAttribute('d', DC_PATH); svg.appendChild(p); a.appendChild(svg);
    var s = document.createElement('span'); s.textContent = text || 'Войти через Discord'; a.appendChild(s);
    return a;
  }
  injectDcStyle();

  window.ISRGate = {
    workerUrl: WORKER_URL,
    dcButton: dcButton,
    token: function () { return store.get(); },
    configured: WORKER_URL.indexOf('ВАШ-') === -1,
    loginUrl: function () { return WORKER_URL + '/auth/login?return=' + encodeURIComponent(location.origin); },
    logout: function () { store.del(); goGate(); },
    check: check,
    loadAccess: loadAccess,
    evaluate: evaluate,
    staffIcon: staffIcon,
  };

  if (isGate) return;   // gate.html сама решает, что показывать

  // Прячем страницу до подтверждения (fail closed: при любой ошибке — на gate.html)
  var hide = document.createElement('style');
  hide.id = 'isr-gate-hide';
  hide.textContent = 'html{visibility:hidden!important}';
  document.documentElement.appendChild(hide);

  evaluate().then(function (res) {
    if (denied(res)) return goGate(res.reason, res.detail, res.until);
    window.ISR_USER = res.user || null;
    hide.remove();
    renderBadge(res.user || null, !!res.open);
    document.dispatchEvent(new CustomEvent('isr-auth', { detail: res.user || null }));

    // Пока страница открыта, периодически перепроверяем доступ (сняли роль, забанили, включили закрытый режим — выкидывает на gate.html)
    var recheck = function () {
      if (document.hidden) return;                  // вкладка в фоне: не тратим запросы (при возврате проверим сразу)
      evaluate().then(function (r) {
        if (denied(r)) return goGate(r.reason, r.detail, r.until);
        window.ISR_USER = r.user || null;
        renderBadge(r.user || null, !!r.open);
      }).catch(function () {});
    };
    setInterval(recheck, RECHECK_MS);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) recheck(); });
  }).catch(function () { goGate('unavailable'); });
})();
