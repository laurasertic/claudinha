/* ═══════════════════════════════════════════════════════════
   CLAUDINHA NA NUVEM
   Login (mesma conta do Bolso), agenda, tarefas e mercado no banco,
   e conexão com o robô do Telegram.
   Sem login, o app continua funcionando só no aparelho, como antes.
   ═══════════════════════════════════════════════════════════ */

const SB_URL = 'https://vabgilfcfuyhvimlgyoq.supabase.co';
const SB_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZhYmdpbGZjZnV5aHZpbWxneW9xIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU2ODQ5MTQsImV4cCI6MjExMTI2MDkxNH0.9F0KTPDYpeRckezy1E3evSP9579ccTPN4QCCkZtcfaQ';
const BOT_FN = SB_URL + '/functions/v1/telegram-bot';

const sb = window.supabase ? window.supabase.createClient(SB_URL, SB_ANON) : null;
let cloudUser = null;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const sameDay = (a, b) => ymd(a) === ymd(b);

screens.mercado = 'scr-mercado';

/* ─────────────── Conta ─────────────── */

function cloudLoginPrompt() {
  if (!sb) { toast('Sem conexão com o servidor 😕'); return; }
  openModal(`
    <div class="modal-title">Entrar</div>
    <div style="padding:0 20px 6px;font-size:13px;color:var(--t2);line-height:1.45;">Use a mesma conta do Bolso. Assim seus dados ficam iguais no celular e no computador, e o robô do Telegram consegue mexer na sua agenda.</div>
    <div class="modal-field"><label class="modal-label">E-mail</label>
      <input class="modal-input" id="login-email" type="email" autocomplete="username" inputmode="email"></div>
    <div class="modal-field"><label class="modal-label">Senha</label>
      <input class="modal-input" id="login-pass" type="password" autocomplete="current-password"></div>
    <div id="login-err" style="padding:4px 20px 0;font-size:13px;color:var(--rose);"></div>
    <div class="modal-actions">
      <button class="modal-btn-cancel" onclick="_closeModal()">Cancelar</button>
      <button class="modal-btn-save" id="login-btn" onclick="cloudLogin()">Entrar</button>
    </div>`);
}

async function cloudLogin() {
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-pass').value;
  const err = document.getElementById('login-err');
  const btn = document.getElementById('login-btn');
  if (!email || !password) { err.textContent = 'Preenche e-mail e senha 🙂'; return; }
  btn.textContent = 'Entrando…';
  const { error } = await sb.auth.signInWithPassword({ email, password });
  btn.textContent = 'Entrar';
  if (error) { err.textContent = 'Não deu certo: confere o e-mail e a senha.'; return; }
  _closeModal();
  toast('Bem-vinda! 💖');
}

async function cloudLogout() {
  if (!confirm('Sair da conta neste aparelho?')) return;
  await sb.auth.signOut();
  location.reload();
}

function homeBanner(html, onclick) {
  let b = document.getElementById('home-banner');
  if (!b) {
    b = document.createElement('div');
    b.id = 'home-banner';
    b.className = 'card';
    b.style.cursor = 'pointer';
    document.querySelector('#scr-home .scroll').prepend(b);
  }
  b.hidden = !html;
  b.innerHTML = html ? `<div class="card-inner" style="display:flex;align-items:center;gap:12px;">${html}<span style="margin-left:auto;color:var(--t3);font-size:20px;">›</span></div>` : '';
  b.onclick = onclick || null;
}

async function paintAccount() {
  if (!cloudUser) {
    homeBanner(`<span style="font-size:22px;">🔐</span><div><div style="font-weight:600;">Entrar na sua conta</div><div style="font-size:13px;color:var(--t2);">Pra sincronizar e conectar o Telegram</div></div>`, cloudLoginPrompt);
  }
  const login = document.getElementById('acc-login');
  const user = document.getElementById('acc-user');
  const tgRow = document.getElementById('acc-telegram');
  if (!login) return;
  login.hidden = !!cloudUser;
  user.hidden = !cloudUser;
  tgRow.hidden = !cloudUser;
  if (!cloudUser) return;
  document.getElementById('acc-email').textContent = cloudUser.email;
  const { data } = await sb.from('claudinha_telegram').select('chat_id').maybeSingle();
  document.getElementById('acc-tg-status').textContent = data ? 'Conectado ✅' : 'Conectar ›';
  tgRow.dataset.linked = data ? '1' : '';
  homeBanner(data ? '' : `<span style="font-size:22px;">✈️</span><div><div style="font-weight:600;">Conectar o Telegram</div><div style="font-size:13px;color:var(--t2);">Aí é só mandar áudio pra Claudinha</div></div>`, cloudConnectTelegram);
}

/* ─────────────── Telegram ─────────────── */

async function cloudConnectTelegram() {
  const row = document.getElementById('acc-telegram');
  if (row.dataset.linked) {
    if (!confirm('Desconectar o Telegram? O robô para de mexer na sua agenda até você conectar de novo.')) return;
    await sb.from('claudinha_telegram').delete().eq('user_id', cloudUser.id);
    paintAccount();
    return;
  }
  let username = null;
  try { username = (await fetch(BOT_FN + '?me=1').then(r => r.json())).username; } catch (e) {}
  if (!username) { toast('O robô ainda não foi ligado 🤖'); return; }

  const bytes = crypto.getRandomValues(new Uint8Array(9));
  const code = [...bytes].map(b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
  const { error } = await sb.from('claudinha_link_codes').insert({ code });
  if (error) { toast('Não consegui gerar o código 😕'); return; }

  const link = `https://t.me/${username}?start=${code}`;
  openModal(`
    <div class="modal-title">Conectar Telegram ✈️</div>
    <div style="padding:0 20px;font-size:14px;color:var(--t2);line-height:1.5;">
      Toca no botão, o Telegram vai abrir na conversa com <b>@${esc(username)}</b>. Lá, toca em <b>Começar</b> (ou <b>Start</b>) e pronto!<br><br>
      O código vale por 15 minutos.
    </div>
    <div class="modal-actions">
      <button class="modal-btn-cancel" onclick="_closeModal();paintAccount()">Fechar</button>
      <button class="modal-btn-save" onclick="window.open('${link}','_blank')">Abrir Telegram</button>
    </div>`);
}

/* ─────────────── Agenda ─────────────── */

const CAT = {
  'Vôlei':    { color: 'red',    tag: 'tag-v' },
  'Eleven':   { color: 'blue',   tag: 'tag-e' },
  'Conteúdo': { color: 'pink',   tag: 'tag-p' },
  'Saúde':    { color: 'green',  tag: 'tag-p' },
  'Pessoal':  { color: 'orange', tag: 'tag-p' },
};
const WD = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SAB'];
const WD_LONG = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

let weekOffset = 0;
let selDate = new Date();
let weekEvents = [];

function weekStart(offset) {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const dow = (d.getDay() + 6) % 7; // segunda = 0
  d.setDate(d.getDate() - dow + offset * 7);
  return d;
}

function weekOffsetFor(date) {
  const d = new Date(date); d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (d.getDay() + 6) % 7);
  return Math.round((d - weekStart(0)) / 604800000);
}

function goToDate(iso) {
  selDate = new Date(iso);
  weekOffset = weekOffsetFor(selDate);
  nav('agenda');
}

function buildWeekStrip() {
  const start = weekStart(weekOffset);
  const strip = document.getElementById('week-strip');
  let html = `<div class="week-day nav-arrow" onclick="cloudWeek(-1)"><div class="wd-name">&nbsp;</div><div class="wd-num" style="color:var(--t3)">‹</div></div>`;
  for (let i = 0; i < 7; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const today = sameDay(d, new Date());
    html += `<div class="week-day${sameDay(d, selDate) ? ' sel' : ''}" onclick="cloudSelDay('${ymd(d)}')">
      <div class="wd-name">${WD[d.getDay()]}</div>
      <div class="wd-num"${today && !sameDay(d, selDate) ? ' style="color:var(--pink)"' : ''}>${d.getDate()}</div></div>`;
  }
  html += `<div class="week-day nav-arrow" onclick="cloudWeek(1)"><div class="wd-name">&nbsp;</div><div class="wd-num" style="color:var(--t3)">›</div></div>`;
  strip.innerHTML = html;
}

function cloudWeek(delta) {
  weekOffset += delta;
  const s = weekStart(weekOffset);
  selDate = weekOffset === 0 ? new Date() : s;
  loadWeek();
}

function cloudSelDay(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  selDate = new Date(y, m - 1, d);
  buildWeekStrip();
  renderCloudDay();
}

async function loadWeek() {
  buildWeekStrip();
  const start = weekStart(weekOffset);
  const end = new Date(start); end.setDate(start.getDate() + 7);
  const { data, error } = await sb.from('claudinha_events').select('*')
    .gte('starts_at', start.toISOString()).lt('starts_at', end.toISOString()).order('starts_at');
  if (error) { toast('Não consegui carregar a agenda'); return; }
  weekEvents = data;
  renderCloudDay();
}

function durText(ev) {
  if (!ev.ends_at) return '';
  const min = Math.round((new Date(ev.ends_at) - new Date(ev.starts_at)) / 60000);
  if (min <= 0) return '';
  return min >= 60 ? `${Math.floor(min / 60)}h${min % 60 ? pad(min % 60) : ''}` : `${min}min`;
}

function renderCloudDay() {
  document.getElementById('agenda-day-label').textContent = WD_LONG[selDate.getDay()];
  document.getElementById('agenda-day-date').textContent = `· ${selDate.getDate()} ${MES[selDate.getMonth()]}`;
  const evs = weekEvents.filter(e => sameDay(new Date(e.starts_at), selDate));
  const tl = document.getElementById('agenda-timeline');
  if (!evs.length) {
    tl.innerHTML = `<div style="padding:18px 4px;color:var(--t3);font-size:14px;">Nada marcado. Dia livre 😌</div>`;
    return;
  }
  tl.innerHTML = evs.map(ev => {
    const c = CAT[ev.category] || CAT.Pessoal;
    const sub = [durText(ev), ev.notes, ev.source === 'telegram' ? '✈️ via Telegram' : ''].filter(Boolean).join(' · ');
    return `<div class="agenda-item" onclick="cloudEditEvent('${ev.id}')">
      <div class="agenda-time-col"><div class="agenda-time">${ev.all_day ? 'Dia' : hm(new Date(ev.starts_at))}</div></div>
      <div class="agenda-block ${c.color}">
        <div class="a-title">${esc(ev.title)}</div>
        ${sub ? `<div class="a-sub">${esc(sub)}</div>` : ''}
        <div class="a-tag ${c.tag}">${esc(ev.category)}</div>
      </div></div>`;
  }).join('');
}

function eventForm(ev, dateIso) {
  const start = ev ? new Date(ev.starts_at) : null;
  const time = ev && !ev.all_day ? hm(start) : '';
  const end = ev && ev.ends_at && !ev.all_day ? hm(new Date(ev.ends_at)) : '';
  const cats = Object.keys(CAT).map(k => `<option${(ev ? ev.category : 'Pessoal') === k ? ' selected' : ''}>${k}</option>`).join('');
  return `
    <div class="modal-field"><label class="modal-label">Título</label>
      <input class="modal-input" id="ev-title" value="${esc(ev ? ev.title : '')}" placeholder="Nome do evento"></div>
    <div class="modal-field" style="display:flex;gap:8px;">
      <div style="flex:1.4"><label class="modal-label">Data</label><input class="modal-input" id="ev-date" type="date" value="${ev ? ymd(start) : dateIso}"></div>
      <div style="flex:1"><label class="modal-label">Início</label><input class="modal-input" id="ev-time" type="time" value="${time}"></div>
      <div style="flex:1"><label class="modal-label">Fim</label><input class="modal-input" id="ev-end" type="time" value="${end}"></div>
    </div>
    <div class="modal-field"><label class="modal-label">Categoria</label><select class="modal-input" id="ev-cat">${cats}</select></div>
    <div class="modal-field"><label class="modal-label">Detalhe</label>
      <input class="modal-input" id="ev-notes" value="${esc(ev ? ev.notes : '')}" placeholder="Local, observação…"></div>
    <div style="padding:0 20px;font-size:12px;color:var(--t3);">Sem horário = dia inteiro.</div>`;
}

function readEventForm() {
  const title = document.getElementById('ev-title').value.trim();
  const date = document.getElementById('ev-date').value;
  const time = document.getElementById('ev-time').value;
  const endT = document.getElementById('ev-end').value;
  if (!title || !date) return null;
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = (time || '00:00').split(':').map(Number);
  const starts = new Date(y, m - 1, d, h, mi);
  let ends = null;
  if (time && endT) {
    const [eh, emi] = endT.split(':').map(Number);
    ends = new Date(y, m - 1, d, eh, emi);
    if (ends <= starts) ends = null;
  }
  return {
    title, starts_at: starts.toISOString(), ends_at: ends ? ends.toISOString() : null, all_day: !time,
    category: document.getElementById('ev-cat').value, notes: document.getElementById('ev-notes').value.trim(),
  };
}

function cloudEditEvent(id) {
  const ev = weekEvents.find(e => e.id === id);
  if (!ev) return;
  openModal(`<div class="modal-title">Editar evento</div>${eventForm(ev)}
    <div class="modal-actions">
      <button class="modal-btn-cancel" onclick="_closeModal()">Cancelar</button>
      <button class="modal-btn-save" onclick="cloudSaveEvent('${id}')">Salvar</button>
    </div>
    <button class="modal-btn-delete" onclick="cloudDeleteEvent('${id}')">Excluir evento</button>`);
}

async function cloudSaveEvent(id) {
  const row = readEventForm();
  if (!row) { toast('Coloca um título e a data 🙂'); return; }
  const q = id ? sb.from('claudinha_events').update(row).eq('id', id) : sb.from('claudinha_events').insert(row);
  const { error } = await q;
  if (error) { toast('Não consegui salvar 😕'); return; }
  _closeModal();
  selDate = new Date(row.starts_at);
  weekOffset = weekOffsetFor(selDate);
  await loadWeek();
  refreshHome();
}

async function cloudDeleteEvent(id) {
  if (!confirm('Excluir esse evento?')) return;
  const { error } = await sb.from('claudinha_events').delete().eq('id', id);
  if (error) { toast('Não consegui excluir 😕'); return; }
  _closeModal();
  await loadWeek();
  refreshHome();
}

/* ─────────────── Tarefas ─────────────── */

const GROUP_ORDER = { pessoal: ['Hoje', 'Esta semana', 'Geral'], eleven: ['Lançamento Eleven', 'Conteúdo Eleven', 'Geral'] };
let cloudTasks = [];

async function importLocalTasks() {
  const rows = [];
  [['pessoal', 'tasks-pessoal'], ['eleven', 'tasks-eleven']].forEach(([area, id]) => {
    document.querySelectorAll(`#${id} .task-section`).forEach(sec => {
      const group = sec.querySelector('.pref-title')?.textContent.trim() || 'Geral';
      sec.querySelectorAll('.task-item').forEach((it, i) => {
        const done = it.classList.contains('done');
        rows.push({
          area, group_name: group, position: i,
          title: it.querySelector('.task-name').textContent.trim(),
          emoji: it.querySelector('.task-pri')?.textContent.trim() || '📌',
          done, done_at: done ? new Date().toISOString() : null,
        });
      });
    });
  });
  if (rows.length) await sb.from('claudinha_tasks').insert(rows);
}

async function loadCloudTasks() {
  const since = new Date(Date.now() - 2 * 864e5).toISOString();
  const { data, error } = await sb.from('claudinha_tasks').select('*')
    .or(`done.eq.false,done_at.gte.${since}`).order('position').order('created_at');
  if (error) return;
  cloudTasks = data;
  renderCloudTasks();
}

function renderCloudTasks() {
  ['pessoal', 'eleven'].forEach(area => {
    const box = document.getElementById('tasks-' + area);
    const mine = cloudTasks.filter(t => t.area === area);
    const groups = [...new Set([...GROUP_ORDER[area].filter(g => g !== 'Geral' || mine.some(t => t.group_name === 'Geral')), ...mine.map(t => t.group_name)])];
    box.innerHTML = groups.map(g => {
      const items = mine.filter(t => t.group_name === g);
      return `<div class="task-section"><div class="pref-title">${esc(g)}</div>
        ${items.map(t => `<div class="task-item${t.done ? ' done' : ''}">
          <div class="task-check" onclick="cloudToggleTask('${t.id}')"></div>
          <span class="task-name" onclick="cloudEditTask('${t.id}')">${esc(t.title)}</span>
          <span class="task-pri">${esc(t.emoji)}</span>
          <div class="task-options-btn" onclick="cloudEditTask('${t.id}')">···</div></div>`).join('')}
        <div class="task-add" onclick="cloudAddTask('${area}','${esc(g)}')">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M7 1v12M1 7h12"/></svg>
          Adicionar tarefa</div></div>`;
    }).join('');
  });
}

async function cloudToggleTask(id) {
  const t = cloudTasks.find(x => x.id === id);
  if (!t) return;
  t.done = !t.done;
  t.done_at = t.done ? new Date().toISOString() : null;
  renderCloudTasks();
  const { error } = await sb.from('claudinha_tasks').update({ done: t.done, done_at: t.done_at }).eq('id', id);
  if (error) toast('Não consegui salvar 😕');
  refreshHome();
}

function cloudAddTask(area, group) {
  openModal(`<div class="modal-title">Nova tarefa</div>
    <div class="modal-field"><label class="modal-label">O que precisa fazer?</label>
      <input class="modal-input" id="task-title" placeholder="Ex.: Ligar para o clube"></div>
    <div class="modal-actions">
      <button class="modal-btn-cancel" onclick="_closeModal()">Cancelar</button>
      <button class="modal-btn-save" onclick="cloudSaveNewTask('${area}','${group}')">Adicionar</button>
    </div>`);
  setTimeout(() => document.getElementById('task-title')?.focus(), 300);
}

async function cloudSaveNewTask(area, group) {
  const title = document.getElementById('task-title').value.trim();
  if (!title) return;
  const { error } = await sb.from('claudinha_tasks').insert({ title, area, group_name: group, position: 1000 });
  if (error) { toast('Não consegui salvar 😕'); return; }
  _closeModal();
  await loadCloudTasks();
  refreshHome();
}

function cloudEditTask(id) {
  const t = cloudTasks.find(x => x.id === id);
  if (!t) return;
  openModal(`<div class="modal-title">Editar tarefa</div>
    <div class="modal-field" style="display:flex;gap:8px;">
      <div style="width:64px"><label class="modal-label">Ícone</label><input class="modal-input" id="task-emoji" value="${esc(t.emoji)}" style="text-align:center"></div>
      <div style="flex:1"><label class="modal-label">Nome</label><input class="modal-input" id="task-title" value="${esc(t.title)}"></div>
    </div>
    <div class="modal-actions">
      <button class="modal-btn-cancel" onclick="_closeModal()">Cancelar</button>
      <button class="modal-btn-save" onclick="cloudSaveTask('${id}')">Salvar</button>
    </div>
    <button class="modal-btn-delete" onclick="cloudDeleteTask('${id}')">Excluir tarefa</button>`);
}

async function cloudSaveTask(id) {
  const title = document.getElementById('task-title').value.trim();
  const emoji = document.getElementById('task-emoji').value.trim() || '📌';
  if (!title) return;
  await sb.from('claudinha_tasks').update({ title, emoji }).eq('id', id);
  _closeModal();
  loadCloudTasks();
}

async function cloudDeleteTask(id) {
  await sb.from('claudinha_tasks').delete().eq('id', id);
  _closeModal();
  await loadCloudTasks();
  refreshHome();
}

/* ─────────────── Mercado ─────────────── */

let shopping = [];

async function loadShopping() {
  if (!cloudUser) {
    document.getElementById('shop-list').innerHTML =
      `<div style="padding:18px 4px;color:var(--t3);font-size:14px;line-height:1.5;">Entra na sua conta (Perfil → Conta) pra usar a lista de mercado e adicionar itens pelo Telegram 🛒</div>`;
    return;
  }
  const { data } = await sb.from('claudinha_shopping').select('*').order('done').order('created_at');
  shopping = data || [];
  renderShopping();
}

function renderShopping() {
  const pend = shopping.filter(s => !s.done).length;
  document.getElementById('shop-count').textContent = pend ? `${pend} ${pend === 1 ? 'item' : 'itens'}` : 'tudo comprado ✨';
  document.getElementById('shop-list').innerHTML = shopping.map(s => `
    <div class="wish-item${s.done ? ' bought' : ''}">
      <div class="wish-ico">🛒</div>
      <div class="wish-body" onclick="toggleShop('${s.id}')"><div class="wish-name">${esc(s.item)}</div></div>
      <div class="wish-check" onclick="toggleShop('${s.id}')"></div>
    </div>`).join('') || `<div style="padding:18px 4px;color:var(--t3);font-size:14px;">Lista vazia. Adiciona aqui ou manda no Telegram: "coloca leite no mercado" 🥛</div>`;
  document.getElementById('shop-clear').hidden = !shopping.some(s => s.done);
}

async function addShop() {
  const inp = document.getElementById('shop-input');
  const items = inp.value.split(/,|\n/).map(s => s.trim()).filter(Boolean);
  if (!items.length || !cloudUser) return;
  inp.value = '';
  const { error } = await sb.from('claudinha_shopping').insert(items.map(item => ({ item })));
  if (error) { toast('Não consegui salvar 😕'); return; }
  loadShopping();
}

async function toggleShop(id) {
  const s = shopping.find(x => x.id === id);
  if (!s) return;
  s.done = !s.done;
  renderShopping();
  await sb.from('claudinha_shopping').update({ done: s.done }).eq('id', id);
}

async function clearShop() {
  await sb.from('claudinha_shopping').delete().eq('done', true);
  loadShopping();
}

/* ─────────────── Home ─────────────── */

async function refreshHome() {
  if (!cloudUser) return;
  const now = new Date();
  const { count } = await sb.from('claudinha_tasks').select('id', { count: 'exact', head: true }).eq('done', false).eq('area', 'pessoal');
  const stats = document.querySelectorAll('#scr-home .stat-v');
  if (stats[0] && count != null) stats[0].textContent = count;

  const startToday = new Date(now); startToday.setHours(0, 0, 0, 0);
  const { data: next } = await sb.from('claudinha_events').select('*')
    .gte('starts_at', startToday.toISOString()).order('starts_at').limit(12);
  const upcoming = (next || []).filter(e => e.all_day ? new Date(e.starts_at) >= startToday : new Date(e.starts_at) >= now);
  if (stats[2]) {
    const n = upcoming.find(e => !e.all_day);
    stats[2].textContent = n ? (sameDay(new Date(n.starts_at), now) ? hm(new Date(n.starts_at)) : WD[new Date(n.starts_at).getDay()].toLowerCase()) : '—';
  }
  const strip = document.querySelector('#scr-home .ev-strip');
  if (strip) {
    strip.innerHTML = upcoming.slice(0, 6).map(e => {
      const d = new Date(e.starts_at);
      const when = (sameDay(d, now) ? 'Hoje' : WD[d.getDay()].charAt(0) + WD[d.getDay()].slice(1).toLowerCase()) + (e.all_day ? '' : ' · ' + hm(d));
      const cls = { red: 'r', blue: 'b', orange: 'o', green: 'g', pink: 'r' }[(CAT[e.category] || CAT.Pessoal).color];
      return `<div class="ev-chip ${cls}" onclick="goToDate('${e.starts_at}')"><div class="ev-time">${when}</div><div class="ev-name">${esc(e.title)}</div><div class="ev-sub">${esc(e.category)}</div></div>`;
    }).join('') || `<div class="ev-chip g"><div class="ev-time">Agenda</div><div class="ev-name">Nada marcado</div><div class="ev-sub">Manda no Telegram 😉</div></div>`;
  }
}

/* ─────────────── Liga tudo ─────────────── */

const _nav = nav;
nav = function (id) {
  _nav(id);
  if (id === 'mercado') loadShopping();
  if (!cloudUser) return;
  if (id === 'agenda') loadWeek();
  if (id === 'tarefas') loadCloudTasks();
  if (id === 'perfil') paintAccount();
  if (id === 'home') refreshHome();
};

const _addEvent = addEvent;
addEvent = function () {
  if (!cloudUser) return _addEvent();
  openModal(`<div class="modal-title">Novo evento</div>${eventForm(null, ymd(selDate))}
    <div class="modal-actions">
      <button class="modal-btn-cancel" onclick="_closeModal()">Cancelar</button>
      <button class="modal-btn-save" onclick="cloudSaveEvent(null)">Adicionar</button>
    </div>`);
};

async function onLogin(user) {
  cloudUser = user;
  await sb.from('claudinha_profile').upsert({ user_id: user.id }, { onConflict: 'user_id', ignoreDuplicates: true });
  const { count } = await sb.from('claudinha_tasks').select('id', { count: 'exact', head: true });
  if (count === 0) await importLocalTasks();
  paintAccount();
  refreshHome();
  const active = document.querySelector('.screen.active')?.id;
  if (active === 'scr-agenda') loadWeek();
  if (active === 'scr-tarefas') loadCloudTasks();
}

if (sb) {
  sb.auth.getSession().then(({ data }) => { if (data.session) onLogin(data.session.user); else paintAccount(); });
  sb.auth.onAuthStateChange((ev, session) => {
    if (ev === 'SIGNED_IN' && session && !cloudUser) onLogin(session.user);
  });
  // Voltou pro app (ex.: depois de mandar áudio no Telegram)? Atualiza.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !cloudUser) return;
    const active = document.querySelector('.screen.active')?.id;
    if (active === 'scr-agenda') loadWeek();
    if (active === 'scr-tarefas') loadCloudTasks();
    if (active === 'scr-mercado') loadShopping();
    if (active === 'scr-perfil') paintAccount();
    refreshHome();
  });
}
