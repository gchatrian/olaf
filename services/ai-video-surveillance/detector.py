# detector.py - the detector of the AI Video Surveillance service.
#
# Started by the process of the service. It owns the Hailo device: it loads one
# detection model, reads the frames of every camera through an ffmpeg process of
# its own, runs them on the device and reports the objects it finds. It decides
# nothing: which objects matter, and when Olaf is told, is the work of the service.
#
# Usage: python3 detector.py --model FILE.hef [--min-score 0.3]
#
# Commands, one JSON object per line on standard input:
#   {"op": "add", "camera": "gate", "input": "/path/gate.ffconcat", "fps": 5}
#   {"op": "remove", "camera": "gate"}
#   {"op": "stop"}
# "input" is a file in the ffconcat form that names the stream to read. The address
# of a camera contains its password: ffmpeg reads it from that file, so that it
# never appears in a command line, which the other users of the computer can see.
# With "recording": true the input is a video file, read at its own speed in a loop.
# An "add" for a camera that is already there replaces it.
#
# Reports, one JSON object per line on standard output:
#   {"type": "ready", "model": "yolov8m", "size": 640}
#   {"type": "camera", "camera": "gate", "state": "connected", "width": 640, "height": 360}
#   {"type": "camera", "camera": "gate", "state": "lost", "reason": "..."}
#   {"type": "frame", "camera": "gate", "time": 1765362000.12, "objects": [
#       {"label": "person", "score": 0.94, "box": [0.17, 0.37, 0.36, 0.84]}]}
#   {"type": "stats", "inference_ms": 27.3, "cameras": {"gate": {"frames": 50, "skipped": 0}}}
#   {"type": "error", "message": "..."}
# A box is [left, top, right, bottom], in fractions of the width and of the height
# of the picture. "skipped" counts the frames that arrived while the device was
# busy and were replaced by a newer one.
#
# The process ends when it is told to stop or when standard input is closed, with
# exit code 0. It ends with exit code 2, after an "error" report, when it cannot
# work at all (no device, no model): starting it again would not help.

import argparse
import contextlib
import json
import os
import re
import signal
import subprocess
import sys
import threading
import time

# HailoRT writes a log file in the current folder unless it is told not to.
os.environ.setdefault('HAILORT_LOGGER_PATH', 'NONE')

PAD = 114                   # the grey around a picture that is not square
RUN_TIMEOUT_MS = 10000
STALL_SECONDS = 20          # no frame for this long: the stream is read again
RETRY_SECONDS = (2, 5, 10, 20, 30)
STATS_SECONDS = 10
NAME_MAX = 64
PROTOCOLS = 'file,crypto,data,rtsp,rtp,rtcp,udp,tcp,tls'

# The 80 classes of the COCO dataset, in the order of the models trained on it.
LABELS = (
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
)

_out = threading.Lock()


class Stop(Exception):
    """Raised in the main thread when the process is asked to end."""


def emit(report):
    line = json.dumps(report, separators=(',', ':'))
    try:
        with _out:
            sys.stdout.write(line + '\n')
            sys.stdout.flush()
    except (BrokenPipeError, ValueError):
        # Nobody reads any more: the service is gone.
        os._exit(0)


def fatal(message):
    emit({'type': 'error', 'message': message})
    sys.exit(2)


try:
    import numpy as np
except ImportError:
    fatal('the numpy package for Python is not installed')


def clean(text):
    """One line fit for a log: an address may carry a password and is left out."""
    text = re.sub(r'[A-Za-z][A-Za-z0-9+.-]*://\S+', '(address)', text)
    return ' '.join(text.split())[:200]


class Camera:
    """One stream: an ffmpeg process that decodes it, and the latest frame it gave."""

    def __init__(self, name, source, fps, recording, size, wake):
        self.name = name
        self.source = source
        self.fps = fps
        self.recording = recording
        self.size = size
        self.wake = wake
        self.lock = threading.Lock()
        self.latest = None          # (time, picture) not examined yet
        self.frames = 0
        self.skipped = 0
        self.connected = False
        self.lost = False           # the loss was already reported
        self.process = None
        self.since = 0.0            # when the process started or gave its last frame
        self.silent = False         # the process was ended because it gave no frame
        self.closing = threading.Event()
        self.thread = threading.Thread(target=self._run, name='camera-' + name, daemon=True)

    def start(self):
        self.thread.start()

    def close(self):
        self.closing.set()
        self._kill()

    def take(self):
        with self.lock:
            item, self.latest = self.latest, None
            return item

    def counts(self):
        with self.lock:
            counts = {'frames': self.frames, 'skipped': self.skipped}
            self.frames = self.skipped = 0
            return counts

    def stalled(self, now):
        process = self.process
        return process is not None and process.poll() is None and now - self.since > STALL_SECONDS

    def restart(self):
        self.silent = True
        self._kill()

    def _kill(self):
        process = self.process
        if process is not None and process.poll() is None:
            with contextlib.suppress(OSError):
                process.kill()

    def _command(self):
        command = ['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error']
        if self.recording:
            command += ['-re', '-stream_loop', '-1']
        command += [
            '-f', 'concat', '-safe', '0', '-protocol_whitelist', PROTOCOLS, '-i', self.source,
            '-map', '0:v:0', '-an', '-sn', '-dn',
            '-vf', 'fps=%g,scale=%d:%d:force_original_aspect_ratio=decrease:force_divisible_by=2'
                   % (self.fps, self.size, self.size),
            '-f', 'image2pipe', '-c:v', 'ppm', 'pipe:1',
        ]
        return command

    def _run(self):
        attempt = 0
        while not self.closing.is_set():
            reason = self._read()
            if self.closing.is_set():
                break
            if self.connected:
                attempt = 0
            if self.connected or not self.lost:
                emit({'type': 'camera', 'camera': self.name, 'state': 'lost', 'reason': reason})
            self.connected = False
            self.lost = True
            self.closing.wait(RETRY_SECONDS[min(attempt, len(RETRY_SECONDS) - 1)])
            attempt += 1

    def _read(self):
        """Reads the stream until it ends. Returns the reason, in a few words."""
        try:
            process = subprocess.Popen(self._command(), stdin=subprocess.DEVNULL,
                                       stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        except OSError as e:
            return 'cannot start ffmpeg (%s)' % (e.strerror or e)
        self.since = time.monotonic()
        self.silent = False
        self.process = process
        if self.closing.is_set():
            self._kill()
        errors = []
        drain = threading.Thread(target=self._drain, args=(process.stderr, errors), daemon=True)
        drain.start()
        reason = ''
        try:
            while True:
                picture = self._picture(process.stdout)
                if picture is None or self.closing.is_set():
                    break
                with self.lock:
                    if self.latest is not None:
                        self.skipped += 1
                    self.latest = (time.time(), picture)
                    self.frames += 1
                self.since = time.monotonic()
                if not self.connected:
                    self.connected = True
                    self.lost = False
                    emit({'type': 'camera', 'camera': self.name, 'state': 'connected',
                          'width': picture.shape[1], 'height': picture.shape[0]})
                self.wake.set()
        except ValueError as e:
            reason = str(e)
        finally:
            self._kill()
            process.wait()
            drain.join(2)
            process.stdout.close()
            self.process = None
        if self.silent:
            return 'no frame for %d seconds' % STALL_SECONDS
        if not reason and errors:
            reason = clean(errors[-1])
        return reason or 'the stream ended'

    def _picture(self, stream):
        """The next picture, written by ffmpeg in the PPM form: a header, then the pixels."""
        header = stream.readline()
        if not header:
            return None
        if header != b'P6\n':
            raise ValueError('unexpected data from ffmpeg')
        try:
            width, height = (int(word) for word in stream.readline().split())
            depth = int(stream.readline())
        except ValueError:
            raise ValueError('unexpected data from ffmpeg') from None
        if depth != 255 or not 0 < width <= self.size or not 0 < height <= self.size:
            raise ValueError('unexpected picture size from ffmpeg')
        data = stream.read(width * height * 3)
        if len(data) < width * height * 3:
            return None
        return np.frombuffer(data, dtype=np.uint8).reshape(height, width, 3)

    @staticmethod
    def _drain(stream, lines):
        for line in stream:
            text = line.decode('utf-8', 'replace').strip()
            if text:
                del lines[:-4]
                lines.append(text)
        stream.close()


class Detector:
    def __init__(self, path, min_score):
        self.min_score = min_score
        self.cameras = {}
        self.cameras_lock = threading.Lock()
        self.wake = threading.Event()
        self.stopping = threading.Event()
        self.failure = None
        self.resources = contextlib.ExitStack()
        self.elapsed = []
        self.stats_at = time.monotonic() + STATS_SECONDS

        try:
            from hailo_platform import VDevice, FormatType
        except ImportError:
            fatal('the HailoRT package for Python (hailo_platform) is not installed')
        if not os.path.isfile(path):
            fatal('the model file ' + path + ' was not found')
        try:
            vdevice = self.resources.enter_context(VDevice())
            model = vdevice.create_infer_model(path)
            shape = tuple(model.input().shape)
            if len(shape) != 3 or shape[0] != shape[1] or shape[2] != 3 or not model.output().is_nms:
                fatal('the model file ' + path + ' is not a detection model with its own post-processing')
            model.output().set_format_type(FormatType.FLOAT32)
            self.size = shape[0]
            self.name = model.input().name.split('/')[0]
            self.configured = self.resources.enter_context(model.configure())
            self.bindings = self.configured.create_bindings()
            self.input = np.full(shape, PAD, dtype=np.uint8)
            self.bindings.input().set_buffer(self.input)
            self.bindings.output().set_buffer(np.empty(model.output().shape, dtype=np.float32))
        except SystemExit:
            self.resources.close()
            raise
        except Exception as e:
            self.resources.close()
            # HailoRT ends its messages by pointing to a log file that is not written.
            reason = clean(str(e)).split('. See hailort.log')[0]
            fatal('cannot use the Hailo device with the model ' + path + ' (' + reason + ')')
        self.thread = threading.Thread(target=self._loop, name='inference')

    # --- commands ---------------------------------------------------------

    def add(self, command):
        name = command.get('camera')
        source = command.get('input')
        fps = command.get('fps', 5)
        if not isinstance(name, str) or not 0 < len(name) <= NAME_MAX:
            return 'an "add" needs the name of the camera'
        if not isinstance(source, str) or not os.path.isfile(source):
            return 'the input file of the camera "' + name + '" was not found'
        if isinstance(fps, bool) or not isinstance(fps, (int, float)) or not 0.1 <= fps <= 30:
            return 'the frames per second of the camera "' + name + '" must be between 0.1 and 30'
        self.remove(name)
        camera = Camera(name, source, fps, command.get('recording') is True, self.size, self.wake)
        with self.cameras_lock:
            self.cameras[name] = camera
        camera.start()
        return None

    def remove(self, name):
        with self.cameras_lock:
            camera = self.cameras.pop(name, None)
        if camera is not None:
            camera.close()

    def close(self):
        self.stopping.set()
        self.wake.set()
        with self.cameras_lock:
            cameras = list(self.cameras.values())
            self.cameras.clear()
        for camera in cameras:
            camera.close()
        if self.thread.is_alive():
            self.thread.join(RUN_TIMEOUT_MS / 1000 + 2)
        for camera in cameras:
            camera.thread.join(5)
        self.resources.close()

    # --- inference --------------------------------------------------------

    def _loop(self):
        try:
            while not self.stopping.is_set():
                self.wake.wait(1.0)
                self.wake.clear()
                busy = True
                while busy and not self.stopping.is_set():
                    busy = False
                    with self.cameras_lock:
                        cameras = list(self.cameras.values())
                    for camera in cameras:
                        item = camera.take()
                        if item is not None:
                            busy = True
                            self._examine(camera, item[0], item[1])
                now = time.monotonic()
                with self.cameras_lock:
                    cameras = list(self.cameras.values())
                for camera in cameras:
                    if camera.stalled(now):
                        camera.restart()
                if now >= self.stats_at:
                    self._stats(cameras)
                    self.stats_at = now + STATS_SECONDS
        except Exception as e:
            self.failure = clean(str(e)) or type(e).__name__
            # Wakes the main thread, which is waiting for a command.
            os.kill(os.getpid(), signal.SIGTERM)

    def _examine(self, camera, stamp, picture):
        size = self.size
        height, width = picture.shape[:2]
        top = (size - height) // 2
        left = (size - width) // 2
        self.input[:] = PAD
        self.input[top:top + height, left:left + width] = picture

        started = time.monotonic()
        self.configured.run([self.bindings], RUN_TIMEOUT_MS)
        self.elapsed.append(time.monotonic() - started)

        objects = []
        # One array for each class, with one row for each object: top, left, bottom,
        # right in fractions of the square given to the model, then the score.
        for index, rows in enumerate(self.bindings.output().get_buffer()):
            for y0, x0, y1, x1, score in rows:
                if score < self.min_score:
                    continue
                box = ((x0 * size - left) / width, (y0 * size - top) / height,
                       (x1 * size - left) / width, (y1 * size - top) / height)
                objects.append({
                    'label': LABELS[index] if index < len(LABELS) else 'class ' + str(index),
                    'score': round(float(score), 2),
                    'box': [round(min(1.0, max(0.0, float(value))), 4) for value in box],
                })
        objects.sort(key=lambda found: -found['score'])
        emit({'type': 'frame', 'camera': camera.name, 'time': round(stamp, 2), 'objects': objects})

    def _stats(self, cameras):
        elapsed, self.elapsed = self.elapsed, []
        report = {'type': 'stats', 'cameras': {camera.name: camera.counts() for camera in cameras}}
        if elapsed:
            report['inference_ms'] = round(sum(elapsed) / len(elapsed) * 1000, 1)
        emit(report)


def on_signal(signum, frame):
    raise Stop()


def main():
    parser = argparse.ArgumentParser(description='The detector of the AI Video Surveillance service.')
    parser.add_argument('--model', required=True, help='the model file (.hef) for the Hailo device')
    parser.add_argument('--min-score', type=float, default=0.3,
                        help='objects with a lower score are not reported (default: 0.3)')
    options = parser.parse_args()

    detector = Detector(options.model, options.min_score)
    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)
    try:
        detector.thread.start()
        emit({'type': 'ready', 'model': detector.name, 'size': detector.size})
        for line in sys.stdin:
            if not line.strip():
                continue
            try:
                command = json.loads(line)
                if not isinstance(command, dict):
                    raise ValueError
            except ValueError:
                emit({'type': 'error', 'message': 'a command is not a JSON object'})
                continue
            op = command.get('op')
            if op == 'add':
                problem = detector.add(command)
                if problem:
                    emit({'type': 'error', 'message': problem})
            elif op == 'remove':
                detector.remove(command.get('camera'))
            elif op == 'stop':
                break
            else:
                emit({'type': 'error', 'message': 'unknown command'})
    except Stop:
        pass
    finally:
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        detector.close()
    if detector.failure:
        emit({'type': 'error', 'message': 'the Hailo device stopped answering (' + detector.failure + ')'})
        sys.exit(1)


if __name__ == '__main__':
    main()
