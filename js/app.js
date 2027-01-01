/*
 * app.js: VLC media player web interface
 *
 * This program is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation; either version 2 of the License, or
 * (at your option) any later version.
 *
 * Plain JavaScript, no libraries. Streams and watching here are in streams.js.
 */
'use strict';

const $ = (id) => document.getElementById(id);
const all = (selector, root = document) => [...root.querySelectorAll(selector)];

/* ---------- Helpers ---------- */

function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
        if (key in node) node[key] = value;
        else node.setAttribute(key, value);
    }
    node.append(...children);
    return node;
}

function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const use = document.createElementNS(ns, 'use');
    svg.setAttribute('class', 'i');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
}

function setIcon(button, name) {
    const use = button.querySelector('use');
    if (use.getAttribute('href') !== `#i-${name}`) use.setAttribute('href', `#i-${name}`);
}

/* Icon buttons show their name on hover too */
function setLabel(button, text) {
    if (button.title === text) return;
    button.title = text;
    button.setAttribute('aria-label', text);
}

function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
}

function clock(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor(s / 60) % 60;
    const tail = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${tail}` : `${m}:${tail}`;
}

function setRange(input, value) {
    input.value = value;
    const span = input.max - input.min;
    const filled = span > 0 ? ((input.value - input.min) / span) * 100 : 0;
    input.style.setProperty('--filled', `${filled}%`);
}

let toastTimer;
function toast(message) {
    $('toast').textContent = message;
    $('toast').classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2500);
}

/* ---------- Talking to VLC ---------- */

/* fetch() refuses addresses with a login in them. When the page was opened as http://:password@host,
   relative addresses inherit that login, but location does not show it. The browser still sends it. */
const requestUrl = (file) => new URL(`requests/${file}`, location.origin + location.pathname).href;

async function fetchText(file, params = {}) {
    // Not URLSearchParams: it writes spaces as "+", which VLC does not turn back
    const query = Object.entries(params).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 8000);
    try {
        const response = await fetch(requestUrl(`${file}${query ? `?${query}` : ''}`), {
            cache: 'no-store',
            signal: abort.signal,
        });
        // Only a page load makes the browser ask for the password again
        if (response.status === 401) location.href = 'login.html';
        const text = await response.text();
        // VLC reports script errors as an HTML page with status 200
        if (!response.ok || /^\s*<html/.test(text)) {
            throw Object.assign(new Error('VLC could not do that'), { answered: true });
        }
        return text;
    } finally {
        clearTimeout(timer);
    }
}

async function request(file, params) {
    const text = await fetchText(file, params);
    try {
        return JSON.parse(text);
    } catch {
        // Some locales print decimals with a comma
        return JSON.parse(text.replace(/(":-?\d+),(\d)/g, '$1.$2'));
    }
}

let status = { state: 'stopped' };
let syncedAt = 0; // when `status` arrived, to run the clock between polls
let generation = 0; // raised by commands so older polls get ignored
let failures = 0;
let pollTimer;

function pollSoon(delay) {
    clearTimeout(pollTimer);
    if (!document.hidden) pollTimer = setTimeout(poll, delay);
}

async function poll() {
    const mine = generation;
    try {
        const data = await request('status.json');
        failures = 0;
        if (mine === generation) applyStatus(data);
    } catch {
        failures += 1;
    }
    $('offline').hidden = failures < 2;
    if (mine === generation) pollSoon(failures ? 2000 : 1000);
}

async function send(command, params = {}) {
    generation += 1;
    clearTimeout(pollTimer);
    try {
        await request('status.json', { command, ...params });
        return true;
    } catch (error) {
        toast(error.answered ? 'VLC could not do that.' : 'Can’t reach VLC.');
        return false;
    } finally {
        // The reply is a snapshot from before the command took effect: ask again
        pollSoon(200);
    }
}

/* Sends only the latest value while a slider is being dragged */
function latestOnly(action) {
    let busy = false;
    let waiting = null;
    return async function run(value) {
        if (busy) {
            waiting = { value };
            return;
        }
        busy = true;
        await action(value);
        busy = false;
        if (waiting) {
            const next = waiting.value;
            waiting = null;
            run(next);
        }
    };
}

/* While the user is on a control, and briefly after, polls must not move it */
const heldUntil = {};
const hold = (name, ms = 1000) => { heldUntil[name] = performance.now() + ms; };
const isHeld = (name) => performance.now() < (heldUntil[name] || 0);

/* ---------- Now playing ---------- */

const isActive = () => status.state !== 'stopped';

function position() {
    const length = status.length || 0;
    const base = length > 0 ? status.position * length : status.time || 0;
    const run = status.state === 'playing' ? ((performance.now() - syncedAt) / 1000) * (status.rate || 1) : 0;
    return length > 0 ? Math.min(base + run, length) : base + run;
}

function applyStatus(data) {
    const before = status;
    if (isHeld('seek')) {
        data.position = data.length > 0 ? position() / data.length : 0;
        data.time = position();
    }
    status = data;
    syncedAt = performance.now();
    renderStatus();
    if (before.currentplid !== status.currentplid) {
        loadQueue();
        if ($('tracks').open) loadTracks();
    }
}

let artKey = '';
function renderArt(meta) {
    const key = isActive() && meta.artwork_url ? `${status.currentplid} ${meta.artwork_url}` : '';
    if (key === artKey) return;
    artKey = key;
    $('art').hidden = true;
    if (key) $('art').src = `art?v=${encodeURIComponent(key)}`;
    else $('art').removeAttribute('src');
}

function renderStatus() {
    const active = isActive();
    const playing = status.state === 'playing';
    const meta = status.information?.category?.meta || {};

    const title = active ? meta.title || meta.filename || 'Unknown title' : 'Nothing playing';
    const details = [meta.artist, meta.album].filter(Boolean).join(' – ');
    const subtitle = active
        ? meta.now_playing || details || (meta.filename !== title ? meta.filename : '') || ''
        : 'Pick something from Files to start.';
    setText($('title'), title);
    setText($('subtitle'), subtitle);
    setText($('miniTitle'), title);
    document.title = active ? `${title} – VLC` : 'VLC remote';
    document.body.dataset.state = status.state;
    renderArt(meta);

    for (const button of [$('play'), $('miniPlay')]) {
        setIcon(button, playing ? 'pause' : 'play');
        setLabel(button, playing ? 'Pause' : 'Play');
    }
    for (const button of all('[data-needs-media]')) button.disabled = !active;

    const jump = status.seek_sec || 10;
    for (const [id, word] of [['back', 'Back'], ['fwd', 'Forward']]) {
        setText($(id).querySelector('span'), String(jump));
        setLabel($(id), `${word} ${jump} seconds`);
        $(id).disabled = !active;
    }

    $('seek').disabled = !active || !(status.length > 0);
    $('seek').max = Math.max(0, Math.floor(status.length || 0));
    setText($('total'), status.length > 0 ? clock(status.length) : active ? 'Live' : '0:00');

    if (!isHeld('volume')) renderVolume(Math.round((status.volume || 0) / 2.56));

    // VLC reports this as 0 or as a boolean
    $('fullscreen').setAttribute('aria-pressed', String(Boolean(status.fullscreen)));

    $('shuffle').setAttribute('aria-pressed', String(Boolean(status.random)));
    const repeat = status.repeat ? 'one' : status.loop ? 'all' : 'off';
    setLabel($('repeat'), `Repeat: ${repeat}`);
    $('repeat').classList.toggle('on', repeat !== 'off');
    $('repeat').querySelector('span').hidden = repeat !== 'one';

    // A picture shape means there is a picture. The stream is plain HTTP, which HTTPS pages may not show.
    $('watch').hidden = !active || !status.aspectratio || location.protocol === 'https:';

    markCurrent();
    renderClock();
    renderPlayback();
    renderEqualizer();
}

function renderClock() {
    const now = isActive() ? position() : 0;
    if (!isHeld('drag')) {
        setRange($('seek'), Math.floor(now));
        setText($('elapsed'), clock(now));
        $('seek').setAttribute('aria-valuetext', `${clock(now)} of ${clock(status.length || 0)}`);
    }
    const share = status.length > 0 ? now / status.length : 0;
    $('miniBar').style.transform = `scaleX(${share})`;
}

function renderVolume(percent) {
    setRange($('volume'), percent);
    setText($('volumeText'), `${percent}%`);
    $('volume').setAttribute('aria-valuetext', `${percent}%`);
    setIcon($('mute'), percent ? 'vol' : 'mute');
    $('mute').setAttribute('aria-pressed', String(!percent));
}

function togglePlay() {
    if (status.state === 'playing') {
        status = { ...status, position: status.length > 0 ? position() / status.length : 0, time: position(), state: 'paused' };
        renderStatus();
        return send('pl_forcepause');
    }
    if (status.state === 'paused') {
        syncedAt = performance.now();
        status = { ...status, state: 'playing' };
        renderStatus();
        return send('pl_forceresume');
    }
    if (!queue.length) {
        location.hash = '#files';
        return toast('Pick something to play.');
    }
    return send('pl_play');
}

function seekTo(seconds) {
    const target = Math.min(Math.max(0, seconds), status.length || Infinity);
    status = { ...status, time: target, position: status.length > 0 ? target / status.length : 0 };
    syncedAt = performance.now();
    hold('seek');
    renderClock();
}

function jumpBy(direction) {
    const seconds = status.seek_sec || 10;
    seekTo(position() + direction * seconds);
    send('seek', { val: `${direction > 0 ? '+' : '-'}${seconds}` });
}

const sendVolume = latestOnly((percent) => send('volume', { val: Math.round(percent * 2.56) }));
let volumeBeforeMute = 50;

function changeVolume(percent) {
    hold('volume');
    renderVolume(percent);
    sendVolume(percent);
}

$('play').onclick = togglePlay;
$('miniPlay').onclick = togglePlay;
$('prev').onclick = () => send('pl_previous');
$('next').onclick = () => send('pl_next');
$('back').onclick = () => jumpBy(-1);
$('fwd').onclick = () => jumpBy(1);
$('stop').onclick = () => send('pl_stop');
$('fullscreen').onclick = () => send('fullscreen');
$('art').onload = () => { $('art').hidden = false; };
$('art').onerror = () => { $('art').hidden = true; };

$('seek').oninput = () => {
    hold('drag', 60000);
    setRange($('seek'), $('seek').value);
    setText($('elapsed'), clock($('seek').value));
};
$('seek').onchange = () => {
    hold('drag', 0);
    seekTo(Number($('seek').value));
    send('seek', { val: $('seek').value });
};
$('volume').oninput = () => changeVolume(Number($('volume').value));
$('mute').onclick = () => {
    const now = Number($('volume').value);
    if (now) volumeBeforeMute = now;
    changeVolume(now ? 0 : volumeBeforeMute);
};

/* ---------- Queue ---------- */

let queue = [];
let queueSignature = '';

function leaves(node) {
    return node.type === 'leaf' ? [node] : (node.children || []).flatMap(leaves);
}

async function loadQueue() {
    try {
        queue = leaves(await request('playlist.json'));
    } catch {
        return; // the status poll already reports a lost connection
    }
    $('queueEmpty').hidden = queue.length > 0;
    $('edit').hidden = queue.length === 0;
    if (!queue.length) setEditing(false);

    const signature = JSON.stringify(queue.map((item) => [item.id, item.name, item.duration]));
    if (signature !== queueSignature) {
        queueSignature = signature;
        $('queueList').replaceChildren(...queue.map(queueRow));
    }
    markCurrent();
}

function queueRow(item) {
    const main = el('button', { type: 'button', className: 'main' },
        el('span', { className: 'name', textContent: item.name || 'Untitled' }),
        el('span', { className: 'side', textContent: item.duration > 0 ? clock(item.duration) : '' }));
    main.onclick = () => send('pl_play', { id: item.id });
    const remove = el('button', { type: 'button', className: 'icon remove', title: 'Remove', 'aria-label': `Remove ${item.name}` }, icon('close'));
    remove.onclick = async () => {
        await send('pl_delete', { id: item.id });
        loadQueue();
    };
    const row = el('li', {}, main, remove);
    row.dataset.id = item.id;
    return row;
}

function markCurrent() {
    for (const row of $('queueList').children) {
        const current = row.dataset.id === String(status.currentplid);
        if (current === row.classList.contains('current')) continue;
        row.classList.toggle('current', current);
        if (current) row.firstChild.setAttribute('aria-current', 'true');
        else row.firstChild.removeAttribute('aria-current');
    }
}

function setEditing(on) {
    $('queue').classList.toggle('editing', on);
    $('edit').setAttribute('aria-pressed', String(on));
    $('edit').textContent = on ? 'Done' : 'Edit';
    $('editBar').hidden = !on;
}

$('edit').onclick = () => setEditing(!$('queue').classList.contains('editing'));
$('clearYes').onclick = async () => {
    $('clear').close();
    await send('pl_empty');
    setEditing(false);
    loadQueue();
};
$('shuffle').onclick = () => send('pl_random');
$('repeat').onclick = async () => {
    // off, all, one, off. VLC keeps two separate switches for this.
    const want = status.repeat ? { loop: false, repeat: false }
        : status.loop ? { loop: false, repeat: true }
        : { loop: true, repeat: false };
    const flips = ['loop', 'repeat'].filter((name) => Boolean(status[name]) !== want[name]);
    status = { ...status, ...want };
    renderStatus();
    for (const name of flips) await send(`pl_${name}`);
};

/* ---------- Files ---------- */

const HOME = 'file://~';
const COMPUTER = 'file:///';
const fileTypes = {
    video: '3gp asf avi bik bin divx drc dv f4v flv gxf iso m1v m2v m2t m2ts m4v mkv mov mp2 mp4 mpeg mpeg1 mpeg2 mpeg4 '
        + 'mpg mts mtv mxf mxg nuv ogg ogm ogv ogx ps rec rm rmvb rpl thp ts txd vob webm wmv xesc',
    audio: '3ga a52 aac ac3 aiff alac amr ape awb caf dts flac it m4a m4b m4p mid mka mlp mod mp1 mp3 oga oma opus s3m spx '
        + 'thd tta wav wma wv xm',
    list: 'asx b4s cue ifo m3u m3u8 pls ram rar sdp vlc xspf zip',
    sub: 'ass idx smi srt ssa sub vtt',
};
const kindByType = new Map(Object.entries(fileTypes)
    .flatMap(([kind, types]) => types.split(' ').map((type) => [type, kind])));
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
const scrollMemory = new Map();
let folder = null; // address of the folder on screen
let folderRequest = 0;

function kindOf(entry) {
    // An empty disc drive has type "unknown"
    if (entry.type === 'dir' || entry.type === 'unknown') return 'folder';
    return kindByType.get(entry.name.slice(entry.name.lastIndexOf('.') + 1).toLowerCase());
}

function splitAddress(address) {
    const [, host, path] = /^file:\/\/([^/]*)\/?(.*)$/.exec(address) || [null, '', ''];
    return { host, parts: path.split('/').filter(Boolean).map(decodeURIComponent) };
}

function joinAddress(host, parts) {
    const path = parts.map((part) => encodeURIComponent(part).replace(/%3A/g, ':')).join('/');
    return `file://${host}/${path}${/^[a-z]:$/i.test(path) ? '/' : ''}`;
}

/* "~" is only known to VLC: work out the real folder from an entry inside it */
function realFolder(address, entries) {
    if (address !== HOME || !entries.length) return address;
    let path = entries[0].path;
    const windows = /^([a-z]:|\\\\)/i.test(path);
    if (windows) path = path.replace(/\\/g, '/');
    const parts = path.split('/').filter(Boolean).slice(0, -1);
    return joinAddress(path.startsWith('//') ? parts.shift() : '', parts);
}

function openFolder(address) {
    location.hash = `#files=${encodeURIComponent(address)}`;
}

async function showFolder(address) {
    if (address === folder) return;
    const mine = ++folderRequest;
    if (folder) scrollMemory.set(folder, $('filesScroll').scrollTop);
    $('files').setAttribute('aria-busy', 'true');
    let entries;
    try {
        const data = await request('browse.json', { uri: address });
        entries = Array.isArray(data.element) ? data.element : [];
    } catch (error) {
        if (mine !== folderRequest) return;
        entries = null;
        // Forget a remembered folder that no longer opens
        if (error.answered) localStorage.removeItem('vlc-folder');
    }
    if (mine !== folderRequest) return;
    $('files').removeAttribute('aria-busy');

    const real = entries ? realFolder(address, entries) : address;
    folder = entries ? address : null; // a failed folder can be tried again
    renderCrumbs(real);
    $('filter').value = '';

    const shown = (entries || [])
        .filter((entry) => !/^[.$]/.test(entry.name))
        .map((entry) => ({ ...entry, kind: kindOf(entry) }))
        .filter((entry) => entry.kind)
        .sort((a, b) => (b.kind === 'folder') - (a.kind === 'folder') || byName(a.name, b.name));
    $('fileList').replaceChildren(...shown.map(fileRow));

    const playable = shown.some((entry) => ['video', 'audio', 'list'].includes(entry.kind));
    $('playAll').hidden = $('addAll').hidden = !playable;
    $('filter').hidden = shown.length < 12;
    $('folderBar').hidden = !playable && shown.length < 12;
    $('playAll').onclick = () => playNow(real, 'Playing this folder');
    $('addAll').onclick = () => addToQueue(real, 'Folder added to the queue');

    $('filesEmpty').hidden = shown.length > 0;
    $('filesEmpty').textContent = entries
        ? 'No video, music or folders here.'
        : 'This folder can’t be opened. It may be protected, or the drive may be empty.';
    $('filesScroll').scrollTop = scrollMemory.get(address) || 0;
    if (entries) localStorage.setItem('vlc-folder', real);
}

function renderCrumbs(address) {
    const { host, parts } = splitAddress(address);
    const trail = address === HOME ? [] : parts;
    const links = [{ name: host || 'Computer', target: host ? joinAddress(host, []) : COMPUTER }];
    trail.forEach((name, i) => links.push({ name, target: joinAddress(host, parts.slice(0, i + 1)) }));

    $('filesTitle').textContent = links.at(-1).name;
    $('crumbs').replaceChildren(...links.map(({ name, target }, i) => {
        const link = el('a', { href: `#files=${encodeURIComponent(target)}`, textContent: name });
        if (i === links.length - 1) link.setAttribute('aria-current', 'location');
        return link;
    }));
    $('crumbs').scrollLeft = $('crumbs').scrollWidth;
    $('up').disabled = links.length < 2;
    $('up').onclick = () => openFolder(links.at(-2).target);
}

function sizeText(bytes) {
    if (!(bytes > 0)) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const step = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const value = bytes / 1024 ** step;
    return `${value < 10 && step ? value.toFixed(1) : Math.round(value)} ${units[step]}`;
}

function fileRow(entry) {
    const isFolder = entry.kind === 'folder';
    const main = el('button', { type: 'button', className: 'main' },
        icon(entry.kind),
        el('span', { className: 'name', textContent: entry.name }),
        isFolder ? icon('chev') : el('span', { className: 'side', textContent: sizeText(entry.size) }));
    const row = el('li', { className: entry.kind }, main);
    if (isFolder) {
        const { host, parts } = splitAddress(entry.uri);
        main.onclick = () => openFolder(joinAddress(host, parts));
    } else if (entry.kind === 'sub') {
        main.onclick = () => addSubtitles(entry);
    } else {
        main.onclick = () => playNow(entry.uri, `Playing ${entry.name}`);
        const add = el('button', { type: 'button', className: 'icon', title: 'Add to queue', 'aria-label': `Add ${entry.name} to queue` }, icon('plus'));
        add.onclick = () => addToQueue(entry.uri, 'Added to the queue');
        row.append(add);
    }
    return row;
}

async function playNow(input, message) {
    if (!await send('in_play', { input })) return;
    toast(message);
    location.hash = '#playing';
    loadQueue();
}

async function addToQueue(input, message) {
    if (!await send('in_enqueue', { input })) return;
    toast(message);
    loadQueue();
}

async function addSubtitles(entry) {
    if (!isActive()) return toast('Start a video first, then tap the subtitle file.');
    // Unlike every other command, this one takes a path and not an address
    if (await send('addsubtitle', { val: entry.path })) toast('Subtitles loaded');
}

$('home').onclick = () => openFolder(HOME);
$('filter').oninput = () => {
    const words = $('filter').value.toLowerCase().split(/\s+/).filter(Boolean);
    for (const row of $('fileList').children) {
        const name = row.querySelector('.name').textContent.toLowerCase();
        row.hidden = !words.every((word) => name.includes(word));
    }
};
$('urlForm').onsubmit = (event) => {
    const address = $('url').value.trim();
    if (event.submitter?.value === 'in_enqueue') addToQueue(address, 'Added to the queue');
    else playNow(address, 'Opening the address');
    $('url').value = '';
};

/* ---------- Tracks ---------- */

function renderTrackGroup(group, data, command) {
    const items = data?.items || [];
    group.hidden = items.length === 0;
    const legend = group.querySelector('legend');
    group.replaceChildren(legend, ...items.map((item) => {
        const input = el('input', { type: 'radio', name: command, checked: item.id === data.selected });
        input.onchange = () => send(command, { val: item.id });
        return el('label', {}, input, el('span', { textContent: item.id === -1 ? 'Off' : item.name.trim() }));
    }));
}

function renderTrackSelect(field, select, data) {
    const items = data?.items || [];
    field.hidden = items.length < 2;
    select.replaceChildren(...items.map((item) => el('option', { value: item.id, textContent: item.name.trim() })));
    if (items.length) select.value = data.selected;
}

async function loadTracks() {
    let data;
    try {
        data = await request('tracks.json');
    } catch {
        toast('Can’t read the tracks.');
        return;
    }
    renderTrackGroup($('audioTracks'), data.audio, 'audio_track');
    renderTrackGroup($('subtitleTracks'), data.subtitle, 'subtitle_track');
    renderTrackSelect($('chapterField'), $('chapter'), data.chapter);
    renderTrackSelect($('titleField'), $('discTitle'), data.title);
}

$('chapter').onchange = () => send('chapter', { val: $('chapter').value });
$('discTitle').onchange = async () => {
    await send('title', { val: $('discTitle').value });
    setTimeout(loadTracks, 600); // each title has its own chapters and tracks
};

/* ---------- Speed and sync ---------- */

function renderPlayback() {
    for (const button of all('[data-rate]')) {
        // VLC rounds: 1.5 comes back as 1.5015
        const on = Math.abs((status.rate || 1) - button.dataset.rate) < 0.02;
        button.setAttribute('aria-pressed', String(on));
    }
    for (const [id, key] of [['subdelay', 'subtitledelay'], ['audiodelay', 'audiodelay']]) {
        if (!isHeld(id)) setText($(id).querySelector('.value'), `${Number((status[key] || 0).toFixed(2))} s`);
    }
    if (document.activeElement !== $('aspect')) $('aspect').value = status.aspectratio || 'default';
}

for (const button of all('[data-rate]')) {
    button.onclick = () => send('rate', { val: button.dataset.rate });
}
for (const [id, key] of [['subdelay', 'subtitledelay'], ['audiodelay', 'audiodelay']]) {
    const sendDelay = latestOnly((value) => send(id, { val: value }));
    for (const button of all('[data-step]', $(id))) {
        button.onclick = () => {
            const step = Number(button.dataset.step);
            const value = step ? Number(((status[key] || 0) + step).toFixed(2)) : 0;
            status = { ...status, [key]: value };
            setText($(id).querySelector('.value'), `${value} s`);
            hold(id);
            sendDelay(value);
        };
    }
}
$('aspect').onchange = () => {
    send('aspectratio', { val: $('aspect').value });
    $('aspect').blur();
};

/* ---------- Equalizer ---------- */

const bandNames = ['60 Hz', '170 Hz', '310 Hz', '600 Hz', '1 kHz', '3 kHz', '6 kHz', '12 kHz', '14 kHz', '16 kHz'];

/* VLC names these keys like: band id="3" */
function byId(object) {
    return Object.entries(object || {})
        .map(([key, value]) => [Number(/\d+/.exec(key)?.[0]), value])
        .sort((a, b) => a[0] - b[0]);
}

const gainText = (value) => `${value > 0 ? '+' : ''}${Number(Number(value).toFixed(1))} dB`;

function gainRow(name, holdKey, sendValue) {
    const input = el('input', { type: 'range', min: -20, max: 20, step: 0.5 });
    const output = el('output');
    const sendGain = latestOnly(sendValue);
    const show = (value) => {
        setRange(input, value);
        setText(output, gainText(value));
        input.setAttribute('aria-valuetext', gainText(value));
    };
    input.oninput = () => {
        hold(holdKey, 1500);
        show(input.value);
        $('preset').value = '';
        sendGain(input.value);
    };
    const row = el('label', { className: 'band' }, el('span', { textContent: name }), input, output);
    return { row, update: (value) => { if (!isHeld(holdKey)) show(value); } };
}

const preampRow = gainRow('Preamp', 'preamp', (value) => send('preamp', { val: value }));
const bandRows = bandNames.map((name, band) => gainRow(name, `band${band}`, (value) => send('equalizer', { band, val: value })));
$('bands').append(preampRow.row, ...bandRows.map(({ row }) => row));

function renderEqualizer() {
    const eq = status.equalizer;
    // An empty list while off; the bands follow a moment after switching on
    const ready = Boolean(eq?.bands);
    if (!isHeld('eq')) $('eqOn').checked = Boolean(eq) && !Array.isArray(eq);
    $('eqBody').hidden = !ready;
    if (!ready) return;
    preampRow.update(eq.preamp || 0);
    for (const [band, value] of byId(eq.bands)) bandRows[band]?.update(value);
    if ($('preset').options.length === 0) {
        $('preset').append(el('option', { value: '', textContent: 'Choose…' }),
            ...byId(eq.presets).map(([id, name]) => el('option', { value: id, textContent: name })));
    }
}

/*
 * VLC drops the equalizer if no band gains are stored when it starts, yet still reports it as on.
 * Gains can only be stored while it is on, so: switch on, store a gain it already has, switch off and on.
 */
const switchEqualizer = latestOnly(async (on) => {
    hold('eq', 5000);
    const sent = await send('enableeq', { val: on ? 1 : 0 });
    for (let tries = 0; sent && on && tries < 10; tries += 1) {
        await new Promise((done) => setTimeout(done, 150));
        const eq = (await request('status.json').catch(() => null))?.equalizer;
        if (!eq?.bands) continue;
        await send('equalizer', { band: 0, val: byId(eq.bands)[0][1] });
        await send('enableeq', { val: 0 });
        await send('enableeq', { val: 1 });
        break;
    }
    hold('eq', 1500);
});
$('eqOn').onchange = () => switchEqualizer($('eqOn').checked);
$('eqReset').onclick = () => {
    $('preset').value = '0'; // Flat
    send('setpreset', { val: 0 });
};
$('preset').onchange = () => {
    if ($('preset').value !== '') send('setpreset', { val: $('preset').value });
};

/* ---------- Sheets ---------- */

for (const dialog of all('dialog')) {
    // Safari has no closedby="any": close on a tap outside the sheet
    if (!('closedBy' in HTMLDialogElement.prototype)) {
        dialog.addEventListener('click', (event) => {
            if (event.target !== dialog) return;
            const box = dialog.getBoundingClientRect();
            const inside = event.clientX >= box.left && event.clientX <= box.right
                && event.clientY >= box.top && event.clientY <= box.bottom;
            if (!inside) dialog.close();
        });
    }
    for (const button of all('[data-close]', dialog)) button.onclick = () => dialog.close();
}
for (const button of all('[data-open]')) {
    button.onclick = async () => {
        if (button.dataset.open === 'tracks') await loadTracks();
        $(button.dataset.open).showModal();
    };
}

/* ---------- Views: #playing, #queue, #files, #files=<folder>, #streams ---------- */

// Same queries as app.css
const tablet = matchMedia('(min-width: 768px) and (min-height: 500px)'); // player beside one list
const desktop = matchMedia('(min-width: 1200px) and (min-height: 500px)'); // player, files or streams, queue
let sideView = 'queue';

const queueVisible = () => desktop.matches || document.body.dataset.view === 'queue';

function showView() {
    const [, name, address] = /^#(playing|queue|files|streams)(?:=(.*))?$/.exec(location.hash) || [null, 'playing'];
    let view = name;
    // Views that already have a column of their own leave the other column as it was
    if (tablet.matches && view === 'playing') view = sideView;
    if (desktop.matches && view === 'queue') view = sideView === 'queue' ? 'files' : sideView;
    if (view !== 'playing') sideView = view;
    const hadQueue = queueVisible() && queue.length > 0;
    document.body.dataset.view = view;
    for (const link of all('#tabs a')) {
        if (link.hash === `#${view}`) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
    }
    if (view === 'files') {
        showFolder(address ? decodeURIComponent(address) : folder || localStorage.getItem('vlc-folder') || HOME);
    }
    if (view === 'streams') loadStreams();
    if (queueVisible() && !hadQueue) {
        loadQueue().then(() => $('queueList').querySelector('.current')?.scrollIntoView({ block: 'nearest' }));
    }
}

addEventListener('hashchange', showView);
tablet.addEventListener('change', showView);
desktop.addEventListener('change', showView);
document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        clearTimeout(pollTimer);
    } else {
        poll();
        loadQueue();
    }
});
setInterval(() => { if (!document.hidden && status.state === 'playing') renderClock(); }, 250);
// Pick up changes made on the computer or another phone
setInterval(() => { if (!document.hidden && queueVisible()) loadQueue(); }, 5000);
setInterval(() => { if (!document.hidden && document.body.dataset.view === 'streams') loadStreams(); }, 2000);

/* ---------- Keyboard ---------- */

const nudgeVolume = (by) => changeVolume(Math.min(125, Math.max(0, Number($('volume').value) + by)));
const keys = {
    ' ': togglePlay,
    ArrowLeft: () => isActive() && jumpBy(-1),
    ArrowRight: () => isActive() && jumpBy(1),
    ArrowUp: () => nudgeVolume(5),
    ArrowDown: () => nudgeVolume(-5),
    p: () => $('prev').click(),
    n: () => $('next').click(),
    m: () => $('mute').click(),
    f: () => $('fullscreen').click(),
    '?': () => $('shortcuts').showModal(),
};
addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || document.querySelector('dialog[open]')) return;
    if (event.target.closest('input, select, textarea')) return;
    // Space presses the button that has focus, and arrows scroll a list that has focus
    if (event.key === ' ' && event.target.closest('button, a')) return;
    if (/^Arrow(Up|Down)$/.test(event.key) && event.target.closest('.scroll')) return;
    const action = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (!action) return;
    event.preventDefault();
    action();
});

/* ---------- Installing ---------- */

// Browsers only allow this on HTTPS or on the computer itself
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch((error) => console.warn('Offline start is unavailable:', error));
}
let installPrompt;
addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installPrompt = event;
    $('install').hidden = false;
});
addEventListener('appinstalled', () => { $('install').hidden = true; });
$('install').onclick = () => {
    $('install').hidden = true; // the prompt works only once
    installPrompt.prompt();
};

/* ---------- Start, once streams.js has loaded too ---------- */

document.addEventListener('DOMContentLoaded', () => {
    for (const button of all('button[aria-label]:not([title])')) button.title = button.getAttribute('aria-label');
    renderStatus();
    showView();
    loadQueue();
    poll();
});
