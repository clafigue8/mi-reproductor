/* Mi reproductor: editor de efectos.
   © Claudia Isabel Figueroa. Todos los derechos reservados. */
{
const MR = window.MR;
const $ = id => document.getElementById(id);
const esc = MR.esc, fmt = MR.fmt;
const layersEl = $('layers');
const screen = MR.screen;
const uid = () => Math.random().toString(36).slice(2, 10);
const fmtT = t => fmt(t) + ((t % 1) >= 0.05 ? '.' + Math.floor((t * 10) % 10) : '');
function parseT(s) {
  s = String(s || '').trim().replace(',', '.');
  if (!s) return 0;
  const parts = s.split(':').map(Number);
  if (parts.some(n => !isFinite(n) || n < 0)) return null;
  return Math.round(parts.reduce((a, b) => a * 60 + b, 0) * 10) / 10;
}

/* ---------- Guardado en el teléfono (IndexedDB) ---------- */
const mem = { projects: new Map(), files: new Map() };
let dbp = null, dbBroken = false;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    let r;
    try { r = indexedDB.open('mi-reproductor', 1); } catch (e) { return rej(e); }
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('files')) d.createObjectStore('files');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const txP = (d, store, fn) => new Promise((res, rej) => {
  const tx = d.transaction(store, 'readwrite');
  fn(tx.objectStore(store));
  tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
});
function broken() {
  if (!dbBroken) { dbBroken = true; note('Este navegador no deja guardar aquí, así que tus proyectos se perderán al cerrar la página.'); }
}
const DB = {
  async all() {
    try { const d = await db(); const a = await reqP(d.transaction('projects').objectStore('projects').getAll()); a.forEach(p => mem.projects.set(p.id, p)); return a; }
    catch (e) { broken(); return [...mem.projects.values()]; }
  },
  async put(p) { mem.projects.set(p.id, p); try { const d = await db(); await txP(d, 'projects', s => s.put(JSON.parse(JSON.stringify(p)))); } catch (e) { broken(); } },
  async del(id) { mem.projects.delete(id); try { const d = await db(); await txP(d, 'projects', s => s.delete(id)); } catch (e) {} },
  async putFile(id, blob) { mem.files.set(id, blob); try { const d = await db(); await txP(d, 'files', s => s.put(blob, id)); } catch (e) { broken(); } },
  async getFile(id) {
    if (mem.files.has(id)) return mem.files.get(id);
    try { const d = await db(); const b = await reqP(d.transaction('files').objectStore('files').get(id)); if (b) mem.files.set(id, b); return b || null; }
    catch (e) { return null; }
  },
  async delFile(id) { mem.files.delete(id); try { const d = await db(); await txP(d, 'files', s => s.delete(id)); } catch (e) {} }
};

/* ---------- Estado ---------- */
let projects = [], proj = null, ready = null;
let editing = false, playing = false, projLoaded = false, switching = false;
let curIdx = -1, selClip = null, selLy = null, lastT = 0;
const urlCache = new Map(), imgCache = new Map();
let saveT = 0;
function save() { clearTimeout(saveT); proj.at = Date.now(); saveT = setTimeout(() => DB.put(proj), 350); }
function note(t) { $('edNote').textContent = t || ''; }
const clipIndex = id => proj.clips.findIndex(c => c.id === id);
const layersOf = c => c ? proj.layers.filter(l => l.clip === c.id) : [];
const PRESETS = MR.PRESETS;

function newProject() {
  const n = projects.length + 1;
  return { id: uid(), name: 'Mi video ' + n, clips: [], layers: [], at: Date.now() };
}
async function init() {
  projects = (await DB.all()).sort((a, b) => b.at - a.at);
  const last = MR.store.get('proj', '');
  proj = projects.find(p => p.id === last) || projects[0];
  if (!proj) { proj = newProject(); projects.push(proj); await DB.put(proj); }
  MR.store.set('proj', proj.id);
  renderAll();
}

/* ---------- Abrir un clip en el reproductor ---------- */
async function clipInfo(c) {
  if (c.src.kind === 'local') {
    let url = urlCache.get(c.src.fileId);
    if (!url) {
      const blob = await DB.getFile(c.src.fileId);
      if (!blob) return null;
      url = URL.createObjectURL(blob);
      urlCache.set(c.src.fileId, url);
    }
    return { kind: /\.m3u8$/i.test(c.src.name || '') ? 'hls' : 'file', src: url, url: '', local: true, title: c.title, key: 'clip:' + c.id, noSave: true, site: 'Video del teléfono' };
  }
  const info = MR.parse(c.src.url);
  if (!info || info.kind === 'bad') return null;
  return Object.assign(info, { title: c.title, key: 'clip:' + c.id, noSave: true });
}
const isNativeKind = k => k === 'file' || k === 'hls' || k === 'guess';
async function loadClip(i, autoplay) {
  const c = proj.clips[i];
  if (!c) return;
  switching = true;
  const info = await clipInfo(c);
  if (!info) { switching = false; note('No encontré el video del clip ' + (i + 1) + '. Si era del teléfono, quítalo y agrégalo otra vez.'); playing = false; return; }
  curIdx = i; lastT = -1;
  const keep = !!(MR.P && MR.P.native && isNativeKind(info.kind));
  try { await MR.start(info, { project: true, at: c.in || 0, noResume: true, noHist: true, autoplay: !!autoplay, keep }); }
  finally { switching = false; }
  MR.setFxOverride(c.fx >= 0 && PRESETS[c.fx] ? PRESETS[c.fx][1] : null);
}

/* ---------- Ver el proyecto completo ---------- */
const endEl = document.createElement('div');
endEl.className = 'endcard'; endEl.hidden = true;
endEl.innerHTML = '<button type="button">Ver otra vez</button>';
$('stage').append(endEl);
endEl.addEventListener('click', () => { endEl.hidden = true; playProject(0); });

async function playProject(from) {
  if (!proj || !proj.clips.length) { note('Agrega al menos un clip para ver tu video.'); return; }
  endEl.hidden = true;
  playing = true; selLy = null;
  $('player').scrollIntoView({ behavior: 'smooth', block: 'start' });
  await playClip(from || 0);
  renderLys();
}
async function playClip(i) {
  if (i >= proj.clips.length) { endProject(); return; }
  await loadClip(i, true);
}
function nextClip() { if (!switching) playClip(curIdx + 1); }
function endProject() {
  playing = false;
  if (MR.P) MR.P.pause();
  endEl.hidden = false;
  renderLayers();
}

MR.hooks.leave = () => {
  playing = false; projLoaded = false; curIdx = -1;
  endEl.hidden = true;
  MR.setFxOverride(null);
  renderLayers();
  if (editing) renderClips();
};
MR.hooks.started = (info, opts) => {
  projLoaded = !!opts.project;
  lastT = (opts.at || 0) - 0.01;
  endEl.hidden = true;
  const c = proj && proj.clips[curIdx];
  if (projLoaded && playing && c && c.fade) {
    screen.style.transition = 'none';
    screen.style.opacity = '0';
    requestAnimationFrame(() => requestAnimationFrame(() => { screen.style.transition = 'opacity .7s'; screen.style.opacity = '1'; }));
  }
  renderLayers();
};
MR.hooks.ended = () => {
  if (!projLoaded) return false;
  if (playing) nextClip();
  return true;
};
MR.hooks.failed = () => {
  if (projLoaded || playing) { playing = false; note('El clip ' + (curIdx + 1) + ' no se pudo abrir.'); }
};
MR.hooks.tick = () => {
  if (!projLoaded || !MR.P || switching) return;
  const c = proj.clips[curIdx];
  const t = MR.P.st.t;
  if (playing && c && !MR.P.st.paused) {
    if (c.out && t >= c.out - 0.05) { lastT = t; nextClip(); return; }
    for (const l of layersOf(c)) {
      if (l.stop && lastT < l.t0 && t >= l.t0 && t < l.t0 + 1.5) { MR.P.pause(); break; }
    }
  }
  if (!(MR.P.st.paused && lastT < t0start())) lastT = t;
  renderLayers();
};
function t0start() { const c = proj.clips[curIdx]; return c ? (c.in || 0) : 0; }

/* ---------- Capas sobre el video ---------- */
function layerStyle(el, l) {
  el.style.left = l.x + '%';
  el.style.top = l.y + '%';
  el.style.opacity = l.op / 100;
  if (l.type === 'img') { el.style.width = l.w + '%'; el.style.fontSize = ''; }
  else { el.style.fontSize = l.w + 'cqw'; el.style.color = l.color; el.className = 'ly tx bg-' + l.bg; }
  el.classList.toggle('act', l.act.type !== 'none' || l.stop);
}
function syncLayerEls() {
  layersEl.textContent = '';
  if (!proj) return;
  for (const l of proj.layers) {
    const isLink = l.act.type === 'link' && /^https?:\/\//i.test(l.act.url || '');
    const el = document.createElement(isLink ? 'a' : 'div');
    if (isLink) { el.href = l.act.url; el.target = '_blank'; el.rel = 'noopener noreferrer'; }
    el.className = 'ly';
    el.dataset.id = l.id;
    if (l.type === 'img') {
      const im = document.createElement('img');
      im.src = l.img; im.alt = '';
      el.append(im);
    } else el.textContent = l.text;
    if (l.act.type !== 'none' && !isLink) { el.setAttribute('role', 'button'); el.tabIndex = 0; }
    el.hidden = true;
    layerStyle(el, l);
    layersEl.append(el);
  }
  renderLayers();
}
function renderLayers() {
  const show = !!proj && projLoaded && (editing || playing);
  layersEl.hidden = !show;
  if (!show) return;
  const c = proj.clips[curIdx];
  const t = MR.P ? MR.P.st.t : 0;
  const editView = editing && !playing;
  for (const el of layersEl.children) {
    const l = proj.layers.find(x => x.id === el.dataset.id);
    const on = !!l && !!c && l.clip === c.id && ((t >= l.t0 && (!l.t1 || t < l.t1)) || (editView && l.id === selLy));
    if (el.hidden === on) el.hidden = !on;
    el.classList.toggle('sel', editView && !!l && l.id === selLy);
  }
}
function doAction(l) {
  const P = MR.P;
  if (!P) return;
  const a = l.act;
  if (a.type === 'seek') { P.seek(a.t); P.st.t = a.t; lastT = a.t; if (P.st.paused) P.play(); }
  else if (a.type === 'clip') { const i = clipIndex(a.clip); if (i >= 0) { playing = true; playClip(i); } }
  else if (a.type === 'next') { playing = true; nextClip(); }
  else if (a.type === 'toggle') MR.toggle();
  else if (a.type === 'none' && l.stop && P.st.paused) P.play();
  else if (a.type === 'link' && l.stop && P.st.paused) P.play();
}
let drag = null;
layersEl.addEventListener('pointerdown', e => {
  const el = e.target.closest('.ly');
  if (!el || !editing || playing) return;
  e.preventDefault();
  if (selLy !== el.dataset.id) { selLy = el.dataset.id; renderLys(); renderLayers(); }
  const r = layersEl.getBoundingClientRect();
  drag = { id: el.dataset.id, el, r };
  try { el.setPointerCapture(e.pointerId); } catch (er) {}
});
layersEl.addEventListener('pointermove', e => {
  if (!drag) return;
  const l = proj.layers.find(x => x.id === drag.id);
  if (!l) return;
  l.x = Math.round(Math.max(0, Math.min(100, (e.clientX - drag.r.left) / drag.r.width * 100)) * 10) / 10;
  l.y = Math.round(Math.max(0, Math.min(100, (e.clientY - drag.r.top) / drag.r.height * 100)) * 10) / 10;
  drag.el.style.left = l.x + '%'; drag.el.style.top = l.y + '%';
});
const endDrag = () => { if (drag) { drag = null; save(); } };
layersEl.addEventListener('pointerup', endDrag);
layersEl.addEventListener('pointercancel', endDrag);
layersEl.addEventListener('click', e => {
  const el = e.target.closest('.ly');
  if (!el) return;
  if (editing && !playing) { e.preventDefault(); return; }
  const l = proj.layers.find(x => x.id === el.dataset.id);
  if (l) doAction(l);
});
layersEl.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target.closest('.ly');
  if (!el || (editing && !playing)) return;
  e.preventDefault(); e.stopPropagation();
  const l = proj.layers.find(x => x.id === el.dataset.id);
  if (l) doAction(l);
});

/* ---------- Pintar el editor ---------- */
function renderAll() { renderProjects(); renderClips(); renderLys(); syncLayerEls(); }
function renderProjects() {
  $('plist').innerHTML = projects.map(p => `<option value="${esc(p.id)}"${p.id === proj.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  $('pname').value = proj.name;
}
const presetOpts = sel => `<option value="-1"${sel < 0 ? ' selected' : ''}>El que tengas puesto</option>` + PRESETS.map((p, i) => `<option value="${i}"${sel === i ? ' selected' : ''}>${esc(p[0])}</option>`).join('');
function srcLabel(c) {
  if (c.src.kind === 'local') return 'del teléfono';
  try { return new URL(c.src.url).hostname.replace(/^(www|m)\./, ''); } catch (e) { return 'link'; }
}
function renderClips() {
  if (!proj) return;
  $('clips').innerHTML = proj.clips.length ? proj.clips.map((c, i) => {
    const on = c.id === selClip;
    const form = on ? `<div class="cf">
      <div class="fr"><span>Empieza en</span><input class="tin" type="text" data-f="in" value="${fmtT(c.in)}" aria-label="Empieza en"><button class="sm" type="button" data-act="inNow">Marcar aquí</button></div>
      <div class="fr"><span>Termina en</span><input class="tin" type="text" data-f="out" value="${c.out ? fmtT(c.out) : ''}" placeholder="final" aria-label="Termina en"><button class="sm" type="button" data-act="outNow">Marcar aquí</button></div>
      <div class="fr"><span>Filtro</span><select data-f="fx" aria-label="Filtro del clip">${presetOpts(c.fx)}</select></div>
      <label class="ck"><input type="checkbox" data-f="fade"${c.fade ? ' checked' : ''}> Entrar con fundido desde negro</label>
    </div>` : '';
    return `<li class="${on ? 'on' : ''}" data-c="${esc(c.id)}"><div class="ch">
      <button class="pick" type="button" data-act="sel"><b>${i + 1}. ${esc(c.title)}</b><span>${fmtT(c.in)} a ${c.out ? fmtT(c.out) : 'el final'} · ${esc(srcLabel(c))}</span></button>
      <button class="mini" type="button" data-act="up" aria-label="Subir clip"${i ? '' : ' disabled'}>↑</button>
      <button class="mini" type="button" data-act="down" aria-label="Bajar clip"${i < proj.clips.length - 1 ? '' : ' disabled'}>↓</button>
      <button class="mini" type="button" data-act="del" aria-label="Quitar clip">×</button>
    </div>${form}</li>`;
  }).join('') : '<li class="mut" style="padding:12px;border-style:dashed">Todavía no hay clips. Agrega videos del teléfono, o abre un link arriba y toca "Agregar el video abierto".</li>';
}
const ACTS = [['none', 'Nada'], ['seek', 'Ir a un segundo de este clip'], ['clip', 'Ir a otro clip'], ['next', 'Pasar al siguiente clip'], ['toggle', 'Pausar o seguir'], ['link', 'Abrir un link']];
const BGS = [['none', 'Sin fondo'], ['dark', 'Oscuro'], ['light', 'Claro'], ['acc', 'Rosa']];
function renderLys() {
  if (!proj) return;
  const c = proj.clips.find(x => x.id === selClip);
  const i = c ? clipIndex(c.id) : -1;
  $('clipN').textContent = c ? 'del clip ' + (i + 1) : '(toca un clip primero)';
  ['addText', 'addBtn'].forEach(id => $(id).disabled = !c);
  $('addImg').disabled = !c;
  const list = layersOf(c).sort((a, b) => a.t0 - b.t0);
  $('lys').innerHTML = list.map(l => {
    const on = l.id === selLy;
    const name = l.type === 'img' ? 'Imagen' : (l.text.trim().slice(0, 28) || 'Texto');
    const act = l.act.type !== 'none' ? ' · al tocar: ' + ACTS.find(a => a[0] === l.act.type)[1].toLowerCase() : '';
    return `<li class="${on ? 'on' : ''}" data-l="${esc(l.id)}"><div class="ch">
      <button class="pick" type="button" data-act="sel"><b>${esc(name)}</b><span>${fmtT(l.t0)} a ${l.t1 ? fmtT(l.t1) : 'el final'}${esc(act)}${l.stop ? ' · pausa' : ''}</span></button>
      <button class="mini" type="button" data-act="del" aria-label="Quitar capa">×</button>
    </div>${on ? lyForm(l) : ''}</li>`;
  }).join('');
}
function lyForm(l) {
  const isTx = l.type === 'text';
  const others = proj.clips.map((c, i) => `<option value="${esc(c.id)}"${l.act.clip === c.id ? ' selected' : ''}>Clip ${i + 1}: ${esc(c.title.slice(0, 30))}</option>`).join('');
  let param = '';
  if (l.act.type === 'seek') param = `<div class="fr"><span>Ir al segundo</span><input class="tin" type="text" data-f="actT" value="${fmtT(l.act.t || 0)}" aria-label="Ir al segundo"><button class="sm" type="button" data-act="actNow">Marcar aquí</button></div>`;
  if (l.act.type === 'clip') param = `<div class="fr"><span>Ir al clip</span><select data-f="actClip" aria-label="Ir al clip">${others}</select></div>`;
  if (l.act.type === 'link') param = `<div class="fr"><span>Link</span><input type="url" data-f="actUrl" value="${esc(l.act.url || '')}" placeholder="https://" style="flex:1" aria-label="Link que se abre"></div>`;
  return `<div class="lyf">
    ${isTx ? `<textarea data-f="text" rows="2" aria-label="Texto">${esc(l.text)}</textarea>` : ''}
    <div class="fr"><span>Aparece</span><input class="tin" type="text" data-f="t0" value="${fmtT(l.t0)}" aria-label="Aparece en"><button class="sm" type="button" data-act="t0Now">Marcar aquí</button></div>
    <div class="fr"><span>Se va</span><input class="tin" type="text" data-f="t1" value="${l.t1 ? fmtT(l.t1) : ''}" placeholder="final" aria-label="Se va en"><button class="sm" type="button" data-act="t1Now">Marcar aquí</button></div>
    <div class="fr"><span>Tamaño</span><input type="range" data-f="w" min="${isTx ? 1.5 : 5}" max="${isTx ? 14 : 100}" step="${isTx ? 0.5 : 1}" value="${l.w}" aria-label="Tamaño"></div>
    <div class="fr"><span>Opacidad</span><input type="range" data-f="op" min="10" max="100" step="5" value="${l.op}" aria-label="Opacidad"></div>
    ${isTx ? `<div class="fr"><span>Letra</span><input type="color" data-f="color" value="${esc(l.color)}" aria-label="Color de la letra"><select data-f="bg" aria-label="Fondo">${BGS.map(b => `<option value="${b[0]}"${l.bg === b[0] ? ' selected' : ''}>${b[1]}</option>`).join('')}</select></div>` : ''}
    <div class="fr"><span>Al tocarlo</span><select data-f="actType" aria-label="Qué pasa al tocarlo">${ACTS.map(a => `<option value="${a[0]}"${l.act.type === a[0] ? ' selected' : ''}>${a[1]}</option>`).join('')}</select></div>
    ${param}
    <label class="ck"><input type="checkbox" data-f="stop"${l.stop ? ' checked' : ''}> Pausar el video cuando aparezca</label>
    <p class="mut" style="margin:0">Arrástralo sobre el video para moverlo.</p>
  </div>`;
}

/* ---------- Clips: eventos ---------- */
let armedDel = null;
function arm(btn, key) {
  if (armedDel === key) { armedDel = null; return true; }
  armedDel = key;
  const old = btn.textContent;
  btn.textContent = '¿Seguro?';
  setTimeout(() => { if (armedDel === key) armedDel = null; if (btn.isConnected) btn.textContent = old; }, 3000);
  return false;
}
$('clips').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  const li = e.target.closest('li[data-c]');
  if (!b || !li) return;
  const i = clipIndex(li.dataset.c), c = proj.clips[i];
  const a = b.dataset.act;
  if (a === 'sel') {
    playing = false;
    if (selClip !== c.id) { selClip = c.id; selLy = null; }
    renderClips(); renderLys();
    await loadClip(i, false);
  } else if (a === 'up' || a === 'down') {
    const j = a === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= proj.clips.length) return;
    [proj.clips[i], proj.clips[j]] = [proj.clips[j], proj.clips[i]];
    if (curIdx === i) curIdx = j; else if (curIdx === j) curIdx = i;
    save(); renderClips(); renderLys();
  } else if (a === 'del') {
    if (!arm(b, 'c' + c.id)) return;
    proj.clips.splice(i, 1);
    proj.layers = proj.layers.filter(l => l.clip !== c.id);
    proj.layers.forEach(l => { if (l.act.clip === c.id) l.act = { type: 'none' }; });
    if (c.src.kind === 'local') { DB.delFile(c.src.fileId); const u = urlCache.get(c.src.fileId); if (u) { urlCache.delete(c.src.fileId); } }
    if (selClip === c.id) { selClip = null; selLy = null; }
    if (curIdx === i && projLoaded) { MR.teardown(); MR.hooks.leave(); $('empty').hidden = false; }
    else if (curIdx > i) curIdx--;
    save(); renderClips(); renderLys(); syncLayerEls();
  } else if (a === 'inNow' || a === 'outNow') {
    if (!projLoaded || curIdx !== i || !MR.P) { note('Toca el nombre del clip para abrirlo y luego marca el momento.'); return; }
    const t = Math.round(MR.P.st.t * 10) / 10;
    if (a === 'inNow') c.in = t; else c.out = t;
    if (c.out && c.out <= c.in) { note('El final tiene que ir después del inicio.'); if (a === 'inNow') c.out = 0; else c.out = 0; }
    save(); renderClips();
  }
});
$('clips').addEventListener('change', e => {
  const f = e.target.dataset.f;
  const li = e.target.closest('li[data-c]');
  if (!f || !li) return;
  const c = proj.clips[clipIndex(li.dataset.c)];
  if (f === 'in' || f === 'out') {
    const t = parseT(e.target.value);
    if (t === null) { note('Escribe el tiempo como 1:30 o en segundos, como 90.'); renderClips(); return; }
    c[f] = t;
    if (c.out && c.out <= c.in) { note('El final tiene que ir después del inicio.'); c.out = 0; }
  } else if (f === 'fx') {
    c.fx = +e.target.value;
    if (projLoaded && proj.clips[curIdx] === c) MR.setFxOverride(c.fx >= 0 ? PRESETS[c.fx][1] : null);
  } else if (f === 'fade') c.fade = e.target.checked;
  save(); renderClips();
});

/* ---------- Agregar clips ---------- */
function addClipFromFile(f) {
  const fileId = uid();
  const c = { id: uid(), src: { kind: 'local', fileId, name: f.name }, title: f.name.replace(/\.[^.]+$/, '') || 'Video', in: 0, out: 0, fade: false, fx: -1 };
  proj.clips.push(c);
  return DB.putFile(fileId, f).then(() => c);
}
$('addFile').addEventListener('change', async e => {
  const files = [...(e.target.files || [])];
  e.target.value = '';
  if (!files.length) return;
  note('Guardando ' + (files.length === 1 ? 'el video' : files.length + ' videos') + ' en el teléfono…');
  let first = null;
  for (const f of files) { const c = await addClipFromFile(f); if (!first) first = c; }
  note('');
  save(); renderClips();
  if (first) { selClip = first.id; selLy = null; renderClips(); renderLys(); playing = false; await loadClip(clipIndex(first.id), false); }
});
$('addCur').addEventListener('click', async () => {
  const cur = MR.cur, P = MR.P;
  if (!cur || !P) { note('Primero abre un video arriba: pega su link y toca Ver.'); return; }
  if (projLoaded) { note('Ese video ya es parte del proyecto.'); return; }
  if (cur.kind === 'dailymotion' || cur.kind === 'embed' || P.limited) {
    note('Ese video usa los controles de su página, así que no se puede recortar ni unir. Puedes verlo en el reproductor normal.');
    return;
  }
  let c;
  if (cur.local) {
    if (!MR.lastFile) { note('Vuelve a abrir ese video del teléfono y prueba otra vez.'); return; }
    c = await addClipFromFile(MR.lastFile);
  } else {
    c = { id: uid(), src: { kind: 'link', url: cur.url }, title: (P.st.title || cur.title || fileName(cur.url) || cur.site || 'Video').slice(0, 80), in: 0, out: 0, fade: false, fx: -1 };
    proj.clips.push(c);
  }
  save();
  selClip = c.id; selLy = null; playing = false;
  renderClips(); renderLys();
  note('Agregué "' + c.title + '" como clip ' + proj.clips.length + '.');
  await loadClip(clipIndex(c.id), false);
});

function fileName(u) {
  try { const n = decodeURIComponent(new URL(u).pathname.split('/').pop() || ''); return /\.[a-z0-9]{2,5}$/i.test(n) ? n : ''; } catch (e) { return ''; }
}
/* ---------- Capas: eventos ---------- */
function nowInSel() {
  const i = clipIndex(selClip);
  return (projLoaded && curIdx === i && MR.P) ? Math.round(MR.P.st.t * 10) / 10 : 0;
}
function addLayer(l) {
  const t0 = nowInSel();
  const base = { id: uid(), clip: selClip, t0, t1: Math.round((t0 + 5) * 10) / 10, x: 50, y: 50, op: 100, act: { type: 'none' }, stop: false };
  const layer = Object.assign(base, l);
  proj.layers.push(layer);
  selLy = layer.id;
  save(); syncLayerEls(); renderLys();
  if (curIdx !== clipIndex(selClip)) loadClip(clipIndex(selClip), false);
}
$('addText').addEventListener('click', () => { if (selClip) addLayer({ type: 'text', text: 'Tu texto', w: 5, color: '#ffffff', bg: 'dark', y: 80 }); });
$('addBtn').addEventListener('click', () => { if (selClip) addLayer({ type: 'text', text: 'Toca aquí', w: 4, color: '#1a0a0e', bg: 'acc', y: 55, act: { type: 'seek', t: 0 }, stop: true }); });
$('addImg').addEventListener('change', async e => {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f || !selClip) return;
  try { addLayer({ type: 'img', img: await shrink(f), w: 30 }); }
  catch (er) { note('No pude abrir esa imagen. Prueba con una JPG o PNG.'); }
});
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, 1000 / Math.max(im.naturalWidth, im.naturalHeight));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(im.naturalWidth * k)); cv.height = Math.max(1, Math.round(im.naturalHeight * k));
    cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
    const keepAlpha = /png|gif|webp|svg/i.test(file.type);
    return cv.toDataURL(keepAlpha ? 'image/png' : 'image/jpeg', 0.86);
  } finally { URL.revokeObjectURL(url); }
}
const lyOf = el => { const li = el.closest('li[data-l]'); return li ? proj.layers.find(l => l.id === li.dataset.l) : null; };
const elOf = l => layersEl.querySelector(`[data-id="${CSS.escape(l.id)}"]`);
$('lys').addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const l = lyOf(b);
  if (!l) return;
  const a = b.dataset.act;
  if (a === 'sel') { selLy = selLy === l.id ? null : l.id; playing = false; renderLys(); renderLayers(); }
  else if (a === 'del') { proj.layers = proj.layers.filter(x => x.id !== l.id); if (selLy === l.id) selLy = null; save(); syncLayerEls(); renderLys(); }
  else if (a === 't0Now' || a === 't1Now' || a === 'actNow') {
    if (!projLoaded || curIdx !== clipIndex(l.clip)) { note('Abre el clip para marcar el momento.'); return; }
    const t = nowInSel();
    if (a === 't0Now') l.t0 = t; else if (a === 't1Now') l.t1 = t; else l.act.t = t;
    if (l.t1 && l.t1 <= l.t0) l.t1 = Math.round((l.t0 + 3) * 10) / 10;
    save(); renderLys(); renderLayers();
  }
});
$('lys').addEventListener('input', e => {
  const f = e.target.dataset.f, l = lyOf(e.target);
  if (!f || !l) return;
  const el = elOf(l);
  if (f === 'w' || f === 'op') { l[f] = +e.target.value; if (el) layerStyle(el, l); save(); }
  else if (f === 'text') { l.text = e.target.value; if (el) el.textContent = l.text; save(); }
  else if (f === 'color') { l.color = e.target.value; if (el) layerStyle(el, l); save(); }
});
$('lys').addEventListener('change', e => {
  const f = e.target.dataset.f, l = lyOf(e.target);
  if (!f || !l) return;
  if (f === 't0' || f === 't1' || f === 'actT') {
    const t = parseT(e.target.value);
    if (t === null) { note('Escribe el tiempo como 1:30 o en segundos, como 90.'); renderLys(); return; }
    if (f === 'actT') l.act.t = t; else l[f] = t;
    if (l.t1 && l.t1 <= l.t0) { note('La capa tiene que irse después de aparecer.'); l.t1 = 0; }
  } else if (f === 'bg') {
    l.bg = e.target.value;
    l.color = l.bg === 'light' ? '#111111' : l.bg === 'acc' ? '#1a0a0e' : '#ffffff';
  } else if (f === 'actType') {
    const t = e.target.value;
    l.act = { type: t };
    if (t === 'seek') l.act.t = 0;
    if (t === 'clip') { const other = proj.clips.find(c => c.id !== l.clip) || proj.clips[0]; l.act.clip = other ? other.id : ''; }
    if (t === 'link') l.act.url = '';
  } else if (f === 'actClip') l.act.clip = e.target.value;
  else if (f === 'actUrl') {
    const v = e.target.value.trim();
    if (v && !/^https?:\/\//i.test(v)) { note('El link tiene que empezar con https://'); renderLys(); return; }
    l.act.url = v;
  } else if (f === 'stop') l.stop = e.target.checked;
  else if (f === 'text' || f === 'w' || f === 'op' || f === 'color') { save(); return; }
  save(); syncLayerEls(); renderLys();
});

/* ---------- Proyectos ---------- */
$('pname').addEventListener('input', () => { proj.name = $('pname').value.slice(0, 60) || 'Mi video'; save(); });
$('pname').addEventListener('change', renderProjects);
$('plist').addEventListener('change', () => {
  const p = projects.find(x => x.id === $('plist').value);
  if (!p) return;
  if (projLoaded) { MR.teardown(); $('empty').hidden = false; }
  MR.hooks.leave();
  proj = p; selClip = null; selLy = null;
  MR.store.set('proj', proj.id);
  renderAll();
});
$('pnew').addEventListener('click', async () => {
  if (projLoaded) { MR.teardown(); $('empty').hidden = false; }
  MR.hooks.leave();
  proj = newProject(); projects.unshift(proj);
  selClip = null; selLy = null;
  MR.store.set('proj', proj.id);
  await DB.put(proj);
  renderAll();
  $('pname').focus(); $('pname').select();
});
$('pdel').addEventListener('click', async e => {
  if (!arm(e.currentTarget, 'p' + proj.id)) return;
  proj.clips.forEach(c => { if (c.src.kind === 'local') DB.delFile(c.src.fileId); });
  await DB.del(proj.id);
  projects = projects.filter(p => p.id !== proj.id);
  if (projLoaded) { MR.teardown(); $('empty').hidden = false; }
  MR.hooks.leave();
  proj = projects[0] || newProject();
  if (!projects.length) { projects.push(proj); await DB.put(proj); }
  selClip = null; selLy = null;
  MR.store.set('proj', proj.id);
  renderAll();
  note('Proyecto borrado.');
});

/* ---------- Abrir y cerrar el editor ---------- */
$('edOpen').addEventListener('click', async () => {
  const open = $('ed').hidden;
  $('ed').hidden = !open;
  $('edOpen').setAttribute('aria-expanded', String(open));
  editing = open;
  if (open) {
    if (!ready) ready = init();
    await ready;
    $('ed').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else { selLy = null; }
  renderLayers();
});
$('playProj').addEventListener('click', async () => { if (!ready) ready = init(); await ready; playProject(0); });

/* ---------- Exportar a un archivo de video ---------- */
let exporting = null;
async function exportVideo() {
  if (exporting) return;
  if (!proj.clips.length) { note('Agrega clips antes de exportar.'); return; }
  const infos = [];
  for (const c of proj.clips) {
    const info = await clipInfo(c);
    if (!info) { note('No encontré el video del clip ' + (clipIndex(c.id) + 1) + '.'); return; }
    if (!(info.kind === 'file' || info.kind === 'guess')) {
      note('Exportar solo funciona con videos del teléfono o links directos a un archivo. YouTube, Vimeo y las listas .m3u8 no dejan grabar su video; esos clips sí se ven con "Ver mi video".');
      return;
    }
    infos.push(info);
  }
  const cvProto = HTMLCanvasElement.prototype;
  if (!window.MediaRecorder || !cvProto.captureStream) { note('Este navegador no puede grabar video. Prueba en Safari actualizado o en Chrome.'); return; }

  if (MR.P) MR.P.pause();
  playing = false;
  const job = exporting = { cancel: false };
  const box = $('exp'), bar = $('expI'), txt = $('expT'), acts = $('expA');
  box.hidden = false; bar.style.width = '0';
  acts.innerHTML = '<button type="button" class="sec" id="expX">Cancelar</button>';
  $('expX').onclick = () => { job.cancel = true; };
  txt.textContent = 'Preparando… Deja la pantalla encendida y esta página abierta mientras se graba.';

  const v = document.createElement('video');
  v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto';
  const AC = window.AudioContext || window.webkitAudioContext;
  let actx = null, dest = null;
  try { actx = new AC(); const sn = actx.createMediaElementSource(v); dest = actx.createMediaStreamDestination(); sn.connect(dest); if (actx.state === 'suspended') await actx.resume(); }
  catch (er) { actx = null; dest = null; }
  const load = info => new Promise((res, rej) => {
    const ok = () => { cleanup(); res(); }, bad = () => { cleanup(); rej(new Error('media')); };
    const cleanup = () => { v.removeEventListener('loadedmetadata', ok); v.removeEventListener('error', bad); };
    v.addEventListener('loadedmetadata', ok); v.addEventListener('error', bad);
    if (info.local) v.removeAttribute('crossorigin'); else v.crossOrigin = 'anonymous';
    v.src = info.src || info.url;
  });
  const seekTo = t => new Promise(res => { if (Math.abs(v.currentTime - t) < 0.05) return res(); const d = () => { v.removeEventListener('seeked', d); res(); }; v.addEventListener('seeked', d); v.currentTime = t; });
  let rec = null, chunks = [];
  try {
    await load(infos[0]);
    let W = v.videoWidth || 1280, H = v.videoHeight || 720;
    const k = Math.min(1, 1280 / Math.max(W, H));
    W = Math.round(W * k / 2) * 2; H = Math.round(H * k / 2) * 2;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    const stream = cv.captureStream(30);
    if (dest) dest.stream.getAudioTracks().forEach(tr => stream.addTrack(tr));
    const mime = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(m => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || '';
    rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 5000000 } : {});
    rec.ondataavailable = ev => { if (ev.data && ev.data.size) chunks.push(ev.data); };
    const stopped = new Promise(r => { rec.onstop = r; });
    for (const l of proj.layers) if (l.type === 'img' && !imgCache.has(l.id)) {
      const im = new Image(); im.src = l.img;
      try { await im.decode(); } catch (er) {}
      imgCache.set(l.id, im);
    }
    const userFx = Object.assign({ b: 100, c: 100, s: 100 }, MR.store.get('fx', {}));
    const hasFilter = 'filter' in ctx;
    rec.start(1000);
    for (let i = 0; i < proj.clips.length && !job.cancel; i++) {
      const c = proj.clips[i];
      if (i > 0) await load(infos[i]);
      await seekTo(c.in || 0);
      const end = c.out || v.duration;
      const f = c.fx >= 0 && PRESETS[c.fx] ? PRESETS[c.fx][1] : userFx;
      const filt = MR.fxCss(f) || 'none';
      await v.play();
      await new Promise(res => {
        const step = () => {
          if (job.cancel) return res();
          const t = v.currentTime;
          drawFrame(ctx, W, H, v, c, t, hasFilter ? filt : 'none');
          const span = Math.max(0.1, end - (c.in || 0));
          bar.style.width = Math.round(((i + Math.min(1, (t - (c.in || 0)) / span)) / proj.clips.length) * 100) + '%';
          txt.textContent = `Grabando el clip ${i + 1} de ${proj.clips.length}: ${fmt(t - (c.in || 0))} de ${fmt(span)}. Deja la pantalla encendida.`;
          if (t >= end - 0.04 || v.ended) return res();
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      v.pause();
    }
    rec.stop();
    await stopped;
    if (job.cancel) { box.hidden = true; note('Cancelé la grabación.'); return; }
    const type = (rec.mimeType || mime || 'video/webm').split(';')[0];
    const blob = new Blob(chunks, { type });
    const ext = /mp4/.test(type) ? 'mp4' : 'webm';
    const url = URL.createObjectURL(blob);
    const name = (proj.name || 'mi-video').replace(/[\\/:*?"<>|]+/g, '').trim() || 'mi-video';
    bar.style.width = '100%';
    txt.textContent = `Listo: ${(blob.size / 1048576).toFixed(1)} MB en formato ${ext.toUpperCase()}. Los botones quedan como imagen; tocarlos solo funciona dentro de este reproductor.`;
    acts.innerHTML = '';
    const a = document.createElement('a');
    a.href = url; a.download = name + '.' + ext; a.textContent = 'Descargar video';
    const see = document.createElement('button');
    see.type = 'button'; see.className = 'sec'; see.textContent = 'Verlo aquí';
    see.onclick = () => MR.start({ kind: 'file', src: url, url: '', local: true, title: name, key: 'export:' + proj.id, site: 'Video exportado' });
    acts.append(a, see);
  } catch (er) {
    try { if (rec && rec.state !== 'inactive') rec.stop(); } catch (e2) {}
    box.hidden = false;
    acts.innerHTML = '';
    const sec = er && er.name === 'SecurityError';
    txt.textContent = sec ? 'Uno de los links no permite grabar su video desde otra página. Descarga ese video al teléfono y agrégalo desde ahí.' : 'No se pudo grabar. Si un clip es un link, puede que su servidor no lo permita; prueba con videos del teléfono.';
  } finally {
    exporting = null;
    try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e3) {}
    if (actx) try { actx.close(); } catch (e4) {}
  }
}
function drawFrame(ctx, W, H, v, c, t, filt) {
  ctx.globalAlpha = 1; ctx.filter = 'none'; ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  const vw = v.videoWidth || W, vh = v.videoHeight || H;
  const s = Math.min(W / vw, H / vh), dw = vw * s, dh = vh * s;
  if (filt !== 'none') ctx.filter = filt;
  ctx.drawImage(v, (W - dw) / 2, (H - dh) / 2, dw, dh);
  ctx.filter = 'none';
  const since = t - (c.in || 0);
  if (c.fade && since < 0.7) { ctx.globalAlpha = Math.max(0, 1 - since / 0.7); ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
  for (const l of layersOf(c)) {
    if (!(t >= l.t0 && (!l.t1 || t < l.t1))) continue;
    ctx.globalAlpha = l.op / 100;
    const cx = l.x / 100 * W, cy = l.y / 100 * H;
    if (l.type === 'img') {
      const im = imgCache.get(l.id);
      if (!im || !im.naturalWidth) continue;
      const w = l.w / 100 * W, h = w * im.naturalHeight / im.naturalWidth;
      ctx.drawImage(im, cx - w / 2, cy - h / 2, w, h);
    } else {
      const fs = l.w / 100 * W, lh = fs * 1.15;
      ctx.font = `700 ${fs}px Outfit, system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const lines = String(l.text).split('\n');
      const tw = Math.max(...lines.map(x => ctx.measureText(x).width));
      const bw = tw + fs * 1.1, bh = lines.length * lh + fs * 0.6;
      if (l.bg !== 'none') {
        ctx.fillStyle = l.bg === 'dark' ? 'rgba(0,0,0,.62)' : l.bg === 'light' ? 'rgba(255,255,255,.88)' : '#ff5470';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(cx - bw / 2, cy - bh / 2, bw, bh, fs * 0.45); else ctx.rect(cx - bw / 2, cy - bh / 2, bw, bh);
        ctx.fill();
      } else { ctx.shadowColor = 'rgba(0,0,0,.8)'; ctx.shadowBlur = fs * 0.2; }
      ctx.fillStyle = l.color;
      lines.forEach((x, n) => ctx.fillText(x, cx, cy - (lines.length - 1) * lh / 2 + n * lh));
      ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
    }
    ctx.globalAlpha = 1;
  }
}
$('exportV').addEventListener('click', async () => { if (!ready) ready = init(); await ready; exportVideo(); });
}
