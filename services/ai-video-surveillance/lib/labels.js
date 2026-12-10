// labels.js — the objects that the detection model knows: the 80 classes of the
// COCO dataset. The detector reports them with these names.

'use strict';

const LABELS = [
    'person', 'bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck', 'boat',
    'traffic light', 'fire hydrant', 'stop sign', 'parking meter', 'bench', 'bird', 'cat', 'dog',
    'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe', 'backpack', 'umbrella',
    'handbag', 'tie', 'suitcase', 'frisbee', 'skis', 'snowboard', 'sports ball', 'kite',
    'baseball bat', 'baseball glove', 'skateboard', 'surfboard', 'tennis racket', 'bottle',
    'wine glass', 'cup', 'fork', 'knife', 'spoon', 'bowl', 'banana', 'apple', 'sandwich', 'orange',
    'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair', 'couch', 'potted plant',
    'bed', 'dining table', 'toilet', 'tv', 'laptop', 'mouse', 'remote', 'keyboard', 'cell phone',
    'microwave', 'oven', 'toaster', 'sink', 'refrigerator', 'book', 'clock', 'vase', 'scissors',
    'teddy bear', 'hair drier', 'toothbrush',
];

// parseObjects(text) : a list written as "person, car, dog". Returns
// { list } or { error }, the error as a sentence.
function parseObjects(text) {
    const list = [];
    for (const word of String(text).split(',')) {
        const label = word.trim().toLowerCase().replace(/\s+/g, ' ');
        if (!label) continue;
        if (!LABELS.includes(label)) {
            return { error: '"' + label.slice(0, 40) + '" is not an object the model knows. Some that it knows: person, car, truck, bus, motorcycle, bicycle, dog, cat, bird, horse.' };
        }
        if (!list.includes(label)) list.push(label);
    }
    if (list.length === 0) return { error: 'At least one object is needed, such as person.' };
    return { list };
}

function plural(label, count) {
    if (count === 1) return '1 ' + label;
    if (label === 'person') return count + ' people';
    return count + ' ' + label + (/(s|x|ch|sh)$/.test(label) ? 'es' : 's');
}

module.exports = { LABELS, parseObjects, plural };
