// page.js — the page of the AI Video Surveillance service, shown inside the dashboard of Olaf.
//
// The page asks the service for its state every few seconds and updates what is shown
// in place. The picture of a camera is asked again as soon as the last one has arrived,
// while the page is in view. Pictures and clips are files given by the service; every
// text it answers is shown as text. Requests, notices and questions come from
// /service-kit.js of the dashboard (window.kit).

'use strict';

(() => {
    const kit = window.kit;
    const el = kit.el;
    const $ = (id) => document.getElementById(id);

    const POLL_MS = 5000;
    const PICTURE_MS = 2000;         // a camera sends a new still every couple of seconds
    const PICTURE_RETRY_MS = 6000;   // after a picture that did not arrive
    const PICTURE_STUCK_MS = 20000;  // a request for a picture that neither arrived nor failed
    const SILENCE_MINUTES = 60;
    const TABS = ['cameras', 'episodes', 'journal'];

    let state = null;              // the last answer of api/state
    let tab = 'cameras';
    let hours = 24;                // the period of the list of episodes
    let asking = false;
    const cards = new Map();       // camera name -> its card
    const rows = new Map();        // episode ID -> its row in the list
    const opened = new Set();      // the episodes shown in full
    let journalDrawn = '';

    // --- Small things ------------------------------------------------------------

    function two(n) { return String(n).padStart(2, '0'); }
    function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }
    function setText(node, text) { if (node.textContent !== text) node.textContent = text; }
    function setHidden(node, hidden) { if (node.hidden !== hidden) node.hidden = hidden; }
    function setPill(node, kind, text) {
        const name = kind ? 'pill ' + kind : 'pill';
        if (node.className !== name) node.className = name;
        setText(node, text);
    }

    function clock(seconds) {
        const date = new Date(seconds * 1000);
        return two(date.getHours()) + ':' + two(date.getMinutes()) + ':' + two(date.getSeconds());
    }

    // A length of time: "42 seconds", "3 minutes", "2 hours".
    function span(seconds) {
        const s = Math.max(0, Math.round(seconds));
        if (s < 90) return plural(s, 'second');
        if (s < 5400) return plural(Math.round(s / 60), 'minute');
        return plural(Math.round(s / 3600), 'hour');
    }

    function size(bytes) {
        if (bytes >= 1024 * 1024 * 1024) return (bytes / 1024 / 1024 / 1024).toFixed(1) + ' GB';
        if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
        return (bytes > 0 ? Math.max(1, Math.round(bytes / 1024)) : 0) + ' KB';
    }

    function baseName(file) { return String(file).split('/').pop(); }

    function fileUrl(episode, name) {
        return 'api/file?episode=' + encodeURIComponent(episode) + '&name=' + encodeURIComponent(name);
    }

    function cameraByName(name) {
        return state ? state.cameras.find((camera) => camera.name === name) || null : null;
    }

    // --- Cameras -----------------------------------------------------------------

    function cameraPill(camera) {
        if (!camera.connected) return ['', 'Not connected'];
        if (!camera.enabled) return ['', 'Off'];
        if (!camera.watching) return ['bad', 'No video'];
        if (!camera.recording) return ['warn', 'Not recorded'];
        if (camera.episode) return ['warn', 'Activity now'];
        return ['good', 'Watching'];
    }

    function silencedUntil(camera) {
        const until = Math.max(camera.mutedUntil || 0, state.mutedAll || 0);
        return until > state.time ? until : 0;
    }

    function buildCard(name) {
        const card = { name, timer: 0, failed: false };
        card.title = el('h2', {});
        card.pill = el('span', { class: 'pill' });
        card.image = el('img', { alt: '' });
        card.image.hidden = true;
        card.note = el('p', { class: 'frame-note', text: 'Waiting for the picture…' });
        card.stamp = el('p', { class: 'frame-time' });
        card.stamp.hidden = true;
        card.meta = el('p', { class: 'hint meta' });
        card.silence = el('p', { class: 'hint meta' });
        card.button = el('button', { type: 'button', class: 'small', onclick: () => switchSilence(name) });
        card.node = el('article', { class: 'card camera' }, [
            el('div', { class: 'card-head' }, el('div', { class: 'camera-title' }, [card.title, card.pill])),
            el('div', { class: 'frame' }, [card.image, card.note, card.stamp]),
            card.meta,
            card.silence,
            el('div', { class: 'actions' }, card.button),
        ]);
        card.image.addEventListener('load', () => {
            card.failed = false;
            setHidden(card.image, false);
            setHidden(card.note, true);
            setHidden(card.stamp, false);
            setText(card.stamp, clock(Date.now() / 1000));
            nextPicture(card, PICTURE_MS);
        });
        card.image.addEventListener('error', () => {
            card.failed = true;
            setHidden(card.image, true);
            setHidden(card.stamp, true);
            setHidden(card.note, false);
            setText(card.note, 'No picture: the camera is not sending video now.');
            nextPicture(card, PICTURE_RETRY_MS);
        });
        return card;
    }

    function nextPicture(card, wait) {
        clearTimeout(card.timer);
        card.timer = setTimeout(() => askPicture(card), wait);
    }

    // Asks for the newest picture of a camera. The next one is asked when this one has
    // arrived, so a slow connection is never given more than it can carry.
    function askPicture(card) {
        if (!cards.has(card.name)) return;
        const camera = cameraByName(card.name);
        if (!camera || tab !== 'cameras' || document.hidden || !camera.watching) {
            if (camera && !camera.watching) {
                setHidden(card.image, true);
                setHidden(card.stamp, true);
                setHidden(card.note, false);
                setText(card.note, !camera.connected ? 'This camera is not connected yet.' :
                    !camera.enabled ? 'This camera is off.' : 'The camera is not sending video now.');
            }
            nextPicture(card, PICTURE_MS);
            return;
        }
        nextPicture(card, PICTURE_STUCK_MS);
        card.image.src = 'api/picture?camera=' + encodeURIComponent(card.name) + '&t=' + Date.now();
    }

    function drawCameras() {
        const box = $('camera-cards');
        const names = state.cameras.map((camera) => camera.name);
        for (const name of Array.from(cards.keys())) {
            if (names.includes(name)) continue;
            clearTimeout(cards.get(name).timer);
            cards.get(name).node.remove();
            cards.delete(name);
        }
        for (const camera of state.cameras) {
            let card = cards.get(camera.name);
            if (!card) {
                card = buildCard(camera.name);
                cards.set(camera.name, card);
                box.appendChild(card.node);
                askPicture(card);
            }
            setText(card.title, camera.label);
            card.image.alt = 'What the camera "' + camera.label + '" sees now';
            const [kind, word] = cameraPill(camera);
            setPill(card.pill, kind, word);
            const video = camera.video ? camera.video.codec.toUpperCase() + ' ' + camera.video.width + '×' + camera.video.height + '. ' : '';
            setText(card.meta, video + 'Watches: ' + camera.objects.join(', ') + '.' +
                (camera.parked > 0 ? ' ' + plural(camera.parked, 'object') + ' in view that ' + (camera.parked === 1 ? 'does' : 'do') + ' not move, not counted.' : ''));
            const until = silencedUntil(camera);
            setHidden(card.silence, until === 0);
            if (until > 0) setText(card.silence, 'Silenced until ' + kit.time(until) + ': episodes are still recorded, Olaf is not told.');
            setText(card.button, until > 0 ? 'End the silence' : 'Silence for 1 hour');
            setHidden(card.button, !camera.connected || !camera.enabled);
        }
        setHidden($('no-camera'), state.cameras.length > 0);
        const detector = state.detector.running
            ? 'The detector is running (' + state.detector.model + (state.detector.inferenceMs ? ', ' + Math.round(state.detector.inferenceMs) + ' ms a picture' : '') + '). '
            : '';
        setText($('summary'), detector + plural(state.episodesToday, 'episode') + ' today. On the disk: ' +
            size(state.storage.recordings) + ' of recording (kept ' + plural(state.storage.keepHours, 'hour') + '), ' +
            size(state.storage.episodes) + ' of episodes (kept ' + plural(state.storage.keepDays, 'day') + '); limit ' + size(state.storage.max) + '.');
    }

    async function switchSilence(name) {
        const camera = cameraByName(name);
        if (!camera) return;
        try {
            if (silencedUntil(camera) > 0) {
                // A silence of all the cameras is ended for all of them.
                await kit.post('unmute', { camera: state.mutedAll > state.time ? 'all' : name });
                kit.toast('The silence ended.', 'ok');
            } else {
                await kit.post('mute', { camera: name, minutes: SILENCE_MINUTES, why: 'from the page of the service' });
                kit.toast('"' + camera.label + '" is silenced for 1 hour.', 'ok');
            }
        } catch (e) {
            kit.toast(kit.error(e), 'error');
        }
        ask();
    }

    // --- Episodes ----------------------------------------------------------------

    function episodePill(episode) {
        if (episode.open) return ['warn', 'Going on'];
        if (episode.told) return ['good', 'Olaf was told'];
        if (episode.muted) return ['', 'Silenced'];
        if (episode.decided) return ['warn', 'Olaf was not told'];
        return ['', 'New'];
    }

    function objectLine(object) {
        const origin = object.wasThere ? 'was already in view and moved' :
            object.entered ? 'came in from the ' + object.from + ' edge' : 'appeared at the ' + object.from;
        return object.label + ': ' + origin + ' at ' + clock(object.first) + ', last seen at the ' + object.to + ' at ' + clock(object.last) + '.';
    }

    function toldLine(episode) {
        if (episode.told) return 'Olaf was told at ' + clock(episode.told) + '.';
        if (episode.muted) return 'Olaf was not told: the camera was silenced.';
        if (episode.decided) return 'Olaf was not told: too many events in the last hour.';
        return 'Olaf has not been told yet.';
    }

    // What an episode shows when it is opened. Built again only when the episode changed.
    function buildDetail(row, episode) {
        const parts = [];
        if (episode.views.length > 0) {
            parts.push(el('h3', { text: 'Pictures' }));
            parts.push(el('div', { class: 'views' }, episode.views.map((view) => {
                const url = fileUrl(episode.id, baseName(view.file));
                const figure = el('figure', {}, [
                    el('a', { href: url, target: '_blank', rel: 'noopener' },
                        el('img', { src: url, loading: 'lazy', alt: 'The scene at ' + clock(view.time) })),
                    el('figcaption', { text: clock(view.time) }),
                ]);
                if (view.crops.length > 0) {
                    figure.appendChild(el('div', { class: 'crops' }, view.crops.map((crop) =>
                        el('img', { src: fileUrl(episode.id, baseName(crop.file)), loading: 'lazy', alt: crop.label }))));
                }
                return figure;
            })));
        }
        parts.push(el('h3', { text: 'Clip' }));
        const clipBox = el('div', {});
        const play = el('button', { type: 'button', class: 'small', text: 'Play the clip' });
        play.addEventListener('click', () => playClip(episode.id, clipBox, play));
        clipBox.appendChild(el('div', { class: 'actions' }, [
            play,
            episode.clip ? el('a', { class: 'button small', href: fileUrl(episode.id, episode.clip.file), download: episode.id + '.mp4',
                text: 'Download as recorded (' + size(episode.clip.bytes) + ')' }) : null,
        ]));
        if (!episode.clip && !episode.open) {
            clipBox.appendChild(el('p', { class: 'hint', text: episode.noClip ? 'There is no recording of this episode: the clip cannot be made.' :
                'The clip as recorded is being made.' }));
            if (episode.noClip) play.disabled = true;
        }
        parts.push(clipBox);
        if (episode.objects.length > 0) {
            parts.push(el('h3', { text: 'What the detector found' }));
            parts.push(el('ul', {}, episode.objects.map((object) => el('li', { text: objectLine(object) }))));
        }
        parts.push(el('h3', { text: 'Olaf' }));
        parts.push(el('ul', {}, [el('li', { text: toldLine(episode) })].concat(
            episode.notes.map((note) => el('li', { text: clock(note.time) + '  ' + note.text })))));
        row.detail.replaceChildren(...parts);
    }

    // The clip at a size fit for a phone is made by the service when it is first asked for.
    async function playClip(id, box, button) {
        button.disabled = true;
        setText(button, 'Making the clip: up to a minute…');
        try {
            const answer = await kit.post('clip', { episode: id });
            const old = box.querySelector('video');
            if (old) old.remove();
            const video = el('video', { controls: true, playsinline: true, preload: 'metadata',
                src: fileUrl(id, baseName(answer.file)) + '&t=' + Date.now() });
            box.appendChild(video);
            const words = [span(answer.seconds)];
            if (answer.open) words.push('the episode is still going on: this is what happened so far');
            else if (answer.partial) words.push('the first minute of the episode');
            const hint = box.querySelector('.clip-words') || box.appendChild(el('p', { class: 'hint clip-words' }));
            setText(hint, 'Clip of ' + words.join(', ') + '.');
            video.play().catch(() => { /* the browser waits for a tap */ });
            setText(button, 'Make the clip again');
        } catch (e) {
            kit.toast(kit.error(e), 'error');
            setText(button, 'Play the clip');
        }
        button.disabled = false;
    }

    function buildRow(id) {
        const row = { id, key: '', detailKey: '' };
        row.thumb = el('img', { class: 'thumb', alt: '', loading: 'lazy' });
        row.when = el('span', { class: 'episode-when' });
        row.pill = el('span', { class: 'pill' });
        row.seen = el('div', { class: 'episode-seen' });
        row.more = el('p', { class: 'hint' });
        row.line = el('button', { type: 'button', class: 'episode-line', 'aria-expanded': 'false' }, [
            row.thumb,
            el('div', { class: 'episode-words' }, [el('div', { class: 'camera-title' }, [row.when, row.pill]), row.seen, row.more]),
        ]);
        row.detail = el('div', { class: 'episode-detail' });
        row.detail.hidden = true;
        row.node = el('article', { class: 'card episode' }, [row.line, row.detail]);
        row.line.addEventListener('click', () => {
            if (opened.has(id)) opened.delete(id); else opened.add(id);
            row.detailKey = '';
            loadEpisodes();
        });
        return row;
    }

    function drawEpisodes(list) {
        const box = $('episode-list');
        const ids = list.map((episode) => episode.id);
        for (const id of Array.from(rows.keys())) {
            if (ids.includes(id)) continue;
            rows.get(id).node.remove();
            rows.delete(id);
            opened.delete(id);
        }
        let before = box.firstChild;
        for (const episode of list) {
            let row = rows.get(episode.id);
            if (!row) {
                row = buildRow(episode.id);
                rows.set(episode.id, row);
            }
            // Kept in the order of the list, the newest first.
            if (row.node !== before) box.insertBefore(row.node, before);
            before = row.node.nextSibling;

            const key = JSON.stringify([episode.ended, episode.views.length, episode.clip, episode.noClip, episode.told, episode.muted,
                episode.decided, episode.notes.length, episode.seen, episode.objects.length]);
            if (key !== row.key) {
                row.key = key;
                row.detailKey = '';
                setText(row.when, kit.time(episode.started));
                const [kind, word] = episodePill(episode);
                setPill(row.pill, kind, word);
                setText(row.seen, '"' + episode.label + '": ' + episode.seen);
                setText(row.more, (episode.open ? 'for ' + span(state ? state.time - episode.started : 0) + ' so far' : span(episode.ended - episode.started)) +
                    (episode.notes.length > 0 ? ' · ' + plural(episode.notes.length, 'note') + ' of Olaf' : ''));
                if (episode.views.length > 0 && !row.thumb.getAttribute('src')) row.thumb.src = fileUrl(episode.id, 'thumb.jpg');
            }
            const isOpen = opened.has(episode.id);
            row.line.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
            setHidden(row.detail, !isOpen);
            // A clip that is playing is not interrupted by a change in the episode.
            const video = row.detail.querySelector('video');
            const playing = video && !video.paused && !video.ended;
            if (isOpen && row.detailKey !== key && !playing) {
                row.detailKey = key;
                buildDetail(row, episode);
            }
        }
        setHidden($('episodes-empty'), list.length > 0);
        setText($('episode-count'), list.length > 0 ? plural(list.length, 'episode') : '');
    }

    async function loadEpisodes() {
        try {
            const data = await kit.get('episodes?hours=' + hours);
            drawEpisodes(data.episodes.slice().reverse());
        } catch (e) {
            if (e.status !== 503) kit.toast(kit.error(e), 'error');
        }
    }

    // --- Journal -----------------------------------------------------------------

    async function loadJournal() {
        let entries;
        try {
            entries = (await kit.get('journal?hours=24')).entries;
        } catch (e) {
            if (e.status !== 503) kit.toast(kit.error(e), 'error');
            return;
        }
        const key = entries.length + ':' + (entries.length > 0 ? entries[entries.length - 1].time : 0);
        if (key === journalDrawn) return;
        journalDrawn = key;
        const labels = {};
        if (state) for (const camera of state.cameras) labels[camera.name] = camera.label;
        $('journal-list').replaceChildren(...entries.slice().reverse().map((entry) => el('div', { class: 'journal-row' }, [
            el('span', { class: 'journal-when', text: kit.time(entry.time) }),
            el('span', { class: 'journal-text', text: (entry.camera ? '"' + (labels[entry.camera] || entry.camera) + '": ' : '') + entry.text }),
        ])));
        setHidden($('journal-empty'), entries.length > 0);
    }

    // --- The state, every few seconds --------------------------------------------

    function showProblem(text) {
        setHidden($('problem'), text === '');
        setText($('problem'), text);
    }

    async function ask() {
        if (asking) return;
        asking = true;
        try {
            state = await kit.get('state');
            document.body.classList.remove('loading', 'stopped');
            setHidden($('stopped'), true);
            setPill($('link'), state.detector.running ? 'good' : 'bad', state.detector.running ? 'Running' : 'Detector stopped');
            showProblem(state.detector.running ? '' :
                'The detector is not running: the cameras are recorded but not watched. See the log of the service in the dashboard.');
            drawCameras();
            if (tab === 'episodes') await loadEpisodes();
            if (tab === 'journal') await loadJournal();
        } catch (e) {
            document.body.classList.remove('loading');
            if (e.status === 503) {
                document.body.classList.add('stopped');
                setHidden($('stopped'), false);
                setText($('stopped-text'), kit.error(e));
                setPill($('link'), 'bad', 'Not running');
                showProblem('');
            } else {
                setPill($('link'), 'warn', 'No answer');
                showProblem(kit.error(e));
            }
        }
        asking = false;
    }

    function showTab(name) {
        tab = TABS.includes(name) ? name : 'cameras';
        for (const button of $('tabs').querySelectorAll('button')) {
            const current = button.dataset.tab === tab;
            button.classList.toggle('active', current);
            if (current) button.setAttribute('aria-current', 'true'); else button.removeAttribute('aria-current');
        }
        for (const other of TABS) setHidden($('tab-' + other), other !== tab);
        if (tab === 'cameras') for (const card of cards.values()) askPicture(card);
        ask();
    }

    $('tabs').addEventListener('click', (event) => {
        const button = event.target.closest('button[data-tab]');
        if (button) showTab(button.dataset.tab);
    });

    $('range').addEventListener('click', (event) => {
        const button = event.target.closest('button[data-hours]');
        if (!button) return;
        hours = Number(button.dataset.hours);
        for (const other of $('range').querySelectorAll('button')) other.setAttribute('aria-pressed', other === button ? 'true' : 'false');
        loadEpisodes();
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) return;
        ask();
        if (tab === 'cameras') for (const card of cards.values()) askPicture(card);
    });

    setInterval(() => { if (!document.hidden) ask(); }, POLL_MS);
    ask();
})();
