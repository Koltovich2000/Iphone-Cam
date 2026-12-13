const MAX_ZOOM = 5;
const DOUBLE_TAP_ZOOM = 2.5;

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function setupPhotoViewer(stage, image, onSwipe) {
  const pointers = new Map();
  let scale = 1, offsetX = 0, offsetY = 0;
  let gesture = null, lastTap = null;

  function render() {
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (image.naturalWidth && image.naturalHeight && width && height) {
      const fit = Math.min(width / image.naturalWidth, height / image.naturalHeight);
      const limitX = Math.max(0, (image.naturalWidth * fit * scale - width) / 2);
      const limitY = Math.max(0, (image.naturalHeight * fit * scale - height) / 2);
      offsetX = clamp(offsetX, -limitX, limitX);
      offsetY = clamp(offsetY, -limitY, limitY);
    }
    image.style.transform = scale === 1 ? '' : `translate(${offsetX}px, ${offsetY}px) scale(${scale})`;
  }

  function point(event) {
    const bounds = stage.getBoundingClientRect();
    return {
      x: event.clientX - bounds.left - bounds.width / 2,
      y: event.clientY - bounds.top - bounds.height / 2
    };
  }

  function changeZoom(target, anchor) {
    if (!image.naturalWidth || image.hidden || pointers.size) return;
    const nextScale = clamp(target, 1, MAX_ZOOM);
    const multiplier = nextScale / scale;
    offsetX = anchor.x - (anchor.x - offsetX) * multiplier;
    offsetY = anchor.y - (anchor.y - offsetY) * multiplier;
    scale = nextScale;
    render();
  }

  function startDrag(position, allowSwipeAndTap) {
    gesture = { kind: 'drag', start: position, offsetX, offsetY, allowSwipeAndTap };
  }

  stage.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch' || image.hidden || !image.naturalWidth || pointers.size >= 2) return;
    const position = point(event);
    pointers.set(event.pointerId, position);
    stage.setPointerCapture(event.pointerId);
    if (pointers.size === 1) {
      startDrag(position, true);
      return;
    }

    lastTap = null;
    const [first, second] = pointers.values();
    gesture = {
      kind: 'pinch',
      center: midpoint(first, second),
      distance: Math.max(1, distance(first, second)),
      scale,
      offsetX,
      offsetY
    };
  });

  stage.addEventListener('pointermove', (event) => {
    if (!pointers.has(event.pointerId) || !gesture) return;
    const position = point(event);
    pointers.set(event.pointerId, position);
    if (gesture.kind === 'pinch') {
      const [first, second] = pointers.values();
      const center = midpoint(first, second);
      scale = clamp(gesture.scale * distance(first, second) / gesture.distance, 1, MAX_ZOOM);
      offsetX = center.x - (gesture.center.x - gesture.offsetX) * scale / gesture.scale;
      offsetY = center.y - (gesture.center.y - gesture.offsetY) * scale / gesture.scale;
    } else if (scale > 1) {
      offsetX = gesture.offsetX + position.x - gesture.start.x;
      offsetY = gesture.offsetY + position.y - gesture.start.y;
    } else {
      return;
    }
    render();
  });

  function endPointer(event, cancelled) {
    if (!pointers.delete(event.pointerId)) return;
    const completed = gesture;
    if (pointers.size) {
      startDrag(pointers.values().next().value, false);
      return;
    }
    gesture = null;
    if (cancelled || completed?.kind !== 'drag' || !completed.allowSwipeAndTap) return;

    const position = point(event);
    const dx = position.x - completed.start.x;
    const dy = position.y - completed.start.y;
    if (scale === 1 && Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy)) {
      lastTap = null;
      onSwipe(dx);
      return;
    }
    if (Math.hypot(dx, dy) > 10) {
      lastTap = null;
      return;
    }
    if (lastTap && event.timeStamp - lastTap.time <= 325 && distance(lastTap.position, position) < 30) {
      lastTap = null;
      changeZoom(scale > 1 ? 1 : DOUBLE_TAP_ZOOM, position);
    } else {
      lastTap = { time: event.timeStamp, position };
    }
  }

  stage.addEventListener('pointerup', (event) => endPointer(event, false));
  stage.addEventListener('pointercancel', (event) => endPointer(event, true));
  stage.addEventListener('lostpointercapture', (event) => endPointer(event, true));
  new ResizeObserver(render).observe(stage);
  image.addEventListener('load', render);

  return {
    setPhoto(visible) {
      for (const id of pointers.keys()) {
        if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id);
      }
      pointers.clear();
      gesture = null;
      lastTap = null;
      scale = 1;
      offsetX = 0;
      offsetY = 0;
      stage.classList.toggle('viewing-photo', visible);
      render();
    }
  };
}
