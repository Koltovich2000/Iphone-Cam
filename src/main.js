import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { FaceWarper, buildFaceEffects, faceGuideBounds } from './warp.js';
import { saveCapture, listCaptures, deleteCapture, clearCaptures, toggleCaptureFavorite } from './storage.js';
import './camera.css';
import './style.css';

const $ = (id) => document.getElementById(id);
const video = $('cameraVideo');
const cameraScreen = $('cameraScreen');
const flash = $('flash');
const glow = $('captureGlow');
const faceGuide = $('faceGuide');
const shutter = $('shutterButton');
const flip = $('flipButton');
const errorCard = $('errorCard');
const readyIndicator = $('readyIndicator');
const defaultSettings = { enabled: true, intensity: 70, faces: 'all' };
let settings;
try {
  const { enabled, intensity, faces } = { ...defaultSettings, ...JSON.parse(localStorage.getItem('camera-settings') || '{}') };
  settings = { enabled, intensity, faces };
}
catch { settings = { ...defaultSettings }; }

const state = {
  stream: null, facing: 'environment', mode: 'photo', rearZoom: 1, frontWide: null, squareFrame: false,
  landmarker: null, warper: null, ready: false, busy: false,
  showFaceGuide: true, lastDetection: 0, previewLoop: 0,
  recorder: null, recordedChunks: [], recordingStarted: 0, timer: 0,
  gallery: [], galleryIndex: 0, galleryUrl: null, thumbUrl: null, filmstripUrls: [], galleryMessageTimer: 0,
  longPressTimer: 0, longPressed: false, toastTimer: 0,
  cameraRequest: 0, permissionTimer: 0, photoDelay: 0, countdownTimer: 0
};

function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove('visible'), 2600);
}

function saveSettings() { localStorage.setItem('camera-settings', JSON.stringify(settings)); }

function setupSettings() {
  $('effectsEnabled').checked = settings.enabled;
  $('intensity').value = settings.intensity;
  $('intensityValue').textContent = `${settings.intensity}%`;
  $('facesMode').value = settings.faces;
  $('effectsEnabled').addEventListener('change', (e) => { settings.enabled = e.target.checked; saveSettings(); });
  $('intensity').addEventListener('input', (e) => { settings.intensity = Number(e.target.value); $('intensityValue').textContent = `${settings.intensity}%`; saveSettings(); });
  $('facesMode').addEventListener('change', (e) => { settings.faces = e.target.value; saveSettings(); });
  $('settingsClose').addEventListener('click', () => {
    $('settingsScreen').hidden = true;
    cameraScreen.inert = false;
    flip.focus();
    resumePreview();
  });
  $('clearGallery').addEventListener('click', async () => {
    if (!confirm('Удалить все снимки и видео с этого устройства?')) return;
    await clearCaptures();
    state.gallery = [];
    updateThumbnail();
    showToast('Галерея очищена');
  });
}

async function prepareProcessing() {
  try {
    state.warper = new FaceWarper();
    const vision = await FilesetResolver.forVisionTasks('/vision');
    const options = {
      baseOptions: { modelAssetPath: '/models/face_landmarker.task', delegate: 'GPU' },
      runningMode: 'VIDEO', numFaces: 5,
      minFaceDetectionConfidence: 0.5,
      minFacePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5
    };
    try { state.landmarker = await FaceLandmarker.createFromOptions(vision, options); }
    catch { options.baseOptions.delegate = 'CPU'; state.landmarker = await FaceLandmarker.createFromOptions(vision, options); }
    state.ready = true;
    readyIndicator.classList.add('ready');
    resumePreview();
  } catch (error) {
    console.error('Processing initialization failed:', error);
    readyIndicator.textContent = 'Обработка недоступна';
    showToast('Не удалось загрузить модель лица');
  }
}

function cameraErrorText(error) {
  if (!isSecureContext) return 'Для доступа к камере нужен HTTPS. Откройте защищённый адрес приложения.';
  if (error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError') return 'Разрешите доступ к камере в настройках Safari и нажмите «Повторить».';
  if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') return 'Камера не найдена. Проверьте устройство и попробуйте ещё раз.';
  if (error?.name === 'NotReadableError') return 'Камера занята другим приложением. Закройте его и повторите попытку.';
  return 'Не удалось открыть камеру. Проверьте разрешение и повторите попытку.';
}

async function startCamera() {
  cancelCountdown();
  faceGuide.hidden = true;
  state.frontWide = null;
  updatePreviewTransform();
  $('flashButton').setAttribute('aria-pressed', 'false');
  if (!navigator.mediaDevices?.getUserMedia) {
    $('errorMessage').textContent = 'Этот браузер не поддерживает доступ к камере. Откройте приложение в Safari по HTTPS.';
    errorCard.hidden = false;
    return;
  }
  const requestId = ++state.cameraRequest;
  clearTimeout(state.permissionTimer);
  state.permissionTimer = setTimeout(() => {
    if (requestId !== state.cameraRequest || state.stream) return;
    $('errorMessage').textContent = 'Камера ожидает разрешения. Проверьте запрос Safari и нажмите «Повторить», если он исчез.';
    errorCard.hidden = false;
  }, 8000);
  try {
    if (state.stream) state.stream.getTracks().forEach((track) => track.stop());
    state.stream = null;
    const videoConstraints = { facingMode: { ideal: state.facing }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 } };
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: state.mode === 'video', video: videoConstraints }); }
    catch (error) {
      if (state.mode !== 'video' || error.name !== 'NotAllowedError') throw error;
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: videoConstraints });
      showToast('Видео записывается без звука');
    }
    if (requestId !== state.cameraRequest) { stream.getTracks().forEach((track) => track.stop()); return; }
    clearTimeout(state.permissionTimer);
    state.stream = stream;
    video.srcObject = stream;
    updatePreviewTransform();
    await video.play();
    errorCard.hidden = true;
    resumePreview();
  } catch (error) {
    if (requestId !== state.cameraRequest) return;
    clearTimeout(state.permissionTimer);
    console.error('Camera access failed:', error);
    $('errorMessage').textContent = cameraErrorText(error);
    errorCard.hidden = false;
  }
}

function resumePreview() {
  cancelAnimationFrame(state.previewLoop);
  if (!state.ready || !state.stream || !$('settingsScreen').hidden || !$('galleryScreen').hidden) return;
  const tick = () => {
    if (!state.ready || !state.stream || state.busy || !$('settingsScreen').hidden || !$('galleryScreen').hidden) return;
    const now = performance.now();
    if (video.readyState >= 2 && now - state.lastDetection >= 180) {
      state.lastDetection = now;
      try {
        const result = state.landmarker.detectForVideo(video, now);
        updateFaceGuide(result.faceLandmarks ?? []);
      } catch (error) {
        faceGuide.hidden = true;
        console.warn('Preview face tracking:', error);
      }
    }
    state.previewLoop = requestAnimationFrame(tick);
  };
  state.previewLoop = requestAnimationFrame(tick);
}

function updateFaceGuide(faces) {
  if (!state.showFaceGuide || state.mode === 'video' || !faces.length) {
    faceGuide.hidden = true;
    return;
  }
  const frame = $('previewWrap').getBoundingClientRect();
  const source = { width: video.videoWidth, height: video.videoHeight };
  const mirror = state.facing === 'user';
  const bounds = faceGuideBounds(faces, frame, source, {
    mirror,
    contain: state.frontWide?.kind === 'full-frame',
    zoom: mirror ? 1 : state.rearZoom
  });
  faceGuide.hidden = !bounds;
  if (!bounds) return;
  for (const [property, value] of Object.entries(bounds)) faceGuide.style[property] = `${value}px`;
}

function shotCanvas() {
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;
  if (!sourceWidth || !sourceHeight) throw new Error('Видеопоток ещё не готов');
  const maxSide = 1920;
  let cropW = sourceWidth, cropH = sourceHeight;
  const bounds = $('previewWrap').getBoundingClientRect();
  if (state.frontWide?.kind !== 'full-frame' && bounds.width > 0 && bounds.height > 0) {
    const ratio = bounds.width / bounds.height;
    if (sourceWidth / sourceHeight > ratio) cropW = sourceHeight * ratio;
    else cropH = sourceWidth / ratio;
  }
  const zoom = state.mode === 'video' || state.facing === 'user' ? 1 : state.rearZoom;
  cropW /= zoom;
  cropH /= zoom;
  const scale = Math.min(1, maxSide / Math.max(cropW, cropH));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(cropW * scale);
  canvas.height = Math.round(cropH * scale);
  const context = canvas.getContext('2d', { alpha: false });
  if (state.facing === 'user') { context.translate(canvas.width, 0); context.scale(-1, 1); }
  context.drawImage(video, (sourceWidth - cropW) / 2, (sourceHeight - cropH) / 2, cropW, cropH, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function canvasBlob(canvas, type = 'image/jpeg', quality = 0.91) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Не удалось создать файл снимка')), type, quality));
}

function triggerFlash() {
  flash.classList.remove('active'); glow.classList.remove('active');
  void flash.offsetWidth;
  flash.classList.add('active'); glow.classList.add('active');
}

async function takePhoto() {
  if (state.busy || !state.stream) return;
  const useEffects = settings.enabled && settings.intensity > 0;
  if (!state.ready && useEffects) { showToast('Подождите загрузки обработки'); return; }
  const started = performance.now();
  state.busy = true;
  cancelAnimationFrame(state.previewLoop);
  triggerFlash();
  await new Promise((resolve) => setTimeout(resolve, 55));
  try {
    const original = shotCanvas();
    let output = original;
    let hasFace = false;
    if (useEffects) {
      const result = state.landmarker.detectForVideo(original, Math.max(performance.now(), state.lastDetection + 1));
      const { zones, blemish } = buildFaceEffects(result.faceLandmarks ?? [], settings.intensity / 100, settings.faces === 'one');
      hasFace = zones.length > 0;
      if (hasFace) output = state.warper.render(original, zones, blemish);
    }
    const blob = await canvasBlob(output);
    await saveCapture({ id: crypto.randomUUID(), created: Date.now(), type: 'photo', blob });
    await refreshGallery();
    if (useEffects && !hasFace) showToast('Лица не найдены — сохранён обычный снимок');
  } catch (error) {
    console.error('Photo capture failed:', error);
    showToast('Не удалось сохранить снимок');
  } finally {
    console.info(`Photo capture and storage: ${Math.round(performance.now() - started)} ms`);
    state.busy = false;
    resumePreview();
  }
}

function supportedVideoType() {
  for (const type of ['video/mp4', 'video/webm;codecs=h264', 'video/webm']) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

async function toggleRecording() {
  if (state.recorder?.state === 'recording') { state.recorder.stop(); return; }
  if (!state.stream || !window.MediaRecorder) { showToast('Запись видео не поддерживается'); return; }
  try {
    const type = supportedVideoType();
    state.recordedChunks = [];
    const recorder = new MediaRecorder(state.stream, type ? { mimeType: type } : undefined);
    state.recorder = recorder;
    const poster = await canvasBlob(shotCanvas());
    recorder.ondataavailable = (event) => { if (event.data.size) state.recordedChunks.push(event.data); };
    recorder.onerror = () => showToast('Ошибка записи видео');
    recorder.onstop = async () => {
      clearInterval(state.timer);
      cameraScreen.classList.remove('recording');
      $('topTitle').hidden = true;
      try {
        const blob = new Blob(state.recordedChunks, { type: recorder.mimeType || 'video/mp4' });
        if (blob.size) {
          await saveCapture({ id: crypto.randomUUID(), created: Date.now(), type: 'video', blob, poster });
          await refreshGallery();
        }
      } catch (error) { console.error(error); showToast('Не удалось сохранить видео'); }
      state.recorder = null;
    };
    recorder.start(1000);
    state.recordingStarted = Date.now();
    cameraScreen.classList.add('recording');
    $('topTitle').textContent = '00:00';
    $('topTitle').hidden = false;
    state.timer = setInterval(() => {
      const secs = Math.floor((Date.now() - state.recordingStarted) / 1000);
      $('topTitle').textContent = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
    }, 500);
  } catch (error) { console.error(error); showToast('Не удалось начать запись'); }
}

async function refreshGallery() {
  state.gallery = await listCaptures();
  updateThumbnail();
}

function updateThumbnail() {
  if (state.thumbUrl) URL.revokeObjectURL(state.thumbUrl);
  const last = state.gallery[0];
  const image = $('lastImage');
  const preview = last && (last.type === 'video' ? last.poster : last.blob);
  image.hidden = !preview;
  document.querySelector('.thumbnail-placeholder').hidden = !!preview;
  if (preview) {
    state.thumbUrl = URL.createObjectURL(preview);
    image.src = state.thumbUrl;
  } else image.removeAttribute('src');
}

const galleryDayFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const galleryTimeFormat = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });

function clearFilmstrip() {
  $('filmstrip').replaceChildren();
  state.filmstripUrls.forEach((url) => URL.revokeObjectURL(url));
  state.filmstripUrls = [];
}

function renderFilmstrip() {
  clearFilmstrip();
  const items = state.gallery.map((item, index) => ({ item, index })).reverse();
  const buttons = items.map(({ item, index }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'filmstrip-button';
    button.dataset.index = index;
    button.setAttribute('aria-label', `${item.type === 'video' ? 'Видео' : 'Фото'} · ${galleryDayFormat.format(item.created)}, ${galleryTimeFormat.format(item.created)}`);
    const preview = item.type === 'video' ? item.poster : item.blob;
    if (preview) {
      const image = new Image();
      image.loading = 'lazy';
      image.decoding = 'async';
      image.alt = '';
      image.src = URL.createObjectURL(preview);
      state.filmstripUrls.push(image.src);
      button.append(image);
    }
    if (item.type === 'video') {
      const badge = document.createElement('span');
      badge.textContent = '▶';
      badge.setAttribute('aria-hidden', 'true');
      button.append(badge);
    }
    return button;
  });
  $('filmstrip').replaceChildren(...buttons);
}

function updateFilmstripSelection() {
  const filmstrip = $('filmstrip');
  filmstrip.querySelector('[aria-current]')?.removeAttribute('aria-current');
  const button = filmstrip.querySelector(`[data-index="${state.galleryIndex}"]`);
  button?.setAttribute('aria-current', 'true');
  button?.scrollIntoView({ block: 'nearest', inline: 'center' });
}

function showGalleryItem() {
  const item = state.gallery[state.galleryIndex];
  if (!item) { closeGallery(); return; }
  if (state.galleryUrl) URL.revokeObjectURL(state.galleryUrl);
  const galleryImage = $('galleryImage'), galleryVideo = $('galleryVideo');
  galleryVideo.pause();
  galleryVideo.removeAttribute('src');
  galleryImage.removeAttribute('src');
  state.galleryUrl = URL.createObjectURL(item.blob);
  galleryImage.hidden = item.type === 'video';
  galleryVideo.hidden = item.type !== 'video';
  if (item.type === 'video') { galleryVideo.src = state.galleryUrl; galleryVideo.load(); }
  else galleryImage.src = state.galleryUrl;
  $('galleryCounter').textContent = `${state.gallery.length - state.galleryIndex} / ${state.gallery.length}`;
  const date = new Date(item.created);
  $('galleryDate').textContent = date.toDateString() === new Date().toDateString() ? 'Сегодня' : galleryDayFormat.format(date);
  $('galleryTime').textContent = galleryTimeFormat.format(date);
  $('favoriteButton').setAttribute('aria-pressed', String(Boolean(item.favorite)));
  updateFilmstripSelection();
}

function openGallery() {
  if (state.recorder?.state === 'recording') return;
  if (!state.gallery.length) { showToast('Снимков пока нет'); return; }
  cancelCountdown();
  cancelAnimationFrame(state.previewLoop);
  state.galleryIndex = 0;
  cameraScreen.inert = true;
  $('galleryScreen').hidden = false;
  renderFilmstrip();
  showGalleryItem();
  $('galleryClose').focus();
}

function closeGallery() {
  $('galleryVideo').pause();
  $('galleryVideo').removeAttribute('src');
  $('galleryVideo').load();
  $('galleryImage').removeAttribute('src');
  if ($('galleryDetails').open) $('galleryDetails').close();
  $('galleryScreen').hidden = true;
  $('galleryMessage').hidden = true;
  cameraScreen.inert = false;
  $('galleryButton').focus();
  clearFilmstrip();
  if (state.galleryUrl) URL.revokeObjectURL(state.galleryUrl);
  state.galleryUrl = null;
  resumePreview();
}

function showGalleryMessage(message) {
  const status = $('galleryMessage');
  status.textContent = message;
  status.hidden = false;
  clearTimeout(state.galleryMessageTimer);
  state.galleryMessageTimer = setTimeout(() => { status.hidden = true; }, 2500);
}

async function shareCurrent() {
  const item = state.gallery[state.galleryIndex];
  if (!item) return;
  const extension = item.type === 'photo' ? 'jpg' : item.blob.type.includes('mp4') ? 'mp4' : 'webm';
  const file = new File([item.blob], `camera-${item.created}.${extension}`, { type: item.blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (error) { if (error.name !== 'AbortError') showGalleryMessage('Не удалось поделиться'); }
  } else {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file); link.download = file.name; link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }
}

function setupGallery() {
  $('galleryButton').addEventListener('click', openGallery);
  $('galleryClose').addEventListener('click', closeGallery);
  $('shareButton').addEventListener('click', shareCurrent);
  $('filmstrip').addEventListener('click', (event) => {
    const button = event.target.closest('[data-index]');
    if (!button) return;
    selectGalleryItem(Number(button.dataset.index));
  });
  $('galleryInfo').addEventListener('click', () => {
    const item = state.gallery[state.galleryIndex];
    if (!item) return;
    const isVideo = item.type === 'video';
    const width = isVideo ? $('galleryVideo').videoWidth : $('galleryImage').naturalWidth;
    const height = isVideo ? $('galleryVideo').videoHeight : $('galleryImage').naturalHeight;
    const size = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(item.blob.size / 1024);
    const date = galleryDayFormat.format(item.created);
    $('galleryDetailsDate').textContent = `${date}, ${galleryTimeFormat.format(item.created)}`;
    $('galleryDetailsFile').textContent = [isVideo ? 'Видео' : 'Фото', width && height ? `${width} × ${height}` : '', `${size} КБ`].filter(Boolean).join(' · ');
    $('galleryDetails').showModal();
  });
  $('favoriteButton').addEventListener('click', async () => {
    const item = state.gallery[state.galleryIndex];
    const button = $('favoriteButton');
    if (!item) return;
    button.disabled = true;
    try {
      const favorite = await toggleCaptureFavorite(item.id);
      if (favorite === undefined) return;
      item.favorite = favorite;
      if (state.gallery[state.galleryIndex]?.id === item.id) button.setAttribute('aria-pressed', String(favorite));
    } catch { showGalleryMessage('Не удалось обновить избранное'); }
    finally { button.disabled = false; }
  });
  $('deleteButton').addEventListener('click', async () => {
    const item = state.gallery[state.galleryIndex];
    if (!item || !confirm(item.type === 'video' ? 'Удалить это видео?' : 'Удалить этот снимок?')) return;
    try {
      await deleteCapture(item.id);
      await refreshGallery();
      state.galleryIndex = Math.min(state.galleryIndex, state.gallery.length - 1);
      if (state.galleryIndex < 0) closeGallery();
      else { renderFilmstrip(); showGalleryItem(); }
    } catch { showGalleryMessage('Не удалось удалить файл'); }
  });
  let touchStart;
  $('galleryStage').addEventListener('touchstart', (event) => {
    touchStart = event.target.closest('video') || event.touches.length !== 1 ? null : event.changedTouches[0];
  }, { passive: true });
  $('galleryStage').addEventListener('touchend', (e) => {
    if (!touchStart) return;
    const { clientX, clientY } = e.changedTouches[0];
    const distance = clientX - touchStart.clientX;
    const verticalDistance = clientY - touchStart.clientY;
    touchStart = null;
    if (Math.abs(distance) < 45 || Math.abs(distance) < Math.abs(verticalDistance)) return;
    selectGalleryItem(state.galleryIndex + (distance < 0 ? -1 : 1));
  }, { passive: true });
  $('galleryScreen').addEventListener('keydown', (event) => {
    if ($('galleryDetails').open || event.target.closest('video')) return;
    if (event.key === 'ArrowLeft') selectGalleryItem(state.galleryIndex + 1);
    if (event.key === 'ArrowRight') selectGalleryItem(state.galleryIndex - 1);
    if (event.key === 'Escape') closeGallery();
  });
}

function selectGalleryItem(index) {
  if (index < 0 || index >= state.gallery.length || index === state.galleryIndex) return;
  state.galleryIndex = index;
  showGalleryItem();
}

function setupCameraControls() {
  shutter.addEventListener('click', pressShutter);
  $('retryButton').addEventListener('click', startCamera);
  flip.addEventListener('pointerdown', () => {
    state.longPressed = false;
    state.longPressTimer = setTimeout(() => {
      state.longPressed = true;
      cancelCountdown();
      cancelAnimationFrame(state.previewLoop);
      $('settingsScreen').hidden = false;
      cameraScreen.inert = true;
      $('settingsClose').focus();
    }, 3000);
  });
  flip.addEventListener('pointerup', () => {
    clearTimeout(state.longPressTimer);
    if (!state.longPressed && state.recorder?.state !== 'recording') {
      state.facing = state.facing === 'user' ? 'environment' : 'user';
      startCamera();
    }
  });
  flip.addEventListener('pointercancel', () => clearTimeout(state.longPressTimer));
  flip.addEventListener('contextmenu', (e) => e.preventDefault());
  flip.addEventListener('click', (e) => {
    if (e.detail === 0 && !state.longPressed && state.recorder?.state !== 'recording') {
      state.facing = state.facing === 'user' ? 'environment' : 'user';
      startCamera();
    }
  });
  $('modeStrip').addEventListener('click', (e) => {
    const button = e.target.closest('[data-mode]');
    if (!button || button.dataset.mode === state.mode || state.recorder?.state === 'recording') return;
    cancelCountdown();
    const previous = state.mode;
    state.mode = button.dataset.mode;
    syncControls('[data-mode]', button, 'selected');
    updateCaptureFrame();
    if ((previous === 'video') !== (state.mode === 'video')) startCamera();
  });
  document.querySelectorAll('[data-zoom]').forEach((button) => button.addEventListener('click', () => {
    state.rearZoom = Number(button.dataset.zoom);
    syncControls('[data-zoom]', button, 'active');
    updatePreviewTransform();
  }));
  $('frontWideButton').addEventListener('click', toggleFrontWide);
  $('gridButton').addEventListener('click', () => {
    const visible = $('gridOverlay').classList.toggle('visible');
    $('gridButton').setAttribute('aria-pressed', String(visible));
  });
  $('faceGuideButton').addEventListener('click', (event) => {
    state.showFaceGuide = !state.showFaceGuide;
    event.currentTarget.setAttribute('aria-pressed', String(state.showFaceGuide));
    if (!state.showFaceGuide) faceGuide.hidden = true;
  });
  $('flashButton').addEventListener('click', toggleTorch);
  $('ratioButton').addEventListener('click', () => {
    state.squareFrame = !state.squareFrame;
    updateCaptureFrame();
  });
  $('toolsButton').addEventListener('click', () => {
    const tools = $('cameraTools');
    tools.hidden = !tools.hidden;
    $('toolsButton').setAttribute('aria-expanded', String(!tools.hidden));
  });
  $('timerButton').addEventListener('click', () => {
    cancelCountdown();
    state.photoDelay = state.photoDelay === 0 ? 3 : state.photoDelay === 3 ? 10 : 0;
    $('timerButton').classList.toggle('active', state.photoDelay > 0);
    $('timerButton').setAttribute('aria-label', state.photoDelay ? `Таймер: ${state.photoDelay} с` : 'Таймер выключен');
    $('timerValue').hidden = !state.photoDelay;
    $('timerValue').textContent = state.photoDelay;
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelCountdown(); });
  $('previewWrap').addEventListener('click', (e) => {
    const ring = $('focusRing');
    const bounds = e.currentTarget.getBoundingClientRect();
    ring.style.left = `${e.clientX - bounds.left}px`;
    ring.style.top = `${e.clientY - bounds.top}px`;
    ring.classList.remove('active'); void ring.offsetWidth; ring.classList.add('active');
  });
  updateCaptureFrame();
}

function syncControls(selector, active, className) {
  document.querySelectorAll(selector).forEach((item) => {
    item.classList.toggle(className, item === active);
    item.setAttribute('aria-pressed', String(item === active));
  });
}

function updatePreviewTransform() {
  const front = state.facing === 'user';
  const mirror = front ? -1 : 1;
  const zoom = front || state.mode === 'video' ? 1 : state.rearZoom;
  video.style.transform = `scale(${mirror * zoom}, ${zoom})`;
  $('rearZoom').hidden = front;
  $('frontZoom').hidden = !front;
  $('frontWideButton').setAttribute('aria-pressed', String(front && Boolean(state.frontWide)));
  const fullFrame = front && state.frontWide?.kind === 'full-frame';
  cameraScreen.classList.toggle('full-camera-frame', fullFrame);
  $('ratioButton').disabled = fullFrame;
}

async function toggleFrontWide() {
  const track = state.stream?.getVideoTracks()[0];
  if (state.facing !== 'user' || track?.readyState !== 'live' || state.busy) return;
  cancelCountdown();
  const button = $('frontWideButton');
  const wide = state.frontWide;
  button.disabled = true;
  try {
    if (wide?.kind === 'native') {
      await track.applyConstraints({ ...track.getConstraints(), zoom: { exact: wide.originalZoom } });
      if (track.readyState === 'live') state.frontWide = null;
      return;
    }
    if (wide) {
      state.frontWide = null;
      return;
    }

    const minimum = track.getCapabilities?.()?.zoom?.min;
    const originalZoom = track.getSettings?.()?.zoom;
    if (Number.isFinite(minimum) && Number.isFinite(originalZoom) && minimum < originalZoom - .01) {
      try {
        await track.applyConstraints({ ...track.getConstraints(), zoom: { exact: minimum } });
        if (track.readyState !== 'live') return;
        if (track.getSettings().zoom < originalZoom - .01) {
          state.frontWide = { kind: 'native', originalZoom };
          return;
        }
      } catch (error) {
        console.warn('Wide angle constraint unavailable:', error);
      }
    }
    if (track.readyState !== 'live') return;
    const bounds = $('previewWrap').getBoundingClientRect();
    const frameRatio = bounds.width / bounds.height;
    const sourceRatio = video.videoWidth / video.videoHeight;
    const hasCrop = Math.min(sourceRatio / frameRatio, frameRatio / sourceRatio) < .985;
    if (state.mode !== 'video' && hasCrop) {
      state.frontWide = { kind: 'full-frame' };
      return;
    }
    showToast('Более широкий угол недоступен на этой камере');
  } catch {
    showToast('Не удалось изменить угол камеры');
  } finally {
    button.disabled = false;
    updatePreviewTransform();
  }
}

function updateCaptureFrame() {
  cameraScreen.classList.toggle('video-mode', state.mode === 'video');
  cameraScreen.classList.toggle('photo-mode', state.mode === 'photo');
  cameraScreen.classList.toggle('square-frame', state.mode === 'photo' && state.squareFrame);
  shutter.setAttribute('aria-label', state.mode === 'video' ? 'Начать или остановить запись' : 'Сделать фото');
  const ratio = $('ratioButton');
  ratio.textContent = state.squareFrame ? '1:1' : '3:4';
  ratio.setAttribute('aria-label', state.squareFrame ? 'Формат кадра 1 к 1' : 'Формат кадра 3 к 4');
  updatePreviewTransform();
}

async function toggleTorch() {
  const track = state.stream?.getVideoTracks()[0];
  if (!track?.getCapabilities?.().torch) {
    showToast('Подсветка недоступна для этой камеры');
    return;
  }
  const button = $('flashButton');
  const enabled = button.getAttribute('aria-pressed') !== 'true';
  button.disabled = true;
  try {
    await track.applyConstraints({ advanced: [{ torch: enabled }] });
    if (track.readyState === 'live') button.setAttribute('aria-pressed', String(enabled));
  } catch {
    showToast('Не удалось изменить подсветку');
  } finally {
    button.disabled = false;
  }
}

function cancelCountdown() {
  clearInterval(state.countdownTimer);
  state.countdownTimer = 0;
  $('countdown').hidden = true;
}

function pressShutter() {
  if (state.mode === 'video') { toggleRecording(); return; }
  if (state.countdownTimer) { cancelCountdown(); return; }
  if (!state.photoDelay) { takePhoto(); return; }
  if (!state.stream || state.busy || video.readyState < 2) return;
  let remaining = state.photoDelay;
  const display = $('countdown');
  display.textContent = remaining;
  display.hidden = false;
  state.countdownTimer = setInterval(() => {
    remaining -= 1;
    if (remaining > 0) { display.textContent = remaining; return; }
    cancelCountdown();
    takePhoto();
  }, 1000);
}

setupSettings();
setupGallery();
setupCameraControls();
refreshGallery().catch(console.error);
prepareProcessing();
startCamera();
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(console.error));
}
