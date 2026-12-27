/* Mi reproductor: Mi nube (Google Drive). © Claudia Isabel Figueroa. Todos los derechos reservados. */
{
'use strict';
// ID de cliente de Google (no es secreto). Va aquí cuando el proyecto de Google Cloud esté listo.
const CLIENT_ID = '';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3/';
const UP = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'Mi reproductor';
const MR = window.MR;
const $ = id => document.getElementById(id);
const store = MR.store, esc = MR.esc, fmt = MR.fmt;

let token = null, tokenExp = 0, tokenClient = null, folderId = store.get('gfolder', ''), files = [], busyJob = null;

/* ---------- Mensajes ---------- */
function say(t) { $('nTxt').textContent = t; }
function progress(show, pct, text) {
  $('nProg').hidden = !show;
  if (!show) return;
  $('nBar').style.width = Math.max(0, Math.min(100, pct || 0)) + '%';
  $('nPT').textContent = text || '';
}
const size = b => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(b / 1e6)) + ' MB';

/* ---------- Inicio de sesión con Google ---------- */
function loadGis() {
  if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true; s.onload = res; s.onerror = () => rej(new Error('gis'));
    document.head.append(s);
  });
}
function savedToken() {
  try {
    const t = JSON.parse(sessionStorage.getItem('mirepro:gtok') || 'null');
    if (t && t.exp > Date.now() + 60000) { token = t.v; tokenExp = t.exp; return true; }
  } catch (e) {}
  return false;
}
function signIn(quiet) {
  return new Promise(async (res, rej) => {
    try { await loadGis(); } catch (e) { rej(e); return; }
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPE,
      callback: r => {
        if (!r || r.error || !r.access_token) { rej(new Error(r && r.error || 'auth')); return; }
        token = r.access_token;
        tokenExp = Date.now() + (Number(r.expires_in) || 3600) * 1000;
        try { sessionStorage.setItem('mirepro:gtok', JSON.stringify({ v: token, exp: tokenExp })); } catch (e) {}
        store.set('gon', 1);
        res();
      },
      error_callback: e => rej(new Error(e && e.type || 'popup'))
    });
    tokenClient.requestAccessToken({ prompt: quiet ? '' : (store.get('gon', 0) ? '' : 'consent') });
  });
}
async function ensureToken() {
  if (token && tokenExp > Date.now() + 60000) return;
  if (savedToken()) return;
  await signIn(true);
}
function signedOut(note) {
  token = null; tokenExp = 0;
  try { sessionStorage.removeItem('mirepro:gtok'); } catch (e) {}
  $('gIn').hidden = false; $('gOut').hidden = true; $('nUpL').hidden = true; $('nRef').hidden = true;
  $('nList').innerHTML = '';
  if (note) say(note);
}

/* ---------- Drive ---------- */
async function api(path, opts) {
  opts = opts || {};
  await ensureToken();
  const r = await fetch(API + path, Object.assign({}, opts, { headers: Object.assign({ Authorization: 'Bearer ' + token }, opts.headers || {}) }));
  if (r.status === 401) { token = null; throw new Error('auth'); }
  if (!r.ok) throw new Error('http ' + r.status);
  return opts.raw ? r : (r.status === 204 ? null : r.json());
}
async function folder() {
  if (folderId) {
    try { const f = await api('files/' + folderId + '?fields=id,trashed'); if (f && !f.trashed) return folderId; } catch (e) { if (e.message === 'auth') throw e; }
  }
  const q = encodeURIComponent("name='" + FOLDER + "' and mimeType='application/vnd.google-apps.folder' and trashed=false");
  const found = await api('files?q=' + q + '&fields=files(id)&pageSize=1');
  if (found.files && found.files[0]) folderId = found.files[0].id;
  else {
    const made = await api('files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder' }) });
    folderId = made.id;
  }
  store.set('gfolder', folderId);
  return folderId;
}
async function list() {
  const fid = await folder();
  const q = encodeURIComponent("'" + fid + "' in parents and trashed=false");
  const r = await api('files?q=' + q + '&orderBy=createdTime desc&pageSize=200&fields=files(id,name,size,mimeType,createdTime,appProperties,videoMediaMetadata(durationMillis))');
  files = r.files || [];
  render();
}
function render() {
  const pos = store.get('pos', {});
  if (!files.length) { $('nList').innerHTML = ''; say('Todavía no tienes videos en tu nube. Toca "Subir videos" para guardar los del teléfono.'); return; }
  say(files.length === 1 ? 'Tienes 1 video en tu nube.' : 'Tienes ' + files.length + ' videos en tu nube.');
  $('nList').innerHTML = files.map((f, i) => {
    const d = f.videoMediaMetadata && f.videoMediaMetadata.durationMillis ? f.videoMediaMetadata.durationMillis / 1000 : 0;
    const local = pos['drive:' + f.id];
    const cloudT = f.appProperties && +f.appProperties.pos || 0;
    const t = Math.max(local ? local.t : 0, cloudT);
    const dd = d || (local && local.d) || +(f.appProperties && f.appProperties.dur) || 0;
    const pct = t && dd ? Math.min(100, Math.round(t / dd * 100)) : 0;
    const meta = [f.size ? size(+f.size) : '', dd ? fmt(dd) : '', t > 5 ? 'vas en ' + fmt(t) : ''].filter(Boolean).join(' · ');
    return `<li><button class="open" type="button" data-i="${i}"><span class="t">${esc(f.name)}</span><span class="m">${esc(meta)}</span>${pct ? `<span class="pr"><i style="width:${pct}%"></i></span>` : ''}</button><button class="x" type="button" data-del="${i}" aria-label="Quitar de la nube">×</button></li>`;
  }).join('');
}

/* ---------- Subir ---------- */
function putFile(url, file, onp, job) {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    job.xhr = x;
    x.open('PUT', url);
    x.setRequestHeader('Content-Type', file.type || 'video/mp4');
    x.upload.onprogress = e => { if (e.lengthComputable) onp(e.loaded / e.total); };
    x.onload = () => (x.status >= 200 && x.status < 300) ? res(JSON.parse(x.responseText || '{}')) : rej(new Error('http ' + x.status));
    x.onerror = () => rej(new Error('red'));
    x.onabort = () => rej(new Error('cancel'));
    x.send(file);
  });
}
async function upload(picked) {
  const job = busyJob = { cancel: false, xhr: null };
  let done = 0;
  try {
    const fid = await folder();
    for (const f of picked) {
      if (job.cancel) break;
      const label = (picked.length > 1 ? (done + 1) + ' de ' + picked.length + ': ' : '') + f.name;
      progress(true, 0, 'Subiendo ' + label);
      await ensureToken();
      const init = await fetch(UP + '?uploadType=resumable&fields=id,name,size', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': f.type || 'video/mp4', 'X-Upload-Content-Length': String(f.size) },
        body: JSON.stringify({ name: f.name, parents: [fid], mimeType: f.type || 'video/mp4' })
      });
      if (init.status === 401) throw new Error('auth');
      const loc = init.ok && init.headers.get('Location');
      if (!loc) throw new Error('http ' + init.status);
      await putFile(loc, f, p => progress(true, p * 100, 'Subiendo ' + label + ' · ' + Math.round(p * 100) + ' %'), job);
      done++;
    }
    progress(false);
    if (done) say(done === 1 ? 'Listo, subí el video. Ya lo puedes ver desde la compu.' : 'Listo, subí ' + done + ' videos.');
  } catch (e) {
    progress(false);
    if (e.message === 'cancel' || job.cancel) say(done ? 'Paré la subida. Se guardaron ' + done + ' videos.' : 'Paré la subida.');
    else if (/quota|403/.test(e.message)) say('Google no dejó subir el video. Puede que tu espacio de Drive esté lleno.');
    else problem(e, 'No se pudo subir el video. Revisa tu conexión y prueba otra vez.');
  }
  busyJob = null;
  try { await list(); } catch (e) {}
}

/* ---------- Ver ---------- */
const cache = new Map(); // id -> url de este rato
async function download(f, job) {
  await ensureToken();
  const r = await fetch(API + 'files/' + f.id + '?alt=media', { headers: { Authorization: 'Bearer ' + token } });
  if (r.status === 401) throw new Error('auth');
  if (!r.ok) throw new Error('http ' + r.status);
  const total = +(r.headers.get('Content-Length') || f.size || 0);
  if (!r.body || !r.body.getReader) return r.blob();
  const reader = r.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    if (job.cancel) { try { reader.cancel(); } catch (e) {} throw new Error('cancel'); }
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    progress(true, total ? got / total * 100 : 0, 'Abriendo ' + f.name + (total ? ' · ' + Math.round(got / total * 100) + ' %' : ' · ' + size(got)));
  }
  return new Blob(parts, { type: f.mimeType || 'video/mp4' });
}
async function play(f) {
  if (busyJob) { say('Espera a que termine lo que está cargando, o toca Cancelar.'); return; }
  const job = busyJob = { cancel: false };
  try {
    let url = cache.get(f.id);
    if (!url) {
      progress(true, 0, 'Abriendo ' + f.name);
      const blob = await download(f, job);
      url = URL.createObjectURL(blob);
      // Solo se guarda el último para no llenar la memoria del teléfono.
      for (const [k, u] of cache) { URL.revokeObjectURL(u); cache.delete(k); }
      cache.set(f.id, url);
      MR.lastFile = new File([blob], f.name, { type: blob.type });
    }
    progress(false);
    const pos = store.get('pos', {});
    const local = pos['drive:' + f.id];
    const cloudT = f.appProperties && +f.appProperties.pos || 0;
    const at = cloudT > 5 && (!local || cloudT > local.t + 5) ? cloudT : 0;
    $('player').scrollIntoView({ behavior: 'smooth', block: 'start' });
    await MR.start({ kind: 'file', src: url, url: 'drive:' + f.id, drive: f.id, local: true, title: f.name, key: 'drive:' + f.id, site: 'Mi nube' }, at ? { at } : {});
    lastSent = { id: f.id, t: at || (local ? local.t : 0) };
  } catch (e) {
    progress(false);
    if (e.message !== 'cancel') problem(e, 'No pude abrir ese video. Revisa tu conexión y prueba otra vez.');
  }
  busyJob = null;
}

/* ---------- Seguir donde te quedaste, en cualquier aparato ---------- */
let lastSent = { id: '', t: 0 }, sending = false;
async function sendPos(force) {
  const cur = MR.cur, P = MR.P;
  if (!cur || !cur.drive || !P || !token || sending) return;
  const t = Math.floor(P.st.t || 0), d = Math.floor(P.st.d || 0);
  if (!d || t < 3) return;
  if (!force && lastSent.id === cur.drive && Math.abs(t - lastSent.t) < 15) return;
  sending = true;
  try {
    const near = t > d - 15;
    await api('files/' + cur.drive + '?fields=id', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appProperties: { pos: near ? '0' : String(t), dur: String(d) } }) });
    lastSent = { id: cur.drive, t };
    const f = files.find(x => x.id === cur.drive);
    if (f) f.appProperties = { pos: near ? '0' : String(t), dur: String(d) };
  } catch (e) {}
  sending = false;
}
setInterval(() => { const P = MR.P; if (P && !P.st.paused) sendPos(false); }, 10000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sendPos(true); });
document.addEventListener('pause', () => sendPos(true), true);

/* ---------- Problemas ---------- */
function problem(e, fallback) {
  if (e.message === 'auth' || /popup|access_denied|gis/.test(e.message)) {
    signedOut(/gis/.test(e.message) ? 'No pude cargar el inicio de sesión de Google. Revisa tu conexión.' : 'Necesito que entres otra vez con Google.');
  } else say(fallback);
}

/* ---------- Botones ---------- */
async function connect(quiet) {
  say('Conectando con tu Google Drive…');
  try {
    if (!savedToken()) await signIn(quiet);
    $('gIn').hidden = true; $('gOut').hidden = false; $('nUpL').hidden = false; $('nRef').hidden = false;
    await list();
  } catch (e) {
    if (/access_denied|popup_closed/.test(e.message)) signedOut('No se conectó. Toca "Entrar con Google" cuando quieras.');
    else if (/popup_failed/.test(e.message)) signedOut('El navegador bloqueó la ventana de Google. Permite ventanas emergentes para esta página y prueba otra vez.');
    else problem(e, 'No pude leer tu Drive. Prueba otra vez en un momento.');
  }
}
$('gIn').addEventListener('click', () => {
  if (!CLIENT_ID) { say('Mi nube todavía no está conectada a tu cuenta de Google. Falta el ID del proyecto de Google Cloud.'); return; }
  connect(false);
});
$('gOut').addEventListener('click', () => {
  if (token && window.google && google.accounts && google.accounts.oauth2) { try { google.accounts.oauth2.revoke(token, () => {}); } catch (e) {} }
  store.set('gon', 0);
  signedOut('Saliste de tu Google Drive en este aparato. Tus videos siguen guardados en tu nube.');
});
$('nRef').addEventListener('click', () => list().catch(e => problem(e, 'No pude leer tu Drive. Prueba otra vez.')));
$('nUp').addEventListener('change', e => {
  const l = [...(e.target.files || [])];
  e.target.value = '';
  if (!l.length) return;
  if (busyJob) { say('Espera a que termine lo que está cargando.'); return; }
  upload(l);
});
$('nCancel').addEventListener('click', () => { if (busyJob) { busyJob.cancel = true; if (busyJob.xhr) busyJob.xhr.abort(); } });
let armed = -1, armTimer = 0;
$('nList').addEventListener('click', async e => {
  const del = e.target.closest('[data-del]');
  if (del) {
    const i = +del.dataset.del, f = files[i];
    if (!f) return;
    if (armed !== i) {
      render(); armed = i;
      const b = $('nList').querySelector(`[data-del="${i}"]`);
      if (b) { b.textContent = 'Quitar'; b.classList.add('arm'); b.setAttribute('aria-label', 'Toca otra vez para quitar ' + f.name); }
      clearTimeout(armTimer); armTimer = setTimeout(() => { armed = -1; render(); }, 4000);
      return;
    }
    armed = -1; clearTimeout(armTimer);
    try {
      await api('files/' + f.id + '?fields=id', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });
      files.splice(i, 1); render();
      say('Mandé "' + f.name + '" a la papelera de tu Drive. Ahí lo puedes recuperar durante 30 días.');
    } catch (er) { problem(er, 'No pude quitar ese video. Prueba otra vez.'); }
    return;
  }
  const op = e.target.closest('[data-i]');
  if (op && files[+op.dataset.i]) play(files[+op.dataset.i]);
});
MR.hooks.openDrive = async (id, title) => {
  if (!CLIENT_ID) return;
  try {
    if (!token && !savedToken()) await connect(true);
    let f = files.find(x => x.id === id);
    if (!f) f = await api('files/' + id + '?fields=id,name,size,mimeType,trashed,appProperties');
    if (!f || f.trashed) { say('Ese video ya no está en tu nube.'); return; }
    play(f);
  } catch (e) { problem(e, 'No pude abrir ese video de tu nube.'); }
};

/* ---------- Al abrir la página ---------- */
if (!CLIENT_ID) say('Sube videos del teléfono a tu Google Drive y míralos en la compu o en cualquier aparato. Esta parte se activa cuando conectes tu cuenta de Google.');
else if (savedToken()) connect(true);
else if (store.get('gon', 0)) say('Toca "Entrar con Google" para ver tus videos guardados.');
}
