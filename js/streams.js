/*
 * streams.js: VLC media player web interface - streams and watching in the browser
 *
 * This program is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation; either version 2 of the License, or
 * (at your option) any later version.
 *
 * Both use VLM, VLC's stream manager. Uses the helpers from app.js.
 */
'use strict';

/* Runs one VLM command. Resolves to an error message, or '' when it worked. */
async function vlm(command) {
    try {
        const xml = new DOMParser().parseFromString(await fetchText('vlm_cmd.xml', { command }), 'text/xml');
        return xml.querySelector('error')?.textContent.trim() || '';
    } catch {
        return 'Can’t reach VLC.';
    }
}

/* Runs commands in order and stops at the first problem */
async function vlmAll(commands) {
    for (const command of commands) {
        const problem = await vlm(command);
        if (problem) return problem;
    }
    return '';
}

const quoted = (text) => `"${text.replace(/["\\]/g, '\\$&')}"`;

/* ---------- Watching here ---------- */

const VIEWER = 'watch-here';
const VIEWER_PORT = 8081;
const viewer = { running: false, uri: '', start: 0, length: 0, attempt: 0, retry: 0 };

async function viewerInstance(attribute) {
    const xml = new DOMParser().parseFromString(await fetchText('vlm.xml').catch(() => ''), 'text/xml');
    return Number(xml.querySelector(`broadcast[name="${VIEWER}"] instance`)?.getAttribute(attribute)) || 0;
}

/* VLC can only seek once it has opened the file */
async function seekViewer(seconds) {
    for (let i = 0; i < 20; i++) {
        if (await viewerInstance('length') > 0) return vlm(`control ${VIEWER} seek ${Math.floor(seconds)}s`);
        await new Promise((resolve) => setTimeout(resolve, 150));
    }
    viewer.start = 0;
    return '';
}

async function startViewer(seconds) {
    const attempt = ++viewer.attempt;
    clearTimeout(viewer.retry);
    viewer.start = seconds;
    $('viewerNote').textContent = 'Starting…';
    // The stream has no password, so give it an address nobody can guess
    const secret = [...crypto.getRandomValues(new Uint8Array(12))].map((n) => n.toString(16).padStart(2, '0')).join('');
    const path = `${secret}.mp4`;
    await vlm(`del ${VIEWER}`);
    const problem = await vlmAll([
        `new ${VIEWER} broadcast enabled`,
        `setup ${VIEWER} input ${quoted(viewer.uri)}`,
        `setup ${VIEWER} option no-sout-all`, // one audio track, not all of them
        // Otherwise VLC silently plays up to the exact spot first, which can take 10 seconds
        `setup ${VIEWER} option input-fast-seek`,
        `setup ${VIEWER} output #transcode{vcodec=h264,venc=x264{preset=veryfast,tune=zerolatency,profile=main,keyint=25},`
            + 'vb=3000,maxwidth=1280,maxheight=720,acodec=mp4a,ab=128,channels=2,samplerate=44100}'
            + ':std{access=http{mime=video/mp4},mux=avformat{mux=mp4,options={movflags=frag_keyframe+empty_moov+default_base_moof}}'
            + `,dst=:${VIEWER_PORT}/${path}}`,
        `control ${VIEWER} play`,
    ]);
    if (!problem && seconds >= 1) await seekViewer(seconds);
    if (!viewer.running) {
        vlm(`del ${VIEWER}`); // closed while it was starting
        return;
    }
    if (attempt !== viewer.attempt) return;
    if (problem) {
        $('viewerNote').textContent = 'VLC could not start the stream.';
        return;
    }
    connectViewer(`http://${location.hostname}:${VIEWER_PORT}/${path}`, attempt, 10);
}

/* VLC needs a moment before the stream exists */
function connectViewer(address, attempt, triesLeft) {
    const video = $('video');
    video.onplaying = async () => {
        $('viewerNote').textContent = '';
        video.onplaying = null;
        // A fast seek lands a little before the spot that was asked for: find out where
        const time = await viewerInstance('time') / 1e6;
        if (attempt !== viewer.attempt || !time || !video.buffered.length) return;
        viewer.start = Math.max(0, time - video.buffered.end(video.buffered.length - 1));
    };
    video.onerror = () => {
        if (attempt !== viewer.attempt || !viewer.running) return;
        if (triesLeft > 0) {
            viewer.retry = setTimeout(() => connectViewer(address, attempt, triesLeft - 1), 700);
        } else {
            $('viewerNote').textContent = 'This browser can’t play the stream. iPhones and iPads often can’t.';
        }
    };
    video.src = address;
    video.play().catch((error) => {
        if (error.name === 'NotAllowedError') $('viewerNote').textContent = 'Tap play to start.';
    });
}

const viewerPosition = () => viewer.start + ($('video').currentTime || 0);

function renderViewerClock() {
    if (isHeld('viewer')) return;
    setRange($('viewerSeek'), Math.floor(viewerPosition()));
    setText($('viewerNow'), clock(viewerPosition()));
}

$('watch').onclick = async () => {
    const id = String(status.currentplid);
    let item = queue.find((entry) => entry.id === id);
    if (!item) {
        await loadQueue();
        item = queue.find((entry) => entry.id === id);
    }
    if (!item) return toast('Can’t tell what is playing.');
    Object.assign(viewer, { running: true, uri: item.uri, length: Math.floor(status.length || 0) });
    setText($('viewerTitle'), $('title').textContent);
    $('viewerSeek').max = viewer.length;
    $('viewerSeek').closest('.seek').hidden = !viewer.length;
    setText($('viewerTotal'), clock(viewer.length));
    const from = viewer.length ? position() : 0;
    $('viewer').showModal();
    send('pl_forcepause');
    startViewer(from);
};
$('video').ontimeupdate = renderViewerClock;
$('viewerSeek').oninput = () => {
    hold('viewer', 60000);
    setRange($('viewerSeek'), $('viewerSeek').value);
    setText($('viewerNow'), clock($('viewerSeek').value));
};
$('viewerSeek').onchange = () => {
    hold('viewer', 0);
    startViewer(Number($('viewerSeek').value));
};

function stopViewer() {
    const reached = viewerPosition();
    viewer.running = false;
    viewer.attempt += 1;
    clearTimeout(viewer.retry);
    $('video').onerror = null;
    $('video').removeAttribute('src');
    $('video').load();
    vlm(`del ${VIEWER}`);
    return reached;
}

$('viewer').addEventListener('close', () => {
    const reached = stopViewer();
    if (isActive() && viewer.length) {
        seekTo(reached);
        send('seek', { val: Math.floor(reached) });
    }
});
// Do not leave VLC encoding for a page that is gone
addEventListener('pagehide', () => {
    if (viewer.running) fetch(requestUrl(`vlm_cmd.xml?command=${encodeURIComponent(`del ${VIEWER}`)}`), { keepalive: true });
});

/* ---------- Stream list ---------- */

async function loadStreams() {
    let xml;
    try {
        xml = new DOMParser().parseFromString(await fetchText('vlm.xml'), 'text/xml');
    } catch {
        return;
    }
    const streams = [...xml.querySelectorAll('broadcast')]
        .map((node) => {
            const instance = node.querySelector('instance');
            return {
                name: node.getAttribute('name'),
                loop: node.getAttribute('loop') === 'yes',
                input: node.querySelector('input')?.textContent || '',
                output: node.querySelector('output')?.textContent || '',
                state: instance?.getAttribute('state') || 'stopped',
                time: Number(instance?.getAttribute('time')) / 1e6 || 0,
                length: Number(instance?.getAttribute('length')) / 1e6 || 0,
            };
        })
        .filter((stream) => stream.name !== VIEWER);
    $('streamsEmpty').hidden = streams.length > 0;

    // Update rows in place, so focus and half-finished taps survive the refresh
    const rows = new Map([...$('streamList').children].map((row) => [row.dataset.name, row]));
    $('streamList').append(...streams.filter(({ name }) => !rows.has(name)).map(streamRow));
    for (const [name, row] of rows) if (!streams.some((stream) => stream.name === name)) row.remove();
    for (const row of $('streamList').children) {
        row.update(streams.find((stream) => stream.name === row.dataset.name));
    }
}

/* Where another device can open this stream, if it is served over HTTP */
function streamAddress(output) {
    const [, port, path] = /access=(?:http|mmsh)\b.*dst=[^:}]*:(\d+)(\/[^}]*)?/.exec(output) || [];
    return port ? `${output.includes('access=mmsh') ? 'mmsh' : 'http'}://${location.hostname}:${port}${path || '/'}` : '';
}

function streamRow({ name }) {
    const details = el('span', { className: 'details' });
    const address = el('a', { target: '_blank', rel: 'noreferrer' });
    const button = (label, symbol, command) => {
        const node = el('button', { type: 'button', className: 'icon', title: label, 'aria-label': `${label}: ${name}` }, icon(symbol));
        node.onclick = async () => {
            const problem = await vlm(command());
            if (problem) toast(problem);
            loadStreams();
        };
        return node;
    };
    let now = {};
    const play = button('Play', 'play', () => `control ${name} ${now.state === 'playing' ? 'pause' : 'play'}`);
    const loop = button('Loop', 'repeat', () => `setup ${name} ${now.loop ? 'unloop' : 'loop'}`);
    loop.classList.add('toggle');
    const row = el('li', { className: 'stream' },
        el('div', { className: 'info' }, el('strong', { textContent: name }), details, address),
        play,
        button('Stop', 'stop', () => `control ${name} stop`),
        loop,
        button('Delete', 'trash', () => `del ${name}`));
    row.dataset.name = name;
    row.update = (stream) => {
        now = stream;
        const file = stream.input.split('/').pop();
        let source = file || stream.input;
        try { source = decodeURIComponent(source); } catch { /* not an encoded address */ }
        const time = stream.length ? ` · ${clock(stream.time)} of ${clock(stream.length)}` : '';
        setText(details, `${source} · ${stream.state}${time}`);
        const link = streamAddress(stream.output);
        address.hidden = !link;
        address.href = link;
        setText(address, link);
        const playing = stream.state === 'playing';
        setIcon(play, playing ? 'pause' : 'play');
        play.title = playing ? 'Pause' : 'Play';
        play.setAttribute('aria-label', `${play.title}: ${name}`);
        loop.setAttribute('aria-pressed', String(stream.loop));
    };
    return row;
}

/* ---------- New stream ---------- */

const form = $('streamForm');
const field = (name) => form.elements[name];

function updateStreamForm() {
    const method = field('method').value;
    const shown = { net: method !== 'file', path: method === 'http' || method === 'mmsh', file: method === 'file' };
    for (const group of all('[data-for]', form)) {
        const on = shown[group.dataset.for];
        group.hidden = !on;
        for (const input of all('input', group)) {
            input.disabled = !on;
            input.required = on && input.name !== 'path';
        }
    }
}

function streamCommands() {
    const value = (name) => field(name).value.trim();
    const name = value('name').replace(/[^\w-]+/g, '_');
    const transcode = [
        `vcodec=${value('vcodec')}`, `vb=${value('vb')}`, value('fps') && `fps=${value('fps')}`, `scale=${value('scale')}`,
        field('deinterlace').checked && 'deinterlace', field('soverlay').checked && 'soverlay',
        `acodec=${value('acodec')}`, `ab=${value('ab')}`, `samplerate=${value('samplerate')}`, `channels=${value('channels')}`,
    ].filter(Boolean).join(',');
    const method = value('method');
    const where = `${value('address')}:${value('port')}`;
    const path = value('path').replace(/^\/+/, '');
    const output = method === 'file' ? `std{access=file,mux=${value('mux')},dst='${value('filename').replace(/['\\]/g, '\\$&')}'}`
        : method === 'rtp' ? `rtp{dst=${value('address')},port=${value('port')},mux=ts}`
        : `std{access=${method},mux=${value('mux')},dst=${where}${path && method !== 'udp' ? `/${path}` : ''}}`;
    return {
        name,
        commands: [
            `new ${name} broadcast enabled`,
            `setup ${name} input ${quoted(value('input'))}`,
            `setup ${name} output #transcode{${transcode}}:${output}`,
            `control ${name} play`,
        ],
    };
}

const currentUri = () => queue.find((item) => item.id === String(status.currentplid))?.uri || '';

$('newStream').onclick = () => {
    $('queueUris').replaceChildren(...queue.map((item) => el('option', { value: item.uri, textContent: item.name })));
    if (!field('input').value) field('input').value = currentUri();
    updateStreamForm();
    $('streamSheet').showModal();
};
$('useCurrent').onclick = () => {
    if (currentUri()) field('input').value = currentUri();
    else toast('Nothing is playing.');
};
$('useScreen').onclick = () => { field('input').value = 'screen://'; };
field('method').onchange = updateStreamForm;
form.onsubmit = async () => {
    const { name, commands } = streamCommands();
    const problem = await vlmAll(commands);
    if (problem) {
        // "new" fails when the name is taken: leave that other stream alone
        toast(/already in use/i.test(problem) ? 'That name is already used by another stream.' : problem);
        $('streamSheet').showModal();
        return;
    }
    toast(`Stream ${name} started`);
    field('name').value = '';
    field('input').value = '';
    loadStreams();
};

/* ---------- Typed commands ---------- */

$('commandForm').onsubmit = async (event) => {
    event.preventDefault();
    const commands = $('commandText').value.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
    const problems = [];
    for (const command of commands) {
        const problem = await vlm(command);
        if (problem) problems.push(`${command}\n  ${problem}`);
    }
    $('commandResult').textContent = problems.join('\n') || (commands.length ? 'Done.' : 'Nothing to run.');
    loadStreams();
};
