"""
ANPR worker — RTSP → vehicle detect → plate crop → OCR → POST to backend.

Modules:
  1. RTSP integration  : cv2.VideoCapture with reconnect loop
  2. ANPR processing   : YOLO vehicle detector + cascade/contour plate ROI + EasyOCR
  3. Toll trigger      : POST detection to /api/anpr/detect (backend handles FASTag + deduction)
"""
import os, re, time, io, sys, logging, threading
from collections import deque
from datetime import datetime

import cv2
import numpy as np
import requests
from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), '.env'))

RTSP_URL        = os.environ.get('RTSP_URL', '0')          # '0' → local webcam for testing
BACKEND_URL     = os.environ.get('BACKEND_URL', 'http://localhost:3000').rstrip('/')
INGEST_KEY      = os.environ.get('ANPR_INGEST_KEY', 'dev-anpr-key')
LANE            = os.environ.get('LANE', 'Lane 1')
CAMERA_ID       = int(os.environ.get('CAMERA_ID', '1'))
DEDUP_WINDOW    = int(os.environ.get('DEDUP_WINDOW', '8'))
MIN_CONF        = float(os.environ.get('MIN_CONF', '0.55'))

logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s')
log = logging.getLogger('anpr')


# ----- Module 1: RTSP -----
class RtspStream:
    def __init__(self, url):
        self.url = url
        self.cap = None
        self.open()

    def open(self):
        src = 0 if self.url == '0' else self.url
        self.cap = cv2.VideoCapture(src, cv2.CAP_FFMPEG if isinstance(src, str) else 0)
        if isinstance(src, str):
            self.cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        if self.cap.isOpened():
            log.info('camera open: %s', self.url)
            _post_event('connect', f'opened {self.url}')
        else:
            log.warning('camera failed to open: %s', self.url)
            _post_event('error', f'open failed {self.url}')

    def read(self):
        if not self.cap or not self.cap.isOpened():
            return False, None
        return self.cap.read()

    def reconnect(self):
        log.warning('reconnecting RTSP …')
        _post_event('reconnect', self.url)
        try: self.cap.release()
        except Exception: pass
        time.sleep(2)
        self.open()


def _post_event(event, detail=''):
    try:
        requests.post(f'{BACKEND_URL}/api/anpr/camera-event',
                      json={'camera_id': CAMERA_ID, 'event': event, 'detail': detail},
                      headers={'X-Ingest-Key': INGEST_KEY}, timeout=3)
    except Exception as e:
        log.debug('camera-event post failed: %s', e)


# ----- Module 2: ANPR -----
# Lazy-init heavy models so import is cheap.
_yolo = None
_ocr  = None

def yolo():
    global _yolo
    if _yolo is None:
        from ultralytics import YOLO
        _yolo = YOLO('yolov8n.pt')   # auto-downloads on first run
    return _yolo

def ocr():
    global _ocr
    if _ocr is None:
        import easyocr
        _ocr = easyocr.Reader(['en'], gpu=False)
    return _ocr


VEHICLE_CLASSES = {2, 3, 5, 7}  # COCO: car, motorbike, bus, truck
PLATE_RE = re.compile(r'^[A-Z]{2}[0-9]{1,2}[A-Z]{1,3}[0-9]{3,4}$')

def detect_vehicles(frame):
    r = yolo().predict(frame, verbose=False, conf=0.4)[0]
    boxes = []
    for b in r.boxes:
        cls = int(b.cls[0])
        if cls in VEHICLE_CLASSES:
            x1,y1,x2,y2 = map(int, b.xyxy[0].tolist())
            boxes.append((x1,y1,x2,y2, float(b.conf[0])))
    return boxes

def find_plate_roi(vehicle_crop):
    """Heuristic plate localiser: edges + contour aspect ratio.
    Good enough for clean front/rear shots; swap in a dedicated plate detector
    (e.g. yolov8-license-plate weights) for production accuracy.
    """
    gray = cv2.cvtColor(vehicle_crop, cv2.COLOR_BGR2GRAY)
    gray = cv2.bilateralFilter(gray, 11, 17, 17)
    edged = cv2.Canny(gray, 30, 200)
    cnts, _ = cv2.findContours(edged, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)
    cnts = sorted(cnts, key=cv2.contourArea, reverse=True)[:10]
    for c in cnts:
        peri = cv2.arcLength(c, True)
        approx = cv2.approxPolyDP(c, 0.018 * peri, True)
        if len(approx) == 4:
            x,y,w,h = cv2.boundingRect(approx)
            ar = w / float(h) if h else 0
            if 2.0 <= ar <= 6.0 and w > 60:
                return vehicle_crop[y:y+h, x:x+w]
    return None

def normalise_plate(text):
    t = re.sub(r'[^A-Z0-9]', '', text.upper())
    return t

def ocr_plate(plate_img):
    if plate_img is None or plate_img.size == 0:
        return None, 0.0
    res = ocr().readtext(plate_img, detail=1, paragraph=False)
    if not res: return None, 0.0
    res.sort(key=lambda r: -r[2])
    text, conf = res[0][1], float(res[0][2])
    plate = normalise_plate(text)
    if len(plate) < 6: return None, conf
    return plate, conf


# ----- Module 3: ingest -----
def post_detection(plate, conf, plate_img):
    ok, buf = cv2.imencode('.jpg', plate_img, [cv2.IMWRITE_JPEG_QUALITY, 88])
    files = {'plate_image': (f'{plate}.jpg', buf.tobytes(), 'image/jpeg')} if ok else None
    data  = {
        'plate': plate, 'cls': 'Car / Jeep', 'lane': LANE,
        'camera_id': CAMERA_ID, 'confidence': f'{conf:.3f}', 'speed': '0',
    }
    try:
        r = requests.post(f'{BACKEND_URL}/api/anpr/detect',
                          data=data, files=files,
                          headers={'X-Ingest-Key': INGEST_KEY}, timeout=10)
        if r.ok:
            log.info('detect %s → %s', plate, r.json().get('txn',{}).get('status'))
        else:
            log.warning('detect post %s: %s', r.status_code, r.text[:200])
    except Exception as e:
        log.warning('detect post failed: %s', e)


# ----- main loop -----
def main():
    stream = RtspStream(RTSP_URL)
    recent = {}   # plate -> last_seen_ts

    fail = 0
    while True:
        ok, frame = stream.read()
        if not ok or frame is None:
            fail += 1
            if fail > 30:
                _post_event('disconnect', 'no frames')
                stream.reconnect()
                fail = 0
            time.sleep(0.1)
            continue
        fail = 0

        for (x1,y1,x2,y2,vc) in detect_vehicles(frame):
            crop = frame[max(0,y1):y2, max(0,x1):x2]
            if crop.size == 0: continue
            plate_img = find_plate_roi(crop)
            if plate_img is None: continue
            plate, conf = ocr_plate(plate_img)
            if not plate or conf < MIN_CONF: continue

            now = time.time()
            if plate in recent and now - recent[plate] < DEDUP_WINDOW:
                continue
            recent[plate] = now
            # prune
            recent = {p:t for p,t in recent.items() if now - t < 60}

            log.info('PLATE %s conf=%.2f', plate, conf)
            threading.Thread(target=post_detection, args=(plate, conf, plate_img), daemon=True).start()

        # throttle CPU a bit
        time.sleep(0.05)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        log.info('stopping')
        sys.exit(0)
