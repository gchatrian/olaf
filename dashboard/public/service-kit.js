// service-kit.js — what the page of a service uses to talk to its service.
//
// The dashboard serves the page of a service at /services/<id>/, from the folder
// "public" of the service, and gives every page this file and the style sheet of the
// dashboard:
//
//     <link rel="stylesheet" href="/app.css">
//     <script src="/service-kit.js"></script>
//     <script src="page.js"></script>
//
// A page is served with the same content security policy as the dashboard: scripts and
// styles come from files, never from the HTML itself (no <script> with code inside, no
// "style" or "onclick" attribute), and nothing is loaded from other sites. Text that
// comes from the service is shown with textContent, never as HTML: kit.el does so.
//
// This file defines window.kit:
//
//   kit.id                        the ID of the service, taken from the address of the page
//   kit.get(path)                 GET /services/<id>/api/<path>: a promise of the object the
//                                 service answers. When the session has ended, the browser
//                                 goes to the sign-in page.
//   kit.post(path, body)          the same with POST; body is an object, sent as JSON
//   kit.error(e)                  the sentence to show when a request failed. The error also
//                                 has "status" (0 when the dashboard did not answer) and
//                                 "errors" ({ field: sentence }, or null).
//   kit.toast(text, kind)         a short notice at the bottom of the page: 'ok' or 'error'
//   kit.confirm(text, yes)        a question in a dialog of the page: a promise of true or
//                                 false. "yes" is the word on the button that confirms
//                                 ("OK" when it is left out).
//   kit.time(seconds)             a moment in words: "today 07:30", "yesterday 19:02",
//                                 "3 Dec 06:00"
//   kit.ago(seconds)              how far a moment is: "2 minutes ago", "in 3 hours"
//   kit.el(tag, attrs, children)  a new element. attrs: "text" is its text, "class" its
//                                 classes, a function under "onclick", "oninput", ... listens
//                                 to that event, the rest are attributes (true: present;
//                                 false, null: absent). children: an element, a text, or a
//                                 list of them. A tag that starts with "svg:" is an SVG
//                                 element.
//
// A moment is a Unix time in seconds, as the services give it. "today" and "ago" are
// counted on the clock of Olaf's computer, read from its answers, so that a device with
// a wrong clock shows them correctly; hours and dates are in the time zone of the device.

'use strict';

(() => {
    const match = /^\/services\/([a-z][a-z0-9-]{1,23})\//.exec(location.pathname);
    const id = match ? match[1] : '';
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const SVG = 'http://www.w3.org/2000/svg';
    // Set as properties, after the children are in place: a <select> takes its value then.
    const PROPERTIES = ['value', 'checked', 'selected', 'disabled', 'hidden', 'readOnly', 'required'];

    let clockOffset = 0;     // clock of Olaf's computer minus the clock of this device, in milliseconds
    let toasts = null;
    let dialogs = 0;

    // --- Elements ---

    function append(node, children) {
        if (children === null || children === undefined || children === false) return;
        if (Array.isArray(children)) {
            for (const child of children) append(node, child);
            return;
        }
        node.appendChild(children instanceof Node ? children : document.createTextNode(String(children)));
    }

    function el(tag, attrs, children) {
        const node = tag.startsWith('svg:') ? document.createElementNS(SVG, tag.slice(4)) : document.createElement(tag);
        const later = [];
        for (const name of Object.keys(attrs || {})) {
            const value = attrs[name];
            if (name === 'text') {
                if (value !== null && value !== undefined) node.textContent = String(value);
            } else if (name.startsWith('on')) {
                if (typeof value === 'function') node.addEventListener(name.slice(2), value);
            } else if (PROPERTIES.includes(name) && name in node) {
                later.push(name);
            } else if (value !== null && value !== undefined && value !== false) {
                node.setAttribute(name, value === true ? '' : String(value));
            }
        }
        append(node, children);
        for (const name of later) {
            const value = attrs[name];
            node[name] = name === 'value' ? (value === null || value === undefined ? '' : String(value)) : Boolean(value);
        }
        return node;
    }

    // --- Requests ---

    function failure(message, status, errors) {
        const error = new Error(message);
        error.status = status;
        error.errors = errors && typeof errors === 'object' ? errors : null;
        return error;
    }

    async function request(method, path, body) {
        const options = { method, credentials: 'same-origin', headers: {} };
        if (method === 'POST') {
            options.headers['Content-Type'] = 'application/json';
            options.headers['X-Olaf-Dashboard'] = '1';
            options.body = JSON.stringify(body || {});
        }
        let response;
        try {
            response = await fetch('/services/' + id + '/api/' + String(path).replace(/^\/+/, ''), options);
        } catch (e) {
            throw failure('The dashboard does not answer. Check that Olaf\'s computer is on and reachable.', 0);
        }
        const date = Date.parse(response.headers.get('Date') || '');
        if (!isNaN(date)) clockOffset = date - Date.now();
        if (response.status === 401) {
            // The session has ended: the sign-in page takes over, and nothing more happens here.
            location.assign('/');
            return new Promise(() => {});
        }
        let data = {};
        try {
            data = await response.json();
        } catch (e) {
            data = {};
        }
        if (!response.ok) throw failure(data.error || 'Error ' + response.status + '.', response.status, data.errors);
        return data;
    }

    function errorText(e) {
        return (e && e.message) || 'The request failed.';
    }

    // --- Notices and questions ---

    function toastArea() {
        if (!toasts && document.body) {
            toasts = el('div', { class: 'toasts', 'aria-live': 'polite' });
            document.body.appendChild(toasts);
        }
        return toasts;
    }

    function toast(text, kind) {
        const area = toastArea();
        if (!area) return;
        const error = kind === 'error';
        const note = el('div', { class: 'toast' + (error ? ' error' : ''), role: error ? 'alert' : null, text });
        note.addEventListener('click', () => note.remove());
        area.appendChild(note);
        while (area.childNodes.length > 4) area.removeChild(area.firstChild);
        setTimeout(() => note.remove(), error ? 9000 : 4500);
    }

    function confirm(text, yes) {
        return new Promise((resolve) => {
            const dialog = document.createElement('dialog');
            if (typeof dialog.showModal !== 'function') {
                resolve(window.confirm(text));      // a browser without dialogs of its own
                return;
            }
            const textId = 'kit-dialog-' + (++dialogs);
            const cancel = el('button', { type: 'button', text: 'Cancel', onclick: () => dialog.close('no') });
            const ok = el('button', { type: 'button', class: 'primary', text: yes || 'OK', onclick: () => dialog.close('yes') });
            dialog.className = 'dialog';
            dialog.setAttribute('role', 'alertdialog');
            dialog.setAttribute('aria-label', 'Confirmation');
            dialog.setAttribute('aria-describedby', textId);
            append(dialog, [
                el('p', { class: 'dialog-text', id: textId, text }),
                el('div', { class: 'actions' }, [ok, cancel]),
            ]);
            // Closed by a button or by the Escape key, which leaves the answer empty.
            dialog.addEventListener('close', () => {
                dialog.remove();
                resolve(dialog.returnValue === 'yes');
            });
            document.body.appendChild(dialog);
            dialog.showModal();
            cancel.focus();     // the answer that changes nothing is the one a stray key gives
        });
    }

    // --- Moments ---

    function moment(seconds) {
        if (seconds === null || seconds === undefined || seconds === '') return NaN;
        const value = Number(seconds);
        return isFinite(value) && value > 0 ? value : NaN;
    }

    function two(n) { return String(n).padStart(2, '0'); }

    function dayOf(date) {
        return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
    }

    function time(seconds) {
        const value = moment(seconds);
        if (isNaN(value)) return '';
        const date = new Date(value * 1000);
        const now = new Date(Date.now() + clockOffset);
        const clock = two(date.getHours()) + ':' + two(date.getMinutes());
        const days = dayOf(date) - dayOf(now);
        if (days === 0) return 'today ' + clock;
        if (days === -1) return 'yesterday ' + clock;
        if (days === 1) return 'tomorrow ' + clock;
        const year = date.getFullYear() === now.getFullYear() ? '' : ' ' + date.getFullYear();
        return date.getDate() + ' ' + MONTHS[date.getMonth()] + year + ' ' + clock;
    }

    function count(n, word) {
        return n + ' ' + word + (n === 1 ? '' : 's');
    }

    function ago(seconds) {
        const value = moment(seconds);
        if (isNaN(value)) return '';
        const passed = Math.round((Date.now() + clockOffset) / 1000 - value);
        const size = Math.abs(passed);
        let text;
        if (size < 5) return 'just now';
        if (size < 60) text = count(size, 'second');
        else if (size < 3600) text = count(Math.floor(size / 60), 'minute');
        else if (size < 86400) text = count(Math.floor(size / 3600), 'hour');
        else text = count(Math.floor(size / 86400), 'day');
        return passed < 0 ? 'in ' + text : text + ' ago';
    }

    if (document.body) toastArea();
    else document.addEventListener('DOMContentLoaded', toastArea);

    window.kit = Object.freeze({
        id,
        get: (path) => request('GET', path),
        post: (path, body) => request('POST', path, body),
        error: errorText,
        toast,
        confirm,
        time,
        ago,
        el,
    });
})();
