// tracker.js — follows the objects of one camera from frame to frame.
//
// The detector reports what it finds in each frame, with no memory. This module
// gives each object an identity that lasts while it is in view, and tells apart
// what is happening from what is merely there:
//   - an object counts after it was found in a few frames in a row;
//   - an object that does not move is "parked" after a while: a car in the drive,
//     a person on a poster. It stops counting until it moves again;
//   - what is in view when the camera starts is taken as parked from the start.
// "Active" objects are the ones that count: an episode lasts while there are any.

'use strict';

// Labels that the model mixes up from one frame to the next: one object for the tracker.
const GROUPS = { car: 'vehicle', truck: 'vehicle', bus: 'vehicle' };

const CONFIRM_HITS = 3;            // frames before an object counts
const MISSING_SECONDS = 2;         // an active object not found for this long is gone
const PARKED_MEMORY_SECONDS = 1800;    // a parked object not found for this long is forgotten
const STARTUP_SECONDS = 10;        // what appears this soon after the start was already there
const FRESH_SECONDS = 1;           // an object counts in a frame if it was found this recently
const HISTORY = 40;                // positions remembered for each object
const MOVE_FRACTION = 0.35;        // of the smaller side of the box: a larger shift is a movement
const GROW_FRACTION = 0.4;         // a change of area larger than this is a movement too
const KEEP_FACTOR = 0.6;           // an object already followed is kept down to this part of the lowest score
const INSIDE_FRACTION = 0.7;       // two boxes of the same kind, one this much inside the other, are one object

// Seconds without movement after which an object is parked.
const PARK_AFTER = { vehicle: 20, person: 180 };
const PARK_AFTER_OTHER = 60;

function groupOf(label) { return GROUPS[label] || label; }

function centre(box) { return { x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2 }; }

function area(box) { return Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]); }

function overlap(a, b) {
    const width = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
    const height = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    if (width <= 0 || height <= 0) return 0;
    const shared = width * height;
    return shared / (area(a) + area(b) - shared);
}

// How much of the smaller box lies inside the other, from 0 to 1.
function inside(a, b) {
    const width = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
    const height = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    const smaller = Math.min(area(a), area(b));
    if (width <= 0 || height <= 0 || smaller <= 0) return 0;
    return width * height / smaller;
}

// The detector can report one thing twice, as the whole and as a part of it (a
// person and the same person from the waist up): of two objects of the same
// group, one mostly inside the other, the one with the better score is kept.
function single(objects) {
    const kept = [];
    for (const object of objects.slice().sort((a, b) => b.score - a.score)) {
        const double = kept.some((other) => groupOf(other.label) === groupOf(object.label) && inside(other.box, object.box) >= INSIDE_FRACTION);
        if (!double) kept.push(object);
    }
    return kept;
}

// Where a box is in the picture, in words.
function place(box) {
    const c = centre(box);
    const column = c.x < 1 / 3 ? 'left' : c.x > 2 / 3 ? 'right' : 'centre';
    const row = c.y < 1 / 3 ? 'top' : c.y > 2 / 3 ? 'bottom' : 'middle';
    if (column === 'centre' && row === 'middle') return 'centre';
    if (column === 'centre') return row;
    if (row === 'middle') return column;
    return row + ' ' + column;
}

function atEdge(box) {
    return box[0] < 0.02 || box[1] < 0.02 || box[2] > 0.98 || box[3] > 0.98;
}

// createTracker({ minScore, watched }) : minScore is a fraction, watched(label) says
// whether a label is followed.
function createTracker(options) {
    const minScore = options.minScore;
    const keepScore = minScore * KEEP_FACTOR;
    let tracks = [];
    let next = 1;
    let started = null;

    function moved(track, box) {
        const c = centre(box);
        const side = Math.min(box[2] - box[0], box[3] - box[1]);
        const shift = Math.hypot(c.x - track.anchor.x, c.y - track.anchor.y);
        const size = area(box);
        const change = track.anchorArea > 0 ? Math.abs(size - track.anchorArea) / track.anchorArea : 0;
        return shift > side * MOVE_FRACTION || change > GROW_FRACTION;
    }

    // update(time, objects) : one frame. Returns the active objects.
    function update(time, objects) {
        if (started === null) started = time;
        const found = single(objects.filter((object) => options.watched(object.label) && object.score >= keepScore));

        // The best pairs first: each object of the frame goes to at most one track.
        const pairs = [];
        tracks.forEach((track, t) => {
            found.forEach((object, o) => {
                if (groupOf(object.label) !== track.group) return;
                const shared = overlap(track.box, object.box);
                const a = centre(track.box);
                const b = centre(object.box);
                const reach = Math.sqrt(Math.max(area(track.box), area(object.box)));
                const near = Math.hypot(a.x - b.x, a.y - b.y) < reach * 0.6;
                if (shared >= 0.15 || near) pairs.push({ t, o, value: shared + (near ? 0.01 : 0) });
            });
        });
        pairs.sort((a, b) => b.value - a.value);
        const takenTracks = new Set();
        const takenObjects = new Set();
        for (const pair of pairs) {
            if (takenTracks.has(pair.t) || takenObjects.has(pair.o)) continue;
            takenTracks.add(pair.t);
            takenObjects.add(pair.o);
            const track = tracks[pair.t];
            const object = found[pair.o];
            if (moved(track, object.box)) {
                track.anchor = centre(object.box);
                track.anchorArea = area(object.box);
                track.movedAt = time;
                track.parked = false;
            }
            track.box = object.box;
            track.last = time;
            track.hits += 1;
            track.labels[object.label] = (track.labels[object.label] || 0) + 1;
            if (track.labels[object.label] > (track.labels[track.label] || 0)) track.label = object.label;
            if (object.score > track.best.score) track.best = { score: object.score, time, box: object.box };
            track.history.push({ time, box: object.box });
            if (track.history.length > HISTORY) track.history.shift();
            if (!track.confirmed && track.hits >= CONFIRM_HITS) track.confirmed = true;
        }

        found.forEach((object, o) => {
            if (takenObjects.has(o) || object.score < minScore) return;
            const background = time - started < STARTUP_SECONDS;
            tracks.push({
                id: next++,
                label: object.label,
                labels: { [object.label]: 1 },
                group: groupOf(object.label),
                box: object.box,
                first: time,
                firstBox: object.box,
                last: time,
                hits: 1,
                confirmed: false,
                anchor: centre(object.box),
                anchorArea: area(object.box),
                movedAt: time,
                parked: background,
                background,
                best: { score: object.score, time, box: object.box },
                history: [{ time, box: object.box }],
            });
        });

        tracks = tracks.filter((track) => time - track.last <= (track.parked ? PARKED_MEMORY_SECONDS : MISSING_SECONDS));
        for (const track of tracks) {
            const limit = PARK_AFTER[track.group] || PARK_AFTER_OTHER;
            if (!track.parked && time - track.movedAt > limit) track.parked = true;
        }
        return tracks.filter((track) => track.confirmed && !track.parked && time - track.last <= FRESH_SECONDS);
    }

    // The position of an object at a moment, from what is remembered of it, or null.
    function boxAt(track, time, tolerance) {
        let best = null;
        for (const point of track.history) {
            const distance = Math.abs(point.time - time);
            if (distance <= tolerance && (best === null || distance < best.distance)) best = { distance, box: point.box };
        }
        return best ? best.box : null;
    }

    function reset() {
        tracks = [];
        started = null;
    }

    return {
        update,
        boxAt,
        reset,
        parked: () => tracks.filter((track) => track.parked && track.confirmed).length,
    };
}

module.exports = { createTracker, place, atEdge, groupOf };
