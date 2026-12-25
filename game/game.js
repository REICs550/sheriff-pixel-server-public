'use strict';
(() => {
const W = 480, H = 270, S = 2, GY = 230, LEVEL_W = 6500, GRAV = 1500, SPEED = 140, JUMP = 400;
const cv = document.getElementById('game');
cv.width = W * S; cv.height = H * S;
const ctx = cv.getContext('2d');
const AD = window.ASSET_DATA || {};
const src = (n, ext) => AD[n] || ('assets/' + n + '.' + ext);
const imgTitle = new Image(); imgTitle.src = src('title', 'png');

// ---------- helpers ----------
const lerp = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const MIXC = new Map();
const mix = (c1, c2, t) => { t = Math.round(clamp(t, 0, 1) * 255); const k = c1 + c2 + t; let r = MIXC.get(k); if (r === undefined) { const a = hex(c1), b = hex(c2); r = 'rgb(' + a.map((v, i) => Math.round(lerp(v, b[i], t / 255))).join(',') + ')'; if (MIXC.size > 4000) MIXC.clear(); MIXC.set(k, r); } return r; };
const shade = (c, t) => t < 0 ? mix(c, '#000000', -t) : mix(c, '#ffffff', t);
let seed = 7; const srand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const hash = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const fmtT = t => { const m = Math.floor(t / 60), s = Math.floor(t % 60); return m + ':' + (s < 10 ? '0' : '') + s; };

// ---------- audio ----------
const SFX = ['jump', 'flash', 'shatter', 'orb', 'hit', 'stun', 'toss', 'cheer', 'signal', 'lose'];
// ---------- soundtrack playlist (data-driven: add { id, num, name, asset } here and the .wav in assets/ to add a track) ----------
const TRACKS = [
  { id: 'sunset', num: 1, name: 'Sunset Trail', asset: 'music' },
  { id: 'gallop', num: 2, name: 'High Noon Gallop', asset: 'music2' },
];
const TRACK_KEY = 'sheriff_track';
let trackIdx = 0;
try { const savedT = localStorage.getItem(TRACK_KEY); const i = TRACKS.findIndex(t => t.id === savedT); if (i >= 0) trackIdx = i; } catch (e) {}
const trackAsset = () => TRACKS[trackIdx].asset;
let muted = false, audioOn = false, musicWanted = false;
// Web Audio when the browser has it (low latency, per-sound volume on iOS, each sound decoded once); otherwise a pool of
// <audio> elements (iOS Lockdown Mode disables Web Audio). The context is created inside the first tap/key, so no autoplay warning.
const quiet = r => { if (r && r.catch) r.catch(() => {}); };
const WA = !/[?&]htmlaudio=1/.test(location.search) && (window.AudioContext || window.webkitAudioContext);
let AC = null, snd = null, music = null, primed = false; const buf = {}; let master = null, musicSrc = null, musicGain = null, musicSrcKey = null, musicKey = null;
function initAudio() {
  if (AC || snd) return;
  if (WA) try {
    AC = new WA(); master = AC.createGain(); master.connect(AC.destination); musicGain = AC.createGain(); musicGain.gain.value = 0.32; musicGain.connect(master);
    SFX.concat(TRACKS.map(t => t.asset)).forEach(n => fetch(src(n, 'wav')).then(r => r.arrayBuffer()).then(a => new Promise((ok, no) => AC.decodeAudioData(a, ok, no))).then(b => { buf[n] = b; if (TRACKS.some(t => t.asset === n)) syncMusic(); }).catch(() => {}));
    return;
  } catch (e) { AC = null; }
  snd = {}; SFX.forEach(n => { snd[n] = { i: 0, p: [0, 1, 2, 3].map(() => { const a = new Audio(src(n, 'wav')); a.preload = 'auto'; return a; }) }; });
  musicKey = trackAsset(); music = new Audio(src(musicKey, 'wav')); music.loop = true; music.volume = 0.32;
}
function play(n, v = 1) {
  if (muted || !audioOn) return;
  if (AC) { const b = buf[n]; if (!b || AC.state !== 'running') return; const s = AC.createBufferSource(), g = AC.createGain(); s.buffer = b; g.gain.value = clamp(v, 0, 1); s.connect(g); g.connect(master); s.start(); return; }
  if (!snd) return; const s = snd[n]; const a = s.p[s.i++ % 4]; try { a.currentTime = 0; a.volume = clamp(v, 0, 1); quiet(a.play()); } catch (e) {}
}
// music follows one flag: wanted (title/play/showdown/end) and allowed (sound on, tab visible)
function stopMusicSrc() { if (!musicSrc) return; try { musicSrc.stop(); } catch (e) {} try { musicSrc.disconnect(); } catch (e) {} musicSrc = null; musicSrcKey = null; }
function syncMusic() {
  const on = musicWanted && audioOn && !muted && !document.hidden, key = trackAsset();
  if (AC) {
    // only ever one music source: a track change stops the old one before the new one starts (no overlap)
    if (musicSrc && (!on || musicSrcKey !== key)) stopMusicSrc();
    if (on && !musicSrc && buf[key]) { musicSrc = AC.createBufferSource(); musicSrc.buffer = buf[key]; musicSrc.loop = true; musicSrc.connect(musicGain); musicSrc.start(); musicSrcKey = key; }
  } else if (music) {
    if (musicKey !== key) { music.pause(); musicKey = key; music.src = src(key, 'wav'); music.loop = true; }
    if (on) quiet(music.play()); else music.pause();
  }
}
function setMusic(on) { musicWanted = on; syncMusic(); }
function unlock() { // called from user gestures only
  initAudio();
  if (AC && AC.state !== 'running') quiet(AC.resume());
  // iOS only lets an <audio> element play later if it was started inside a user gesture: prime the SFX pool
  if (snd && !primed) { primed = true; for (const n in snd) for (const a of snd[n].p) { a.muted = true; const r = a.play(); if (r && r.then) r.then(() => { a.pause(); a.currentTime = 0; a.muted = false; }, () => { a.muted = false; primed = false; }); else { a.pause(); a.muted = false; } } }
  if (!audioOn) { audioOn = true; musicWanted = true; }
  syncMusic();
}
['pointerup', 'touchend', 'click', 'keydown'].forEach(ev => addEventListener(ev, unlock, { passive: true, capture: true }));
function setMute(m) { muted = m; syncMusic(); document.getElementById('mute').textContent = '♪ SOUND: ' + (muted ? 'OFF' : 'ON'); if (typeof renderPlaylistUI === 'function') renderPlaylistUI(); }


// ---------- soundtrack playlist UI: mini menu (title / lobby) + tiny HUD switcher during play ----------
function selectTrack(i, fromGesture) {
  i = ((i % TRACKS.length) + TRACKS.length) % TRACKS.length;
  trackIdx = i;
  try { localStorage.setItem(TRACK_KEY, TRACKS[i].id); } catch (e) {}
  if (fromGesture) unlock(); // a click is a user gesture: starts audio if it wasn't unlocked yet (mute is still respected)
  syncMusic();
  renderPlaylistUI();
}
const nextTrack = fromGesture => selectTrack(trackIdx + 1, fromGesture);
const plCss = document.createElement('style');
plCss.textContent = '.sppl{font:bold 12px "Courier New",monospace;color:#fff;background:rgba(27,20,36,.94);border:3px solid #ffd23f;border-radius:10px;padding:6px 7px;box-sizing:border-box;text-align:left;box-shadow:3px 3px 0 #0008}'
  + '.sppl h3{margin:0 0 5px;font-size:12px;color:#ffe29a;text-align:center;letter-spacing:1px}'
  + '.sppl button{display:block;width:100%;box-sizing:border-box;font:bold 12px "Courier New",monospace;text-align:left;background:#2a1a22;color:#fff;border:2px solid #5a5068;border-radius:6px;padding:5px 6px;margin:3px 0;cursor:pointer;white-space:nowrap}'
  + '.sppl button .n{color:#ff9ec7}.sppl button.on{border-color:#ffd23f;background:#3a2a4a;color:#ffe29a;box-shadow:0 0 0 1px #ffd23f inset}'
  + '.sppl button.on .n{color:#ffd23f}.sppl .spnow{color:#7dff9a;font-size:10px;float:right;margin-left:6px}'
  + '.sppl .sphint{font-size:10px;color:#a8d4ff;text-align:center;margin-top:4px;font-weight:normal}'
  + '.sppl .spmute{text-align:center;font-size:11px;background:#ff7fae;color:#1b1424;border-color:#fff;margin-top:5px}'
  + '#spPlaylist{position:fixed;z-index:22;right:max(10px,env(safe-area-inset-right));top:50%;transform:translateY(-50%);width:190px;display:none}'
  + '#spSlotWrap{display:none}#spSlot #spSlotWrap{display:block}' + '#spSlot .sppl{width:100%;min-width:170px}'
  + '#spSlot{flex:0 0 200px;display:flex;align-items:stretch}'
  + '.spRow{display:flex;gap:10px;align-items:stretch;justify-content:center;flex-wrap:wrap}.spRow .spDiffCol{flex:1 1 300px;min-width:0}'
  + '#dwc:has(#spSlot){max-width:min(800px,94vw)}'
  + '#spHud{position:fixed;z-index:22;left:50%;transform:translateX(-50%);bottom:max(6px,env(safe-area-inset-bottom));display:none;font:bold 12px "Courier New",monospace;background:rgba(27,20,36,.82);color:#ffe29a;border:2px solid #ffd23f;border-radius:8px;padding:4px 9px;cursor:pointer}'
  + '#spHud small{color:#ff9ec7;font-weight:normal}'
  + '#spPop{position:fixed;z-index:23;left:50%;transform:translateX(-50%);bottom:40px;width:200px;display:none}'
  + '#dwc .sppl button{display:block;width:100%;box-sizing:border-box;font:bold 12px "Courier New",monospace;text-align:left;background:#2a1a22;color:#fff;border:2px solid #5a5068;border-radius:6px;padding:5px 6px;margin:3px 0}'+ '#dwc .sppl button.on{border-color:#ffd23f;background:#3a2a4a;color:#ffe29a}'+ '#dwc .sppl button.spmute{text-align:center;font-size:11px;background:#ff7fae;color:#1b1424;border-color:#fff;margin-top:5px}'+ '#dwc .sppl h3{font-size:12px}'
  + '@media (max-width:560px){#spPlaylist{width:160px;font-size:11px;top:auto;bottom:max(8px,env(safe-area-inset-bottom));transform:none}#spPlaylist button{font-size:11px}#spSlot{flex:1 1 100%}}'
  + '@media (max-height:420px){#spPlaylist{top:auto;bottom:6px;transform:none;width:170px}}'
  // phones / touch: the title / end-screen soundtrack menu sat in the bottom-right over the HAT / JUMP buttons;
  // move it into the empty band above the game (portrait) or the top-left under the bug / settings buttons (landscape).
  + '#touch.on ~ #spPlaylist{right:auto;left:50%;top:46px;bottom:auto;transform:translateX(-50%);width:230px}'
  + '@media (orientation:landscape) and (max-height:500px){#touch.on ~ #spPlaylist{left:max(8px,env(safe-area-inset-left));top:44px;transform:none;width:180px}}';
document.head.appendChild(plCss);
const mk = (tag, id, cls) => { const e = document.createElement(tag); if (id) e.id = id; if (cls) e.className = cls; return e; };
const plMenu = mk('div', 'spPlaylist', 'sppl'), plPop = mk('div', 'spPop', 'sppl'), plHud = mk('button', 'spHud');
plHud.type = 'button'; plHud.title = 'Soundtrack: tap to switch song';
const plSlotWrap = mk('div', 'spSlotWrap', 'sppl'); // copy shown inside the pay-to-play lobby slot
function plListHTML() {
  return '<h3>♪ SOUNDTRACK</h3>' + TRACKS.map((t, i) => '<button type="button" data-track="' + i + '" class="' + (i === trackIdx ? 'on' : '') + '" aria-pressed="' + (i === trackIdx) + '"><span class="n">' + (i === trackIdx ? '♪ ' : '   ') + '#' + t.num + '</span> ' + t.name + (i === trackIdx ? '<span class="spnow">' + (muted ? 'MUTED' : 'PLAYING') + '</span>' : '') + '</button>').join('')
    + '<button type="button" class="spmute" data-mute="1">♪ SOUND: ' + (muted ? 'OFF' : 'ON') + '</button><div class="sphint">More tracks coming soon</div>';
}
[plMenu, plPop, plSlotWrap, plHud].forEach(e => document.body.appendChild(e));
function renderPlaylistUI() {
  const h = plListHTML();
  plMenu.innerHTML = h; plPop.innerHTML = h; plSlotWrap.innerHTML = h;
  const t = TRACKS[trackIdx]; plHud.innerHTML = '♪ #' + t.num + ' <small>' + t.name + '</small> ▸';
  const muteBtn = document.getElementById('mute'); if (muteBtn) muteBtn.textContent = '♪ SOUND: ' + (muted ? 'OFF' : 'ON');
}
function plClick(e) {
  const b = e.target.closest('button'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  if (b.dataset.mute) { unlock(); setMute(!muted); renderPlaylistUI(); return; }
  if (b.dataset.track != null) selectTrack(+b.dataset.track, true);
}
[plMenu, plPop, plSlotWrap].forEach(e => { e.addEventListener('click', plClick); e.addEventListener('pointerdown', ev => ev.stopPropagation()); e.addEventListener('pointerup', ev => ev.stopPropagation()); });
let popOpen = false;
plHud.addEventListener('pointerdown', e => e.stopPropagation());
plHud.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); unlock(); popOpen = !popOpen; layoutPlaylistUI(); });
addEventListener('pointerdown', e => { if (popOpen && !plPop.contains(e.target) && e.target !== plHud) { popOpen = false; layoutPlaylistUI(); } }, true);
const isDappPage = () => !!document.getElementById('dw');
function layoutPlaylistUI() {
  const playing = (state === 'play' || state === 'showdown');
  // phones / touch screens: no floating track bar at the bottom (it sat between the thumb buttons);
  // the soundtrack is switched from the Settings menu instead. Desktop keeps the bottom-center switcher.
  const touchUI = !!(document.getElementById('touch') && document.getElementById('touch').classList.contains('on'));
  plHud.style.display = playing && !touchUI ? 'block' : 'none';
  if (!playing) popOpen = false;
  plPop.style.display = playing && popOpen ? 'block' : 'none';
  if (isDappPage()) {
    const slot = document.getElementById('spSlot');
    if (slot && plSlotWrap.parentNode !== slot) slot.appendChild(plSlotWrap);
    plMenu.style.display = 'none'; // the lobby slot shows the menu on the pay-to-play page
  } else {
    plMenu.style.display = (state === 'title' || state === 'end' || state === 'over') ? 'block' : 'none';
  }
}
renderPlaylistUI();
setInterval(layoutPlaylistUI, 200);
window.SheriffMusic = Object.freeze({ tracks: TRACKS.map(t => Object.assign({}, t)), get current() { return Object.assign({}, TRACKS[trackIdx]); }, get playingKey() { return AC ? musicSrcKey : (music && !music.paused ? musicKey : null); }, get engine() { return AC ? 'webaudio' : music ? 'html' : 'none'; }, select: id => selectTrack(TRACKS.findIndex(t => t.id === id), false) });

// ---------- input ----------
const keys = {}, pressed = {};
const KMAP = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'jump', KeyW: 'jump', Space: 'jump', KeyZ: 'jump', KeyX: 'flash', KeyJ: 'flash', KeyC: 'hat', KeyK: 'hat', KeyP: 'pause', Escape: 'pause', KeyR: 'restart', KeyM: 'mute', Enter: 'start' };
function press(a) { if (!keys[a]) pressed[a] = true; keys[a] = true; unlock(); }
function release(a) { keys[a] = false; }
const typing = e => { const t = (e.composedPath && e.composedPath()[0]) || e.target; return !!t && t !== document.body && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); };
addEventListener('keydown', e => { const a = KMAP[e.code]; if (a && !typing(e)) { e.preventDefault(); if (!e.repeat) press(a); } });
addEventListener('keyup', e => { const a = KMAP[e.code]; if (a) { if (!typing(e)) e.preventDefault(); release(a); } });
function releaseAll() { for (const k in keys) keys[k] = false; document.querySelectorAll('.tb.down').forEach(b => b.classList.remove('down')); }
addEventListener('blur', releaseAll);
// app switch / lock screen / incoming call: pause the run and the music instead of letting time and sound run on
document.addEventListener('visibilitychange', () => { if (document.hidden) { releaseAll(); if (state === 'play' || state === 'showdown') setPaused(true); } else if (AC && audioOn) quiet(AC.resume()); syncMusic(); });
const hit = a => { const v = pressed[a]; pressed[a] = false; return !!v; };
const touchEl = document.getElementById('touch');
const isTouch = ('ontouchstart' in window) || matchMedia('(pointer:coarse)').matches || /[?&]touch=1/.test(location.search);
if (isTouch) touchEl.classList.add('on');
const tbHeld = []; // touch buttons currently held: { b, a, pid, tid } (release safety net below)
const tbHas = (list, id) => { for (let i = 0; list && i < list.length; i++) if (list[i].identifier === id) return true; return false; };
const tbRelease = h => { const i = tbHeld.indexOf(h); if (i >= 0) tbHeld.splice(i, 1); h.b.classList.remove('down'); release(h.a); release('start'); };
document.querySelectorAll('.tb').forEach(b => {
  const a = b.dataset.a;
  const dn = e => { e.preventDefault(); b.classList.add('down'); press(a); if (a !== 'pause') press('start'); try { b.setPointerCapture(e.pointerId); } catch (_) {} tbHeld.push({ b, a, pid: e.pointerId, tid: null }); };
  const up = e => { e.preventDefault(); const mine = tbHeld.filter(h => h.b === b && (h.pid === e.pointerId || tbHeld.filter(q => q.b === b).length === 1)); if (mine.length) mine.forEach(tbRelease); else if (!tbHeld.some(h => h.b === b)) { b.classList.remove('down'); release(a); release('start'); } };
  b.addEventListener('pointerdown', dn); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up); b.addEventListener('contextmenu', e => e.preventDefault());
  b.addEventListener('touchstart', e => { const h = tbHeld.filter(q => q.b === b && q.tid === null).pop(); if (h && e.changedTouches.length) h.tid = e.changedTouches[0].identifier; }, { passive: true });
});
// Safety net: if a button's pointerup/pointercancel never arrives (finger lifted off the button when capture
// failed, touch interrupted by the system), release it from window-level pointer/touch end events.
const tbPointerEnd = e => { tbHeld.filter(h => h.pid === e.pointerId).forEach(tbRelease); };
addEventListener('pointerup', tbPointerEnd, true); addEventListener('pointercancel', tbPointerEnd, true);
const tbTouchStart = e => {
  // a new touch whose id matches a held button, or a held button whose touch is no longer on screen: its release was missed
  tbHeld.slice().forEach(h => { if (h.tid !== null && (tbHas(e.changedTouches, h.tid) || !tbHas(e.touches, h.tid))) tbRelease(h); });
};
const tbTouchEnd = e => {
  tbHeld.slice().forEach(h => { if (h.tid !== null && (tbHas(e.changedTouches, h.tid) || !tbHas(e.touches, h.tid))) tbRelease(h); });
};
addEventListener('touchstart', tbTouchStart, { capture: true, passive: true });
addEventListener('touchend', tbTouchEnd, { capture: true, passive: true });
addEventListener('touchcancel', tbTouchEnd, { capture: true, passive: true });
cv.addEventListener('pointerdown', e => { unlock(); if (state === 'title' || state === 'end' || state === 'over') pressed.start = true; });
const pauseEl = document.getElementById('pause');
document.getElementById('resume').onclick = () => setPaused(false);
document.getElementById('restart').onclick = () => { setPaused(false); startGame(); };
document.getElementById('mute').onclick = () => setMute(!muted);
function setPaused(p) { paused = p; pauseEl.classList.toggle('on', p); }

function fit() { const sc = Math.min(innerWidth / W, innerHeight / H); const f = sc >= 2 ? Math.floor(sc) : sc; cv.style.width = Math.floor(W * f) + 'px'; cv.style.height = Math.floor(H * f) + 'px'; }
addEventListener('resize', fit); addEventListener('orientationchange', () => setTimeout(fit, 250)); if (window.visualViewport) visualViewport.addEventListener('resize', fit); fit();

// ---------- sprites ----------
function spr(rows, pal) {
  const h = rows.length, w = Math.max(...rows.map(r => r.length));
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
  rows.forEach((r, j) => { for (let i = 0; i < r.length; i++) { const p = pal[r[i]]; if (p) { x.fillStyle = p; x.fillRect(i, j, 1, 1); } } });
  return c;
}
function tinted(img, col) { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); x.globalCompositeOperation = 'source-atop'; x.fillStyle = col; x.fillRect(0, 0, c.width, c.height); return c; }
const DOGPAL = { K: '#1b1424', G: '#4b4b58', g: '#74748a', D: '#2e2e3a', H: '#7d1f30', h: '#b03a4e', B: '#2f6bff', b: '#a8d4ff', P: '#ff7fae', C: '#ff4f9e', Y: '#ffd23f', n: '#0a0a0f' };
const DOG_TOP = [
  '............KKKKKK......',
  '...........KHhhHHHK.....',
  '...........KHHHHHHK.....',
  '...........KhhhhhhK.....',
  '........KKKHHHHHHHHKKK..',
  '........KHHHHHHHHHHHHHK.',
  '.........KKKKKKKKKKKKK..',
  '..........KDGGGGGGGGGK..',
  '.........KDDKGGBBBBBBBK.',
  '.........KDDKGGBbbBBBGKK',
  '.........KDDKGGGGGGGGGGn',
  '.........KDDKGGGGGGGGGGK',
  '..........KDKGGGGGGGGKK.',
  '..K........KCCCCCCKKK...',
  '.KgK..KKKKKGYGGGGGK.....',
  '.KgKKKGGGGGGGGGGGGK.....',
  '..KKGGGGGGGGGGGGGGK.....',
  '...KGGGGGGGGGGGGGGK.....',
  '...KGgggggggggGGGK......'];
const LEGS = {
  idle: ['....KGK.KGK...KGK.KGK...', '....KGK.KGK...KGK.KGK...', '....KKK.KKK...KKK.KKK...'],
  r1: ['...KGK...KGK.KGK...KGK..', '..KGK.....KGKGK.....KGK.', '..KK.......KKK.......KK.'],
  r2: ['....KGKKGK....KGKKGK....', '.....KGGK......KGGK.....', '.....KKK.......KKK......'],
  jump: ['...KGGK.......KGGK......', '..KGK.........KGK.......', '..KK..........KK........']
};
const noHat = DOG_TOP.map((r, i) => i < 7 ? '' : r);
const DOG = {}, DOGNH = {};
for (const k in LEGS) { DOG[k] = spr(DOG_TOP.concat(LEGS[k]), DOGPAL); DOGNH[k] = spr(noHat.concat(LEGS[k]), DOGPAL); }
const HAT = spr(DOG_TOP.slice(0, 7).map(r => r.slice(8)), DOGPAL);
const DOGWHITE = {}; for (const k in DOG) DOGWHITE[k] = tinted(DOG[k], '#ffffff');

const BAN_TOP = [
  '.....KKKKKK.....',
  '....KDDdDDDK....',
  '..KKDDDDDDDDKK..',
  '.KDDDDDDDDDDDDK.',
  '..KKSSSSSSSSKK..',
  '...KSWKSSWKSK...',
  '...KSSSSSSSSK...',
  '...KXXXXXXXXK...',
  '...KXXxXXxXXK...',
  '....KXXXXXXK....',
  '...KRRRRRRRRK...',
  '..KRRRRRRRRRRK..',
  '..KSKRRRRRRKSK..',
  '..KSKRRRRRRKSK..',
  '...KKLLYLLLKK...'];
const BAN_LEGS = [['....KNNKKNNK....', '....KNNK.KNNK...', '...KKKK..KKKK...'], ['....KNNKKNNK....', '...KNNK..KNNK...', '...KKKK...KKKK..']];
const BANPAL = { K: '#0d0a12', D: '#3a2a4a', d: '#6a5480', S: '#b98a6a', W: '#ffffff', X: '#111111', x: '#555555', R: '#2a6b6b', L: '#6b3f1f', Y: '#c9a24a', N: '#3b3550' };
const BOSSPAL = Object.assign({}, BANPAL, { D: '#151515', d: '#c4263f', R: '#7d1f3f', N: '#222', Y: '#ff4f9e', S: '#a07a60' });
const BAN = BAN_LEGS.map(l => spr(BAN_TOP.concat(l), BANPAL));
const BOSS = BAN_LEGS.map(l => spr(BAN_TOP.concat(l), BOSSPAL));
const TC = new Map();
function ghost(img) { if (!TC.has(img)) TC.set(img, [tinted(img, '#00ffff'), tinted(img, '#ff00aa'), tinted(img, '#9a9aa8')]); return TC.get(img); }
const HEART = spr(['.KK.KK.', 'KRRKRRK', 'KRRRRRK', '.KRRRK.', '..KRK..', '...K...'], { K: '#1b1424', R: '#ff4f6e' });
const HEART0 = spr(['.KK.KK.', 'KGGKGGK', 'KGGGGGK', '.KGGGK.', '..KGK..', '...K...'], { K: '#1b1424', G: '#5a5068' });
const SUNSET = ['#ff7a59', '#ff4f9e', '#ffb347', '#ffd23f', '#c86bff', '#ff6f91', '#ffa07a'];

// ---------- level ----------
const GROUND = [[0, 1300], [1350, 2500], [2550, 3700], [3750, 4900], [4950, 6600]];
const BLD = [
  [180, 110, 170, 'GENERAL', '#c46a5a', 1], [330, 90, 150, 'HOTEL', '#7c8fb0', 0], [560, 120, 165, 'SALOON', '#b5793f', 1],
  [900, 100, 175, 'BANK', '#8a9a6a', 1], [1050, 80, 140, 'CLOCK', '#a0607a', 0], [1500, 130, 168, 'SHERIFF', '#c9a24a', 1],
  [1720, 90, 150, 'POST', '#6f8f9f', 0], [1950, 140, 175, 'BARBER', '#d07a8a', 1], [2700, 110, 165, 'SMITHY', '#8a6a5a', 1],
  [2900, 100, 140, 'TOWN HALL', '#9a7ab0', 0], [3150, 120, 170, 'THEATER', '#c4566a', 1], [3400, 90, 155, 'DINER', '#e09a5a', 1],
  [3900, 120, 168, 'TAILOR', '#7aa0a0', 1], [4150, 90, 150, 'STABLE', '#a07a4a', 0], [4600, 120, 170, 'BAKERY', '#e0a07a', 1],
  [5100, 140, 165, 'ASSAY', '#8a8aa0', 1], [5350, 100, 150, 'CANDY', '#e07ab0', 0], [5600, 120, 172, 'ICE CREAM', '#7ac0d0', 1]
].map(([x, w, top, name, col, aw]) => ({ x, w, top, name, col, aw }));
const ORB_POS = [[100, 215], [125, 215], [150, 215], [205, 188], [235, 188], [265, 188], [350, 140], [375, 140], [400, 140], [805, 175],
  [1070, 128], [1100, 128], [1325, 200], [1540, 155], [1590, 155], [1650, 118], [2165, 178], [2245, 148], [2270, 148], [2525, 200],
  [3185, 158], [3225, 158], [3430, 143], [3570, 172], [4175, 138], [4205, 138], [4630, 186], [5135, 153], [5175, 153], [5390, 138]];
const JAR_POS = [[650, 165], [2975, 140], [4430, 125]];
const BAN_DEF = [[450, 540, GY], [568, 625, 165], [1150, 1280, GY], [1505, 1615, 168], [1800, 1935, GY], [2565, 2680, GY], [2905, 2950, 140],
  [3000, 3140, GY], [3260, 3390, GY], [3905, 4005, 168], [4460, 4590, GY], [4605, 4705, 170], [5200, 5340, GY], [5650, 5780, GY]];
const CRATES = [[780, 214], [796, 214], [796, 198], [2300, 214], [2316, 214], [2316, 198], [2332, 214], [3600, 214], [4800, 214], [4816, 214], [4816, 198], [5820, 214]];
const PLANKS = [[2150, 190, 50], [2230, 160, 50], [3550, 186, 44], [4330, 195, 40], [4372, 160, 36], [4410, 125, 56]];
const FLAGS = [1450, 2620, 3800, 5000];
const SIGNS = [[40, ['<- -> MOVE', 'SPACE: JUMP']], [300, ['X: SHADES FLASH', 'stuns bandits!']], [700, ['C: HAT TOSS', 'grabs orbs']], [1180, ['FLASH the JARS', 'to free colors!']], [5900, ['HIGH NOON', 'STREET ->']]];
const TOTAL = ORB_POS.length + JAR_POS.length * 5;
const solids = GROUND.map(([a, b]) => ({ x: a, y: GY, w: b - a, h: 400 })).concat(CRATES.map(([x, y]) => ({ x, y, w: 16, h: 16, crate: 1 })));
const plats = [];
BLD.forEach(b => { plats.push({ x: b.x - 2, y: b.top, w: b.w + 4, k: 'roof' }); if (b.aw) plats.push({ x: b.x - 6, y: 198, w: b.w + 12, k: 'awning' }); });
PLANKS.forEach(([x, y, w]) => plats.push({ x, y, w, k: 'plank' }));
// backdrop
const MESA = [], TOWN = [];
for (let i = 0; i < 400; i++) { const x = i * 8; MESA.push(150 + 22 * Math.sin(x * 0.004) + 14 * Math.sin(x * 0.011 + 2) + (Math.sin(x * 0.002) > 0.3 ? -26 : 0)); }
for (let i = 0; i < 200; i++) TOWN.push({ w: 20 + hash(i) * 30, h: 18 + hash(i + 9) * 34, gap: 4 + hash(i + 3) * 30, tower: hash(i + 5) > 0.85 });
const NOISE = [0, 1, 2, 3].map(() => { const c = document.createElement('canvas'); c.width = 160; c.height = 90; const x = c.getContext('2d'); const d = x.createImageData(160, 90); for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255 | 0; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = Math.random() < 0.5 ? 255 : 0; } x.putImageData(d, 0, 0); return c; });

// ---------- state ----------
let state = 'title', paused = false, T = 0, time = 0, camX = 0, shake = 0, flashFx = 0, introT = 0, endT = 0, overT = 0;
let diff = { enemySpeed: 1, aggro: 1, drawWindow: 1, fakeOut: 0.65, hearts: 3, name: null }; // pay-to-play tier difficulty (free page: defaults)
let hits = 0, maxHearts = 3, player, hat, orbs, jars, bandits, parts, texts, flags, saved, jarsFreed, hearts, damaged, cheerD, checkpoint, sd, endStats, cheerMarks, hintJar, tumble;
function startGame() {
  setPaused(false); if (window.SheriffRewards && window.SheriffRewards.onStart() === false) return;
  const dd = window.SheriffRewards && window.SheriffRewards.difficulty; diff = Object.assign({ enemySpeed: 1, aggro: 1, drawWindow: 1, fakeOut: 0.65, hearts: 3, name: null, mult: 1 }, dd || {});
  maxHearts = diff.hearts === 2 ? 2 : 3; // Marshal: 2 hearts; Deputy / Sheriff / free page: 3
  state = 'play'; time = 0; camX = 0; introT = 0; shake = 0; flashFx = 0;
  player = { x: 30, y: GY - 16, w: 12, h: 16, vx: 0, vy: 0, face: 1, onGround: true, coy: 0, jbuf: 0, inv: 0, lock: 0, flashCd: 0, anim: 0, dizzy: 0 };
  hat = null; parts = []; texts = []; saved = 0; jarsFreed = 0; hearts = maxHearts; hits = 0; damaged = false; cheerD = 0; cheerMarks = 0; hintJar = false;
  orbs = ORB_POS.map(([x, y], i) => ({ x, y, got: false, c: SUNSET[i % SUNSET.length], ph: i * 0.7 }));
  jars = JAR_POS.map(([x, y], i) => ({ x, y, freed: false, i }));
  bandits = BAN_DEF.map(([a, b, y], i) => ({ x: (a + b) / 2, y, a, b, dir: i % 2 ? 1 : -1, stun: 0, gl: 0, anim: 0 }));
  flags = FLAGS.map(x => ({ x, on: false, rise: 0 }));
  tumble = [0, 1, 2].map(i => ({ x: 600 + i * 2100, y: GY - 8, r: 0, vx: 40 + i * 10 }));
  checkpoint = { x: 30, y: GY - 16 }; sd = null; endStats = null;
  unlock(); setMusic(true);
}
function addText(x, y, s, c = '#fff', sz = 8, life = 1.2) { texts.push({ x, y, s, c, sz, life, max: life }); }
function burst(x, y, n, cols, sp = 120, g = 200, size = 2, life = 0.8) { for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, v = sp * (0.3 + Math.random()); parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - sp * 0.3, g, life: life * (0.6 + Math.random() * 0.6), max: life, c: cols[i % cols.length], s: size }); } }
function damage(knock) {
  const p = player; if (p.inv > 0 || state === 'over') return;
  hearts--; hits++; damaged = true; p.inv = 1.5; shake = 0.35; play('hit', 0.7);
  burst(p.x + 6, p.y + 8, 10, ['#ffffff', '#9a9aa8', '#00ffff'], 90);
  if (knock) { p.vx = knock * 170; p.vy = -230; p.lock = 0.25; }
  if (hearts <= 0) { state = 'over'; overT = 0; play('lose', 0.7); setMusic(false); if (window.SheriffRewards && window.SheriffRewards.onFail) window.SheriffRewards.onFail({ reason: 'died', balls: orbs.filter(o => o.got).length, saved, time, hits }); }
}
function collectOrb(o) { o.got = true; saved++; play('orb', 0.45); burst(o.x, o.y, 12, [o.c, '#fff', '#ffe29a'], 80, 50, 2, 0.6); addText(o.x, o.y - 8, '+1', o.c, 7, 0.8); }
function stunBandit(b, d) { if (b.stun > 0.3) return; b.stun = d; play('stun', 0.5); burst(b.x, b.y - 12, 8, ['#ffe29a', '#ffffff'], 70, 0, 2, 0.5); addText(b.x, b.y - 26, 'STUNNED!', '#ffe29a', 7, 0.9); }
function freeJar(j) {
  j.freed = true; jarsFreed++; saved += 5; play('shatter', 0.7); setTimeout(() => play('cheer', 0.5), 250); shake = 0.25;
  burst(j.x, j.y - 8, 20, ['#e8f6ff', '#bfe3ff', '#ffffff'], 140, 400, 2, 0.9);
  burst(j.x, j.y - 8, 50, SUNSET, 170, 60, 3, 1.4);
  addText(j.x, j.y - 30, 'JAR FREED! +5 COLORS  (' + jarsFreed + '/3)', '#ffe29a', 8, 2);
}
const overlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

// ---------- update ----------
function updatePlay(dt) {
  time += dt; introT += dt;
  const p = player;
  if (p.inv > 0) p.inv -= dt; if (p.lock > 0) p.lock -= dt; if (p.flashCd > 0) p.flashCd -= dt;
  const dir = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
  if (p.lock <= 0) { p.vx += (dir * SPEED - p.vx) * Math.min(1, dt * (p.onGround ? 16 : 8)); if (dir) p.face = dir; }
  if (hit('jump')) p.jbuf = 0.13; else p.jbuf -= dt;
  p.coy = p.onGround ? 0.1 : p.coy - dt;
  if (p.jbuf > 0 && p.coy > 0) { p.vy = -JUMP; p.jbuf = 0; p.coy = 0; p.onGround = false; play('jump', 0.45); burst(p.x + 6, p.y + 16, 5, ['#e8c9a0', '#d9b08a'], 40, 100, 2, 0.4); }
  let g = GRAV; if (p.vy < 0 && !keys.jump) g *= 2.4; p.vy = Math.min(p.vy + g * dt, 620);
  // x
  p.x += p.vx * dt; p.x = clamp(p.x, 0, LEVEL_W - 20);
  for (const s of solids) if (overlap(p, s)) { if (p.vx > 0) p.x = s.x - p.w; else if (p.vx < 0) p.x = s.x + s.w; p.vx = 0; }
  // y
  const prevB = p.y + p.h, wasG = p.onGround, vy0 = p.vy; p.y += p.vy * dt; p.onGround = false;
  for (const s of solids) if (overlap(p, s)) { if (p.vy > 0) { p.y = s.y - p.h; p.vy = 0; p.onGround = true; } else if (p.vy < 0) { p.y = s.y + s.h; p.vy = 0; } }
  if (p.vy >= 0) for (const pl of plats) if (p.x + p.w > pl.x && p.x < pl.x + pl.w && prevB <= pl.y + 0.5 && p.y + p.h >= pl.y) { p.y = pl.y - p.h; p.vy = 0; p.onGround = true; }
  if (p.onGround && !wasG && vy0 > 250) burst(p.x + 6, p.y + 16, 6, ['#e8c9a0', '#d9b08a'], 50, 150, 2, 0.35);
  p.anim += dt * (Math.abs(p.vx) > 10 ? Math.abs(p.vx) / 14 : 0);
  if (p.y > H + 30) { p.inv = 0; damage(0); if (state !== 'over') { p.x = checkpoint.x; p.y = checkpoint.y - 4; p.vx = p.vy = 0; hat = null; addText(p.x + 6, p.y - 10, 'WHOOPS!', '#fff', 8); } }
  // flash
  if (hit('flash') && p.flashCd <= 0) {
    p.flashCd = 0.9; flashFx = 0.3; play('flash', 0.55);
    const fx = p.face > 0 ? p.x + 6 : p.x + 6 - 110, box = { x: fx, y: p.y - 34, w: 110, h: 60 };
    for (const b of bandits) if (overlap(box, { x: b.x - 5, y: b.y - 16, w: 10, h: 16 })) stunBandit(b, 3.5);
    for (const j of jars) if (!j.freed && overlap(box, { x: j.x - 7, y: j.y - 16, w: 14, h: 16 })) freeJar(j);
    burst(p.x + 6 + p.face * 14, p.y + 4, 8, ['#ffffff', '#a8d4ff'], 60, 0, 2, 0.3);
  }
  // hat
  if (hit('hat') && !hat) { hat = { x: p.x + 6, y: p.y - 2, vx: p.face * 330, t: 0, ret: false, spin: 0 }; play('toss', 0.5); }
  if (hat) {
    hat.t += dt; hat.spin += dt * 20;
    if (!hat.ret) { hat.x += hat.vx * dt; hat.vx *= Math.pow(0.12, dt); if (hat.t > 0.42) hat.ret = true; }
    else { const dx = p.x + 6 - hat.x, dy = p.y + 2 - hat.y, d = Math.hypot(dx, dy) || 1; const sp = 260 + hat.t * 200; hat.x += dx / d * sp * dt; hat.y += dy / d * sp * dt; if (d < 10) hat = null; }
    if (hat) {
      for (const o of orbs) if (!o.got && Math.hypot(o.x - hat.x, o.y - hat.y) < 11) collectOrb(o);
      const hb = { x: hat.x - 7, y: hat.y - 4, w: 14, h: 8 };
      for (const b of bandits) if (b.stun <= 0 && overlap(hb, { x: b.x - 5, y: b.y - 17, w: 10, h: 17 })) { stunBandit(b, 2.6); hat.ret = true; }
      for (const j of jars) if (!j.freed && !hat.ret && overlap(hb, { x: j.x - 7, y: j.y - 16, w: 14, h: 16 })) { hat.ret = true; play('toss', 0.3); if (!hintJar) { hintJar = true; addText(j.x, j.y - 26, 'CLINK! Try SHADES FLASH!', '#a8d4ff', 7, 1.8); } }
    }
  }
  // orbs
  for (const o of orbs) if (!o.got) { const dx = p.x + 6 - o.x, dy = p.y + 8 - o.y, d = Math.hypot(dx, dy); if (d < 10) { collectOrb(o); continue; } if (d < 22) { o.x += dx / d * 90 * dt; o.y += dy / d * 90 * dt; } if (d < 10) collectOrb(o); }
  // bandits
  for (const b of bandits) {
    b.gl -= dt; if (b.gl < 0) b.gl = 0.3 + Math.random() * 2.5;
    if (b.stun > 0) { b.stun -= dt; continue; }
    const pdx = p.x + 6 - b.x, near = Math.abs(pdx) < 110 * diff.aggro && Math.abs(p.y + 16 - b.y) < 26;
    const sp = (near ? 58 : 30) * diff.enemySpeed; if (near) b.dir = Math.sign(pdx) || b.dir;
    b.x += b.dir * sp * dt; b.anim += dt * sp / 8;
    if (b.x < b.a) { b.x = b.a; b.dir = 1; } if (b.x > b.b) { b.x = b.b; b.dir = -1; }
    const bb = { x: b.x - 5, y: b.y - 17, w: 10, h: 17 };
    if (overlap(p, bb)) {
      if (p.vy > 60 && p.y + p.h - bb.y < 9) { stunBandit(b, 3); p.vy = -280; play('jump', 0.4); }
      else damage(p.x + 6 < b.x ? -1 : 1);
    }
  }
  for (const f of flags) if (!f.on && p.x > f.x) { f.on = true; checkpoint = { x: f.x, y: GY - 16 }; play('orb', 0.4); addText(f.x, GY - 50, 'CHECKPOINT!', '#ff9ec7', 8); }
  for (const f of flags) if (f.on) f.rise = Math.min(1, f.rise + dt * 1.5);
  for (const t of tumble) { t.x += t.vx * dt; t.r += t.vx * dt / 6; t.y = GY - 7 - Math.abs(Math.sin(t.x * 0.04)) * 10; if (t.x > camX + W + 60) t.x = camX - 40 - Math.random() * 400; }
  // cheer thresholds
  const ch = saved / TOTAL, mark = Math.floor(ch * 4 + 1e-6);
  if (mark > cheerMarks) { cheerMarks = mark; play('cheer', 0.4); addText(p.x + 6, p.y - 30, ['', 'The town perks up!', 'Folks are cheering!', 'What a sunset!', 'ALL COLORS SAVED!'][mark], '#ffe29a', 9, 2); }
  // camera
  const tx = p.x - W * 0.4 + p.face * 24; camX += (tx - camX) * Math.min(1, dt * 5); camX = clamp(camX, 0, LEVEL_W - W);
  if (p.x > 6000) startShowdown();
}
function updateCommon(dt) {
  cheerD += ((saved / TOTAL) - cheerD) * Math.min(1, dt * 3);
  if (shake > 0) shake -= dt; if (flashFx > 0) flashFx -= dt;
  let n = 0; for (const q of parts) { q.vy += q.g * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.life -= dt; if (q.life > 0) parts[n++] = q; } parts.length = n;
  n = 0; for (const t of texts) { t.y -= 14 * dt; t.life -= dt; if (t.life > 0) texts[n++] = t; } texts.length = n;
}
// ---------- showdown ----------
function startShowdown() { state = 'showdown'; hat = null; sd = { ph: 'walk', t: 0, round: 0, pw: 0, wait: 0, fake: -1, react: 0, msg: '', sub: '', won: false, bossX: 6360, bossIn: 0, zap: 0, bossStun: 0, gone: 0 }; for (const b of bandits) b.stun = Math.max(b.stun, 0); }
const WINDOWS = [0.85, 0.7, 0.58];
function updateShowdown(dt) {
  time += dt; const p = player; const s = sd; s.t += dt; if (p.inv > 0) p.inv -= dt; if (s.zap > 0) s.zap -= dt; if (s.bossStun > 0) s.bossStun -= dt; if (p.dizzy > 0) p.dizzy -= dt;
  camX += (5980 - camX) * Math.min(1, dt * 3);
  p.vy = 0; p.y = GY - p.h; p.onGround = true;
  if (s.ph === 'walk') {
    const tx = 6080; p.face = 1; if (p.x < tx) { p.vx = 90; p.x = Math.min(tx, p.x + 90 * dt); p.anim += dt * 7; } else p.vx = 0;
    s.bossIn = Math.min(1, s.t / 1.2); if (s.t > 0.9 && s.t - dt <= 0.9) { burst(s.bossX, GY - 14, 30, ['#00ffff', '#ff00aa', '#9a9aa8'], 120, 0, 2, 0.6); play('stun', 0.5); }
    s.msg = 'HIGH NOON'; s.sub = 'The Glitch Gang boss blocks the road!';
    if (s.t > 2.2 && p.x >= tx) { s.ph = 'talk'; s.t = 0; }
  } else if (s.ph === 'talk') {
    s.msg = '"TH1S T0WN ST4YS GR4Y!"'; s.sub = 'Wait for the signal... then FLASH! (best of 3)';
    if (s.t > 2.8 || (s.t > 0.8 && (hit('flash') || hit('jump') || hit('start')))) newRound();
  } else if (s.ph === 'wait') {
    if (s.fake > 0 && s.t > s.fake && s.t - dt <= s.fake) { s.sub = ['...a tumbleweed rolls by...', '...a crow caws...', '...the wind howls...'][s.round % 3]; play('toss', 0.25); }
    if (hit('flash')) { roundResult(false, 'TOO EARLY!', 'Patience, Sheriff...'); }
    else if (s.t >= s.wait) { s.ph = 'draw'; s.t = 0; s.msg = 'DRAW!'; s.sub = 'FLASH NOW!'; play('signal', 0.6); }
  } else if (s.ph === 'draw') {
    if (hit('flash')) { s.react = s.t; flashFx = 0.35; play('flash', 0.6); s.pw++; s.bossStun = 1.6; burst(s.bossX, GY - 14, 14, ['#ffe29a', '#fff'], 90, 0, 2, 0.6); roundResult(true, Math.round(s.t * 1000) + ' ms!  NICE DRAW!', s.pw >= 2 ? 'The boss is dazzled!' : 'One more!'); }
    else if (s.t > WINDOWS[Math.min(s.pw, 2)] * diff.drawWindow) { roundResult(false, 'TOO SLOW!', 'The boss zaps you with static!'); s.zap = 0.6; }
  } else if (s.ph === 'result') {
    if (s.t > 1.9) {
      if (!s.won) { p.inv = 0; damage(0); if (state === 'over') return; p.dizzy = 0; }
      if (s.pw >= 2) { s.ph = 'win'; s.t = 0; play('cheer', 0.7); play('shatter', 0.5); burst(s.bossX, GY - 16, 90, SUNSET, 200, 40, 3, 1.8); }
      else newRound();
    }
  } else if (s.ph === 'win') {
    s.gone = Math.min(1, s.t / 1.2); s.msg = 'SHOWDOWN WON!'; s.sub = 'The Glitch Gang fizzles away!';
    if (Math.random() < 0.5) burst(s.bossX + (Math.random() - 0.5) * 30, GY - 20 * Math.random(), 2, SUNSET, 60, -30, 2, 1.2);
    if (s.t > 3.2) toEnd();
  }
}
// Boss duel timing is a FIXED published sequence, identical for every player and every run (no randomness decides a duel):
// round n waits DRAW_WAITS[n] seconds before DRAW; the decoy line (cosmetic only) shows when FAKE_ROLL[n] < tier fakeOut, at FAKE_AT[n] of the wait.
const DRAW_WAITS = [2.4, 3.2, 1.9, 2.8, 3.6, 2.1, 3.0, 2.5], FAKE_AT = [0.5, 0.35, 0.6, 0.45, 0.55, 0.4, 0.65, 0.5], FAKE_ROLL = [0.2, 0.7, 0.5, 0.9, 0.1, 0.6, 0.3, 0.8];
function newRound() { const s = sd; s.round++; s.ph = 'wait'; s.t = 0; const k = (s.round - 1) % DRAW_WAITS.length; s.wait = DRAW_WAITS[k]; s.fake = FAKE_ROLL[k] < diff.fakeOut ? s.wait * FAKE_AT[k] : -1; s.msg = 'READY...'; s.sub = 'Round ' + s.round + '  —  wins: ' + s.pw + '/2'; }
function roundResult(won, msg, sub) { const s = sd; s.ph = 'result'; s.t = 0; s.won = won; s.msg = msg; s.sub = sub; if (!won) { play('lose', 0.5); player.dizzy = 1.9; shake = 0.3; } }
function toEnd() {
  state = 'end'; endT = 0;
  endStats = { saved, total: TOTAL, jars: jarsFreed, time, damaged, stars: [saved >= TOTAL, !damaged, time <= 180], completed: true, bossDefeated: !!(sd && sd.pw >= 2), hits, hearts, maxHearts, balls: orbs.filter(o => o.got).length, ballsTotal: ORB_POS.length };
  if (window.SheriffRewards) window.SheriffRewards.onEnd(endStats);
}
// ---------- drawing ----------
function txt(s, x, y, sz = 8, col = '#fff', al = 'center', sh = '#1b1424') {
  ctx.font = 'bold ' + sz + 'px "Courier New", Courier, monospace'; ctx.textAlign = al; ctx.textBaseline = 'middle';
  if (sh) { ctx.fillStyle = sh; ctx.fillText(s, x + 1, y + 1); }
  ctx.fillStyle = col; ctx.fillText(s, x, y);
}
const SKYG = { k: -1 };
function drawSky(c, staticA) {
  const ck = Math.round(clamp(c, 0, 1) * 255);
  if (SKYG.k !== ck) { const g = ctx.createLinearGradient(0, 0, 0, GY);
    g.addColorStop(0, mix('#5d5d66', '#ff8fc0', c)); g.addColorStop(0.45, mix('#7c7c85', '#ffb7c9', c)); g.addColorStop(0.8, mix('#9a9aa2', '#ffcf9e', c)); g.addColorStop(1, mix('#a8a8ae', '#ffe6a3', c));
    const y0 = 118 - c * 18, sg = ctx.createLinearGradient(0, y0 - 34, 0, y0 + 34); sg.addColorStop(0, mix('#d0d0d4', '#ffe66e', c)); sg.addColorStop(1, mix('#9a9aa0', '#ff5f8f', c));
    SKYG.k = ck; SKYG.g = g; SKYG.sg = sg; }
  ctx.fillStyle = SKYG.g; ctx.fillRect(0, 0, W, H);
  // sun
  const sx = W * 0.62 - camX * 0.02, sy = 118 - c * 18, r = 34;
  ctx.save(); ctx.globalAlpha = 0.25 + c * 0.35; ctx.fillStyle = mix('#c8c8cc', '#fff3b0', c); ctx.beginPath(); ctx.arc(sx, sy, r + 10, 0, 7); ctx.fill(); ctx.restore();
  ctx.fillStyle = SKYG.sg; ctx.beginPath(); ctx.arc(sx, sy, r, 0, 7); ctx.fill();
  ctx.fillStyle = mix('#a8a8ae', '#ffc3a0', c); for (let i = 0; i < 5; i++) ctx.fillRect(sx - r, sy + 6 + i * 6, r * 2, 1 + i * 0.6);
  // birds/clouds
  ctx.fillStyle = mix('#b4b4ba', '#ffe0ef', c);
  for (let i = 0; i < 6; i++) { const cx = ((i * 190 - camX * 0.08 + T * 4) % (W + 160) + W + 160) % (W + 160) - 80, cy = 30 + hash(i) * 50; ctx.fillRect(cx, cy, 46, 5); ctx.fillRect(cx + 8, cy - 4, 26, 4); ctx.fillRect(cx + 14, cy - 7, 12, 3); }
  // mesas
  ctx.fillStyle = mix('#77727e', '#c46ea6', c);
  const o1 = camX * 0.15; for (let x = 0; x < W + 8; x += 4) { const i = Math.floor((x + o1) / 8) % MESA.length; ctx.fillRect(x, MESA[i] + 20, 4, GY); }
  ctx.fillStyle = mix('#68646f', '#9d4f8f', c);
  const o2 = camX * 0.3; for (let x = 0; x < W + 8; x += 4) { const i = Math.floor((x + o2) / 8 + 120) % MESA.length; ctx.fillRect(x, MESA[i] + 44, 4, GY); }
  // far town silhouettes
  ctx.fillStyle = mix('#5a5662', '#7a3a6e', c);
  let tx = -((camX * 0.5) % 2400);
  for (let k = 0; tx < W; k++) { const b = TOWN[k % TOWN.length]; ctx.fillRect(tx, GY - 18 - b.h, b.w, b.h + 20); ctx.fillRect(tx - 1, GY - 20 - b.h, b.w + 2, 3); if (b.tower) { ctx.fillRect(tx + b.w / 2 - 6, GY - 54 - b.h, 12, 34); ctx.fillRect(tx + b.w / 2 - 9, GY - 60 - b.h, 18, 8); } tx += b.w + b.gap; }
  if (staticA > 0.01) { ctx.save(); ctx.globalAlpha = staticA; ctx.drawImage(NOISE[(T * 20 | 0) % 4], 0, 0, W, H); ctx.restore(); }
}
function drawBuilding(b, c) {
  const x = Math.round(b.x - camX), top = b.top, w = b.w;
  if (x > W + 10 || x + w < -10) return;
  ctx.fillStyle = b.col; ctx.fillRect(x, top, w, GY - top);
  ctx.fillStyle = 'rgba(0,0,0,.09)'; for (let yy = top + 6; yy < GY; yy += 4) ctx.fillRect(x, yy, w, 1);
  ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(x, top, 2, GY - top);
  ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(x + w - 3, top, 3, GY - top);
  ctx.fillStyle = shade(b.col, -0.35); ctx.fillRect(x - 3, top, w + 6, 4);
  ctx.fillStyle = '#2a1a22'; ctx.fillRect(x - 3, top + 4, w + 6, 1);
  // sign
  const sw = Math.min(w - 8, b.name.length * 5 + 10);
  ctx.fillStyle = '#2a1a22'; ctx.fillRect(x + (w - sw) / 2 - 1, top + 8, sw + 2, 12);
  ctx.fillStyle = '#f3e1c0'; ctx.fillRect(x + (w - sw) / 2, top + 9, sw, 10);
  txt(b.name, x + w / 2, top + 14.5, 7, '#7d1f30', 'center', null);
  // windows
  let wi = 0;
  for (let yy = top + 26; yy < GY - 40; yy += 22) for (let xx = x + 10; xx < x + w - 16; xx += 22) {
    wi++; const lit = hash(b.x + wi * 3) < c * 1.1;
    ctx.fillStyle = '#2a1a22'; ctx.fillRect(xx - 1, yy - 1, 12, 14);
    ctx.fillStyle = lit ? '#ffe29a' : '#4a4256'; ctx.fillRect(xx, yy, 10, 12);
    ctx.fillStyle = lit ? '#ffb347' : '#5d5468'; ctx.fillRect(xx + 4, yy, 2, 12); ctx.fillRect(xx, yy + 5, 10, 2);
    if (lit && hash(b.x + wi) > 0.55) { ctx.fillStyle = '#4b4b58'; ctx.fillRect(xx + 1, yy + 6, 3, 6); ctx.fillRect(xx + 1, yy + 4, 3, 2); }
  }
  // door
  const dx = x + w / 2 - 9; ctx.fillStyle = '#2a1a22'; ctx.fillRect(dx - 1, GY - 27, 20, 27); ctx.fillStyle = '#3d2630'; ctx.fillRect(dx, GY - 26, 18, 26);
  ctx.fillStyle = shade(b.col, -0.2); ctx.fillRect(dx, GY - 20, 8, 12); ctx.fillRect(dx + 10, GY - 20, 8, 12);
  if (b.aw) { // awning
    const ax = x - 6, aw = w + 12;
    ctx.fillStyle = '#5a3a2a'; ctx.fillRect(ax + 2, 198, 2, GY - 198); ctx.fillRect(ax + aw - 4, 198, 2, GY - 198);
    for (let i = 0; i < aw; i += 8) { ctx.fillStyle = (i / 8) % 2 ? '#fff2f6' : mix('#9a9aa2', '#ff7fae', 0.4 + c * 0.6); ctx.fillRect(ax + i, 197, Math.min(8, aw - i), 6); ctx.beginPath(); ctx.moveTo(ax + i, 203); ctx.lineTo(ax + i + 4, 206); ctx.lineTo(ax + i + 8, 203); ctx.fill(); }
    ctx.fillStyle = '#2a1a22'; ctx.fillRect(ax, 196, aw, 1);
  }
}
function drawWorld() {
  const c = cheerD;
  drawSky(c, (1 - c) * 0.14);
  ctx.save();
  if (shake > 0) ctx.translate((Math.random() - 0.5) * 6 * shake / 0.35, (Math.random() - 0.5) * 6 * shake / 0.35);
  // bunting
  if (c > 0.05) { ctx.globalAlpha = Math.min(1, c * 1.5); for (let i = 0; i < BLD.length - 1; i++) { const a = BLD[i], b = BLD[i + 1]; const x1 = a.x + a.w - camX, x2 = b.x - camX; if (x2 < -20 || x1 > W + 20 || x2 - x1 > 200) continue; const y1 = a.top + 6, y2 = b.top + 6; for (let k = 0; k <= 10; k++) { const t = k / 10, xx = lerp(x1, x2, t), yy = lerp(y1, y2, t) + Math.sin(t * Math.PI) * 12; ctx.fillStyle = SUNSET[(k + i) % SUNSET.length]; ctx.beginPath(); ctx.moveTo(xx - 3, yy); ctx.lineTo(xx + 3, yy); ctx.lineTo(xx, yy + 6); ctx.fill(); } } ctx.globalAlpha = 1; }
  for (const b of BLD) drawBuilding(b, c);
  // water tower
  { const x = 4410 - camX; if (x > -80 && x < W + 20) { ctx.fillStyle = '#5a3a2a'; ctx.fillRect(x + 6, 140, 3, GY - 140); ctx.fillRect(x + 47, 140, 3, GY - 140); ctx.fillRect(x + 26, 140, 3, GY - 140); for (let yy = 150; yy < GY; yy += 22) ctx.fillRect(x + 6, yy, 44, 2); ctx.fillStyle = '#8a5a3a'; ctx.fillRect(x, 125, 56, 18); ctx.fillStyle = '#6a4028'; for (let i = 0; i < 56; i += 7) ctx.fillRect(x + i, 125, 1, 18); ctx.fillStyle = '#2a1a22'; ctx.fillRect(x, 124, 56, 2); ctx.fillRect(x, 131, 56, 1); ctx.fillRect(x, 138, 56, 1); txt('GULCH', x + 28, 134, 6, '#f3e1c0', 'center', null); } }
  // planks
  for (const pl of plats) if (pl.k === 'plank' && pl.x !== 4410) { const x = pl.x - camX; if (x > W || x + pl.w < 0) continue; ctx.fillStyle = '#2a1a22'; ctx.fillRect(x - 1, pl.y - 1, pl.w + 2, 7); ctx.fillStyle = '#a8784a'; ctx.fillRect(x, pl.y, pl.w, 5); ctx.fillStyle = '#c9965e'; ctx.fillRect(x, pl.y, pl.w, 1); ctx.fillStyle = '#5a3a2a'; ctx.fillRect(x + 4, pl.y + 5, 2, 6); ctx.fillRect(x + pl.w - 6, pl.y + 5, 2, 6); }
  // signs
  for (const [sx, lines] of SIGNS) { const x = sx - camX; if (x < -80 || x > W + 10) continue; ctx.fillStyle = '#5a3a2a'; ctx.fillRect(x + 30, GY - 22, 3, 22); ctx.fillStyle = '#2a1a22'; ctx.fillRect(x - 1, GY - 45, 66, 26); ctx.fillStyle = '#c9965e'; ctx.fillRect(x, GY - 44, 64, 24); ctx.fillStyle = '#a8784a'; ctx.fillRect(x, GY - 33, 64, 1); txt(lines[0], x + 32, GY - 38, 6, '#2a1a22', 'center', null); txt(lines[1], x + 32, GY - 27, 6, '#7d1f30', 'center', null); }
  // flags
  for (const f of flags) { const x = f.x - camX; if (x < -20 || x > W + 20) continue; ctx.fillStyle = '#3d2630'; ctx.fillRect(x, GY - 40, 2, 40); const fy = GY - 14 - f.rise * 24; ctx.fillStyle = f.on ? '#ff4f9e' : '#7a7a85'; ctx.beginPath(); ctx.moveTo(x + 2, fy); ctx.lineTo(x + 16, fy + 4 + Math.sin(T * 6) * 1.5); ctx.lineTo(x + 2, fy + 9); ctx.fill(); if (f.on) { ctx.fillStyle = '#ffd23f'; ctx.fillRect(x + 6, fy + 3, 3, 3); } }
  // ground
  for (const [a, b] of GROUND) { const x = a - camX, w = b - a; if (x > W || x + w < 0) continue; ctx.fillStyle = '#b97e52'; ctx.fillRect(x, GY, w, H - GY); ctx.fillStyle = '#e0a878'; ctx.fillRect(x, GY, w, 3); ctx.fillStyle = '#2a1a22'; ctx.fillRect(x, GY + 3, w, 1); ctx.fillStyle = '#9d6640'; for (let i = Math.max(a, Math.floor(camX / 12) * 12); i < Math.min(b, camX + W); i += 12) { const hh = hash(i); ctx.fillRect(i - camX + hh * 8, GY + 8 + hh * 26, 3, 2); if (hh > 0.7) ctx.fillRect(i - camX, GY + 20 + hh * 10, 5, 2); } ctx.fillStyle = '#2a1a22'; ctx.fillRect(x, GY, 1, H); ctx.fillRect(x + w - 1, GY, 1, H); }
  // crates
  for (const s of solids) if (s.crate) { const x = s.x - camX; if (x < -20 || x > W) continue; ctx.fillStyle = '#2a1a22'; ctx.fillRect(x, s.y, 16, 16); ctx.fillStyle = '#b5793f'; ctx.fillRect(x + 1, s.y + 1, 14, 14); ctx.fillStyle = '#8a5a2e'; ctx.fillRect(x + 1, s.y + 1, 14, 2); ctx.fillRect(x + 1, s.y + 13, 14, 2); ctx.save(); ctx.translate(x + 8, s.y + 8); ctx.rotate(Math.PI / 4); ctx.fillRect(-1, -9, 2, 18); ctx.restore(); }
  // tumbleweeds
  for (const t of tumble) { const x = t.x - camX; if (x < -20 || x > W + 20) continue; ctx.save(); ctx.translate(x, t.y); ctx.rotate(t.r); ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 1.2; for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.arc(0, 0, 6 - k, k, k + 4.5); ctx.stroke(); } ctx.restore(); }
  // bandits (glitchy)
  for (const b of bandits) drawBandit(b);
  if (state === 'showdown' || (state === 'end' && false)) drawBoss();
  // desaturate the world by lack of cheer
  if (c < 0.995) { ctx.globalCompositeOperation = 'saturation'; ctx.globalAlpha = (1 - c) * 0.82; ctx.fillStyle = '#808080'; ctx.fillRect(-10, -10, W + 20, H + 20); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; }
  // jars & orbs (always vivid)
  for (const j of jars) drawJar(j);
  for (const o of orbs) if (!o.got) { const x = o.x - camX, y = o.y + Math.sin(T * 3 + o.ph) * 2; if (x < -10 || x > W + 10) continue; ctx.globalAlpha = 0.35 + 0.15 * Math.sin(T * 5 + o.ph); ctx.fillStyle = o.c; ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fill(); ctx.globalAlpha = 1; ctx.fillStyle = '#2a1a22'; ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 7); ctx.fill(); ctx.fillStyle = o.c; ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillRect(x - 2, y - 2, 2, 2); }
  drawPlayer();
  if (hat) { ctx.save(); ctx.translate(hat.x - camX, hat.y); ctx.scale(Math.cos(hat.spin), 1); ctx.drawImage(HAT, -8, -4); ctx.restore(); }
  // flash cone
  if (flashFx > 0 && state === 'play') { const p = player, ox = p.x + 6 + p.face * 9 - camX, oy = p.y - 1; const a = flashFx / 0.3; const gg = ctx.createRadialGradient(ox, oy, 2, ox, oy, 110); gg.addColorStop(0, 'rgba(255,255,255,' + (0.9 * a) + ')'); gg.addColorStop(1, 'rgba(168,212,255,0)'); ctx.fillStyle = gg; ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ox + p.face * 115, oy - 40); ctx.lineTo(ox + p.face * 115, oy + 30); ctx.closePath(); ctx.fill(); }
  for (const q of parts) { ctx.globalAlpha = clamp(q.life / q.max * 1.5, 0, 1); ctx.fillStyle = q.c; ctx.fillRect(q.x - camX - q.s / 2, q.y - q.s / 2, q.s, q.s); } ctx.globalAlpha = 1;
  for (const t of texts) { ctx.globalAlpha = clamp(t.life / t.max * 2, 0, 1); txt(t.s, t.x - camX, t.y, t.sz, t.c); } ctx.globalAlpha = 1;
  ctx.restore();
  if (flashFx > 0) { ctx.fillStyle = 'rgba(255,255,255,' + (flashFx * 1.1) + ')'; ctx.fillRect(0, 0, W, H); }
}
function drawGlitchImg(img, x, y, sc, inten, stunned) {
  const w = img.width * sc, h = img.height * sc, gh = ghost(img);
  if (stunned) { ctx.drawImage(gh[2], x, y, w, h); return; }
  if (Math.random() < inten) { ctx.globalAlpha = 0.55; ctx.drawImage(gh[0], x - 2 * sc, y, w, h); ctx.drawImage(gh[1], x + 2 * sc, y, w, h); ctx.globalAlpha = 1; }
  if (Math.random() < inten * 0.7) { for (let r = 0; r < img.height; r += 3) { const off = Math.random() < 0.4 ? (Math.random() - 0.5) * 6 * sc : 0; ctx.drawImage(img, 0, r, img.width, Math.min(3, img.height - r), x + off, y + r * sc, w, Math.min(3, img.height - r) * sc); } }
  else ctx.drawImage(img, x, y, w, h);
}
function drawBandit(b) {
  const x = Math.round(b.x - camX); if (x < -30 || x > W + 30) return;
  const img = BAN[Math.floor(b.anim) % 2], st = b.stun > 0;
  const inten = b.gl < 0.25 ? 0.9 : 0.06;
  drawGlitchImg(img, x - 8, b.y - 18 + (st ? 0 : Math.abs(Math.sin(b.anim * Math.PI)) * -1), 1, inten, st);
  if (st) { for (let k = 0; k < 3; k++) { const a = T * 6 + k * 2.1; ctx.fillStyle = '#ffd23f'; ctx.fillRect(x + Math.cos(a) * 8 - 1, b.y - 22 + Math.sin(a) * 2, 3, 3); } if (b.stun < 0.8 && (T * 10 | 0) % 2) { ctx.globalAlpha = 0.4; ctx.fillStyle = '#fff'; ctx.fillRect(x - 8, b.y - 18, 16, 18); ctx.globalAlpha = 1; } }
}
function drawBoss() {
  const s = sd; if (!s) return; const x = s.bossX - camX; const sc = 1.6; const img = BOSS[0];
  if (s.bossIn <= 0) return;
  ctx.save(); ctx.globalAlpha = s.bossIn * (1 - s.gone);
  const shift = s.ph === 'win' ? (Math.random() - 0.5) * 10 * s.gone : 0;
  drawGlitchImg(img, x - 8 * sc + shift, GY - 18 * sc, sc, s.bossStun > 0 ? 0 : (s.ph === 'draw' ? 1 : 0.25), s.bossStun > 0 && s.ph !== 'win');
  ctx.restore();
  if (s.bossStun > 0) for (let k = 0; k < 4; k++) { const a = T * 6 + k * 1.6; ctx.fillStyle = '#ffd23f'; ctx.fillRect(x + Math.cos(a) * 12 - 1, GY - 34 + Math.sin(a) * 3, 3, 3); }
}
const SUNRGB = SUNSET.map(hex), JARC = [];
function jarSwirl(ji) {
  let J = JARC[ji]; if (!J) { const c = document.createElement('canvas'); c.width = 14; c.height = 15; const x = c.getContext('2d'); J = JARC[ji] = { c, x, d: x.createImageData(14, 15), t: -1 }; }
  if (J.t !== T) { J.t = T; const d = J.d.data; for (let k = 0; k < 15; k++) { const ck = Math.cos(k * 0.3 - T * 2); for (let i = 0; i < 14; i++) { const v = Math.sin(i * 0.5 + k * 0.4 + T * 3 + ji) + ck, rgb = SUNRGB[Math.abs(Math.floor(v * 2 + 7)) % 7], o = (k * 14 + i) * 4; d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2]; d[o + 3] = 255; } } J.x.putImageData(J.d, 0, 0); }
  return J.c;
}
function drawJar(j) {
  const x = Math.round(j.x - camX), y = j.y; if (x < -20 || x > W + 20 || j.freed) return;
  const p = player, near = Math.abs(p.x - j.x) < 120 && Math.abs(p.y + 16 - y) < 60;
  ctx.globalAlpha = 0.3 + 0.2 * Math.sin(T * 4); ctx.fillStyle = '#ffd6ea'; ctx.beginPath(); ctx.arc(x, y - 9, 13, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
  ctx.fillStyle = '#2a1a22'; ctx.fillRect(x - 8, y - 18, 16, 18); ctx.fillRect(x - 5, y - 22, 10, 5);
  ctx.fillStyle = '#c9965e'; ctx.fillRect(x - 4, y - 21, 8, 3);
  ctx.drawImage(jarSwirl(j.i), x - 7, y - 17);
  ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fillRect(x - 6, y - 16, 2, 10);
  ctx.fillStyle = 'rgba(80,80,90,.75)'; for (let i = -6; i <= 6; i += 4) ctx.fillRect(x + i + ((T * 30 | 0) % 7 === 0 ? 1 : 0), y - 18, 1, 18);
  if (near && (T * 3 | 0) % 2) txt('FLASH!', x, y - 30, 7, '#ffe29a');
}
function drawPlayer() {
  const p = player; if (!p) return;
  if (p.inv > 0 && (T * 16 | 0) % 2 && state !== 'end') return;
  let k = 'idle';
  if (!p.onGround) k = 'jump'; else if (Math.abs(p.vx) > 15) k = ['r1', 'idle', 'r2', 'idle'][Math.floor(p.anim) % 4];
  const set = hat ? DOGNH : DOG;
  const bob = k === 'idle' && p.onGround ? (Math.sin(T * 4) > 0.6 ? 1 : 0) : 0;
  const x = Math.round(p.x - 6 - camX), y = Math.round(p.y - 5 + bob);
  ctx.save();
  if (p.face < 0) { ctx.translate(x + 24, y); ctx.scale(-1, 1); } else ctx.translate(x, y);
  ctx.drawImage(set[k], 0, 0);
  if (p.flashCd > 0.75) { ctx.globalAlpha = 0.8; ctx.fillStyle = '#ffffff'; ctx.fillRect(15, 8, 8, 2); ctx.globalAlpha = 1; }
  ctx.restore();
  if (p.dizzy > 0) for (let i = 0; i < 3; i++) { const a = T * 7 + i * 2.1; ctx.fillStyle = i % 2 ? '#00ffff' : '#ff00aa'; ctx.fillRect(x + 12 + Math.cos(a) * 9, y - 2 + Math.sin(a) * 2, 2, 2); }
}
function drawHUD() {
  ctx.fillStyle = 'rgba(27,20,36,.55)'; ctx.fillRect(4, 4, 150, 30); ctx.fillRect(W / 2 - 78, 4, 156, 22); ctx.fillRect(W - 92, 4, 88, 30);
  for (let i = 0; i < maxHearts; i++) ctx.drawImage(i < hearts ? HEART : HEART0, 8 + i * 11, 8, 7 * 1.3, 6 * 1.3);
  // colors
  ctx.fillStyle = SUNSET[(T * 4 | 0) % SUNSET.length]; ctx.beginPath(); ctx.arc(48, 12, 4, 0, 7); ctx.fill();
  txt(saved + '/' + TOTAL, 56, 12.5, 8, '#fff', 'left');
  for (let i = 0; i < 3; i++) { const fx = 10 + i * 13; ctx.fillStyle = '#2a1a22'; ctx.fillRect(fx, 21, 9, 10); ctx.fillStyle = jarsFreed > i ? SUNSET[(i * 2 + (T * 3 | 0)) % 7] : '#5a5068'; ctx.fillRect(fx + 1, 22, 7, 8); }
  txt('JARS', 50, 26.5, 7, '#ffd6ea', 'left');
  // cheer
  txt('CHEER', W / 2 - 52, 15, 7, '#ffe29a');
  const bx = W / 2 - 34, bw = 106; ctx.fillStyle = '#2a1a22'; ctx.fillRect(bx - 1, 9, bw + 2, 12); ctx.fillStyle = '#4a4256'; ctx.fillRect(bx, 10, bw, 10);
  const g = ctx.createLinearGradient(bx, 0, bx + bw, 0); g.addColorStop(0, '#c86bff'); g.addColorStop(0.35, '#ff4f9e'); g.addColorStop(0.7, '#ff7a59'); g.addColorStop(1, '#ffd23f');
  ctx.fillStyle = g; ctx.fillRect(bx, 10, bw * cheerD, 10); ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(bx, 10, bw * cheerD, 2);
  for (let i = 1; i < 4; i++) { ctx.fillStyle = '#2a1a22'; ctx.fillRect(bx + bw * i / 4, 10, 1, 10); }
  txt(Math.round(cheerD * 100) + '%', bx + bw / 2, 15.5, 7, '#fff');
  if (diff.name) txt(String(diff.name).toUpperCase() + ' TIER  x' + diff.mult, W / 2, 31, 6, '#ffd23f');
  // time + abilities
  txt(fmtT(time), W - 48, 12.5, 8, time <= 180 ? '#fff' : '#ffb0b0', 'center');
  const fr = player.flashCd > 0 ? 1 - player.flashCd / 0.9 : 1;
  ctx.fillStyle = fr >= 1 ? '#2f6bff' : '#3a3a55'; ctx.fillRect(W - 86, 21, 14, 7); ctx.fillStyle = '#a8d4ff'; ctx.fillRect(W - 86, 21, 14 * fr, 2);
  txt('FLASH', W - 64, 25, 6, fr >= 1 ? '#a8d4ff' : '#777', 'left');
  ctx.globalAlpha = hat ? 0.3 : 1; ctx.drawImage(HAT, W - 36, 19, 14, 7); ctx.globalAlpha = 1;
  txt('HAT', W - 18, 25, 6, hat ? '#777' : '#ffb0c0', 'center');
  if (!isTouch) txt('P: pause', W - 48, 40, 6, 'rgba(255,255,255,.6)', 'center', null);
}
function drawShowdownUI() {
  const s = sd; const bar = 26;
  ctx.fillStyle = '#0d0a12'; ctx.fillRect(0, 0, W, bar); ctx.fillRect(0, H - bar, W, bar);
  let col = '#ffe29a', sz = 16;
  if (s.ph === 'draw') { col = (T * 12 | 0) % 2 ? '#ffffff' : '#ff4f9e'; sz = 30; const px = player.x + 6 - camX, bx = s.bossX - camX; for (const xx of [px, bx]) { ctx.fillStyle = '#ffd23f'; ctx.fillRect(xx - 3, GY - 70, 6, 16); ctx.fillRect(xx - 3, GY - 50, 6, 5); } }
  if (s.ph === 'wait') sz = 14;
  txt(s.msg, W / 2, 62, sz, col, 'center', '#7d1f30');
  txt(s.sub, W / 2, 86, 8, '#fff');
  for (let i = 0; i < 2; i++) { ctx.fillStyle = i < s.pw ? '#ffd23f' : '#4a4256'; ctx.beginPath(); ctx.arc(W / 2 - 8 + i * 16, 13, 5, 0, 7); ctx.fill(); }
  txt('DUEL', W / 2 - 40, 13, 7, '#ffd6ea'); for (let i = 0; i < maxHearts; i++) ctx.drawImage(i < hearts ? HEART : HEART0, W / 2 + 26 + i * 10, 10);
  if (s.zap > 0) { for (let i = 0; i < 8; i++) { ctx.fillStyle = i % 2 ? 'rgba(0,255,255,.35)' : 'rgba(255,0,170,.35)'; ctx.fillRect(0, Math.random() * H, W, 2 + Math.random() * 8); } }
  if (s.ph === 'talk' || s.ph === 'wait') txt(isTouch ? 'Tap FLASH on the signal' : 'Press X (FLASH) on the signal', W / 2, H - 13, 7, '#a8d4ff');
}
function star(x, y, r, fill) { ctx.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } ctx.closePath(); ctx.fillStyle = '#2a1a22'; ctx.save(); ctx.translate(1.5, 1.5); ctx.fill(); ctx.restore(); ctx.fillStyle = fill; ctx.fill(); }
function drawEnd() {
  const e = endStats, frac = e.saved / e.total, fr = Math.min(1, endT / 3) * frac;
  const sc = camX; camX = (T * 30) % 2400; drawSky(fr, (1 - fr) * 0.3); camX = sc;
  ctx.fillStyle = mix('#3a3640', '#5a2350', fr); ctx.fillRect(0, GY - 6, W, H);
  // town silhouette front
  ctx.fillStyle = mix('#2c2a33', '#3d1838', fr); let x = 0; for (let i = 0; x < W; i++) { const b = TOWN[i + 20]; ctx.fillRect(x, GY - 10 - b.h * 0.7, b.w, b.h); x += b.w + 2; }
  const bob = Math.sin(T * 4) > 0 ? 0 : 2;
  ctx.drawImage(DOG.idle, 30, GY - 84 - bob, 24 * 4, 21 * 4);
  ctx.fillStyle = 'rgba(27,20,36,.72)'; ctx.fillRect(170, 26, 296, 214); ctx.fillStyle = '#ff9ec7'; ctx.fillRect(170, 26, 296, 2); ctx.fillRect(170, 238, 296, 2);
  txt('PIXEL GULCH SAVED!', 318, 46, 15, '#ffe29a', 'center', '#7d1f30');
  txt('The Glitch Gang fizzled out!', 318, 64, 7, '#ffd6ea');
  const lines = [['Colors saved', e.saved + ' / ' + e.total], ['Jars freed', e.jars + ' / 3'], ['Time', fmtT(e.time)], ['Damage taken', e.damaged ? (e.hearts != null && e.maxHearts ? e.hearts + ' / ' + e.maxHearts + ' hearts left' : 'yes') : 'none!']];
  lines.forEach((l, i) => { if (endT > 0.4 + i * 0.25) { txt(l[0], 196, 86 + i * 15, 8, '#fff', 'left'); txt(l[1], 440, 86 + i * 15, 8, '#ffe29a', 'right'); } });
  const labels = ['ALL COLORS', 'NO DAMAGE', 'UNDER 3:00'];
  for (let i = 0; i < 3; i++) { const t0 = 2 + i * 0.5; const on = endT > t0; const pop = on ? Math.min(1, (endT - t0) * 5) : 0; const sz = 14 * (on ? (1 + 0.3 * Math.sin(Math.min(1, pop) * Math.PI)) : 1); const sx = 238 + i * 80; star(sx, 172, sz, on && e.stars[i] ? '#ffd23f' : '#4a4256'); txt(labels[i], sx, 194, 6, on && e.stars[i] ? '#ffe29a' : '#8a8098'); }
  const n = e.stars.filter(Boolean).length;
  if (endT > 3.6) txt(n === 3 ? 'LEGENDARY SHERIFF!' : n === 2 ? 'Mighty fine work, Sheriff!' : 'Good job! Try for 3 stars!', 318, 212, 8, '#ff9ec7');
  if (endT > 2.5 && (T * 2 | 0) % 2) txt(isTouch ? 'TAP TO PLAY AGAIN' : 'ENTER — PLAY AGAIN', 318, 228, 8, '#fff');
}
function drawTitle() {
  ctx.fillStyle = '#1b1424'; ctx.fillRect(0, 0, W, H);
  if (imgTitle.complete && imgTitle.naturalWidth) { const r = Math.max(W / imgTitle.naturalWidth, H / imgTitle.naturalHeight); const w = imgTitle.naturalWidth * r, h = imgTitle.naturalHeight * r; ctx.imageSmoothingEnabled = true; ctx.drawImage(imgTitle, (W - w) / 2, (H - h) / 2, w, h); ctx.imageSmoothingEnabled = false; }
  const g = ctx.createLinearGradient(0, H - 90, 0, H); g.addColorStop(0, 'rgba(27,20,36,0)'); g.addColorStop(1, 'rgba(27,20,36,.92)'); ctx.fillStyle = g; ctx.fillRect(0, H - 90, W, 90);
  ctx.fillStyle = 'rgba(27,20,36,.6)'; ctx.fillRect(0, 0, W, 22);
  txt('LEVEL 1: PIXEL GULCH', W / 2, 11, 9, '#ffe29a');
  if ((T * 2 | 0) % 2 === 0) txt(isTouch ? 'TAP TO START' : 'PRESS ENTER TO START', W / 2, H - 42, 13, '#fff', 'center', '#7d1f30');
  txt(isTouch ? 'Buttons: ◀ ▶ move · JUMP · FLASH stuns · HAT grabs orbs' : '←→ move · SPACE jump · X shades flash · C hat toss · P pause · M mute', W / 2, H - 20, 7, '#ffd6ea');
  txt('Save the sunset colors · free 3 jars · win the High Noon duel', W / 2, H - 9, 6, '#a8d4ff');
  // walking pup
  const px = ((T * 50) % (W + 60)) - 30; ctx.drawImage(DOG[['r1', 'idle', 'r2', 'idle'][(T * 10 | 0) % 4]], px, H - 74);
}
function draw() {
  ctx.setTransform(S, 0, 0, S, 0, 0); ctx.imageSmoothingEnabled = false;
  if (state === 'title') return drawTitle();
  if (state === 'end') return drawEnd();
  drawWorld();
  if (state === 'play' || state === 'over') {
    drawHUD();
    if (introT < 3.5 && state === 'play') { const a = clamp(Math.min(introT, 3.5 - introT) * 2, 0, 1); ctx.globalAlpha = a; ctx.fillStyle = 'rgba(27,20,36,.6)'; ctx.fillRect(0, 96, W, 50); txt('LEVEL 1 · PIXEL GULCH', W / 2, 112, 16, '#ffe29a', 'center', '#7d1f30'); txt('The Glitch Gang drained the sunset. Bring the colors back!', W / 2, 133, 7, '#fff'); ctx.globalAlpha = 1; }
  }
  if (state === 'showdown') drawShowdownUI();
  if (state === 'over') { ctx.fillStyle = 'rgba(27,20,36,.75)'; ctx.fillRect(0, 0, W, H); txt('THE TOWN STAYS GRAY...', W / 2, 110, 18, '#bbb', 'center', '#000'); txt('Sheriff Pixel needs a nap. Dust off and try again!', W / 2, 136, 8, '#ffd6ea'); if ((T * 2 | 0) % 2) txt(isTouch ? 'TAP TO RETRY' : 'ENTER / R — RETRY', W / 2, 165, 10, '#fff'); }
}
// ---------- loop ----------
let last = -1, acc = 0; const STEP = 1 / 60;
function step(dt) {
  T += dt;
  if (hit('mute')) setMute(!muted);
  if (state === 'title') { if (hit('start') || hit('jump')) startGame(); return; }
  if (state === 'play' || state === 'showdown') {
    if (hit('pause')) setPaused(!paused);
    if (hit('restart')) { startGame(); return; }
    if (paused) return;
    if (state === 'play') updatePlay(dt); else updateShowdown(dt);
    updateCommon(dt);
    return;
  }
  if (state === 'end') { endT += dt; updateCommon(dt); const t0 = [2, 2.5, 3]; t0.forEach((t, i) => { if (endT >= t && endT - dt < t && endStats.stars[i]) play('orb', 0.6); }); if (endT >= 2 && endT - dt < 2) play('cheer', 0.5); if (endT > 2.5 && (hit('start') || hit('jump'))) startGame(); return; }
  if (state === 'over') { overT += dt; updateCommon(dt); if (overT > 1 && (hit('start') || hit('jump') || hit('restart'))) { startGame(); } }
}
function frame(now) {
  requestAnimationFrame(frame);
  const dt = last < 0 ? STEP : clamp((now - last) / 1000, 0, 0.1); last = now; acc += dt; let n = 0;
  while (acc >= STEP - 0.002) { step(STEP); acc -= STEP; n++; }
  if (!n) return;
  for (const k in pressed) pressed[k] = false;
  draw();
}
requestAnimationFrame(frame);
// Production API: only what the pay-to-play client needs (start a paid run, stop a forfeited one, read the state).
window.SheriffGame = Object.freeze({ get state() { return state; }, startGame() { startGame(); }, snapshot() { return { balls: orbs ? orbs.filter(o => o.got).length : 0, saved: orbs ? saved : 0, time, hits }; }, stop() { state = 'title'; setPaused(false); setMusic(false); } });
/*@DEBUG_HOOKS_START: local test builds only (SHERIFF_DEBUG=1). scripts/strip_debug.py removes this block from every published build. */
window.__game = { get state() { return state; }, get paused() { return paused; }, get musicOn() { return AC ? !!musicSrc : !!music && !music.paused; }, get audio() { return AC ? 'webaudio:' + AC.state : snd ? 'html' : 'none'; }, get player() { return player; }, get saved() { return saved; }, get hearts() { return hearts; }, get jars() { return jarsFreed; }, get sd() { return sd; }, get diff() { return diff; }, startGame, press, release,
  debugWarp(x) { player.x = x; player.y = GY - 40; camX = clamp(x - 200, 0, LEVEL_W - W); }, stop() { state = 'title'; setPaused(false); setMusic(false); }, debugFinish() { toEnd(); }, debugBeatBoss() { startShowdown(); sd.pw = 2; sd.ph = 'win'; toEnd(); }, debugHit() { player.inv = 0; damage(0); }, get hits() { return hits; }, debugGive(n) { saved = Math.min(TOTAL, saved + n); }, debugBalls(n) { orbs.slice(0, n).forEach(o => { if (!o.got) { o.got = true; saved++; } }); }, debugDie() { player.inv = 0; hearts = 1; damage(0); } };
/*@DEBUG_HOOKS_END*/
})();
