import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { FaceWarper, EFFECTS, buildZones, selectEffects, wigPlacement } from './warp.js';
import { saveCapture, listCaptures, deleteCapture, clearCaptures } from './storage.js';
import './style.css';

const $ = (id) => document.getElementById(id);
const video = $('cameraVideo');
const cameraScreen = $('cameraScreen');
const flash = $('flash');
const glow = $('captureGlow');
const shutter = $('shutterButton');
const flip = $('flipButton');
const errorCard = $('errorCard');
const readyIndicator = $('readyIndicator');
const defaultSettings = { enabled: true, random: true, effect: 'nose', intensity: 70, count: 3, faces: 'all' };
let settings;
try { settings = { ...defaultSettings, ...JSON.parse(localStorage.getItem('camera-settings') || '{}') }; }
catch { settings = { ...defaultSettings }; }

const state = {
  stream: null, facing: 'environment', mode: 'photo', zoom: 1,
  landmarker: null, warper: null, ready: false, busy: false,
  latestLandmarks: [], lastDetection: 0, previewLoop: 0,
  recorder: null, recordedChunks: [], recordingStarted: 0, timer: 0,
  gallery: [], galleryIndex: 0, galleryUrl: null, thumbUrl: null,
  wigImages: [], longPressTimer: 0, longPressed: false, toastTimer: 0,
  cameraRequest: 0, permissionTimer: 0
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
  const select = $('effectSelect');
  for (const [id, label] of EFFECTS) select.add(new Option(label, id));
  $('effectsEnabled').checked = settings.enabled;
  $('randomMode').checked = settings.random;
  select.value = settings.effect;
  $('intensity').value = settings.intensity;
  $('intensityValue').textContent = `${settings.intensity}%`;
  $('effectCount').value = String(settings.count);
  $('facesMode').value = settings.faces;
  select.disabled = settings.random;
  $('effectsEnabled').addEventListener('change', (e) => { settings.enabled = e.target.checked; saveSettings(); });
  $('randomMode').addEventListener('change', (e) => { settings.random = e.target.checked; select.disabled = settings.random; saveSettings(); });
  select.addEventListener('change', (e) => { settings.effect = e.target.value; saveSettings(); });
  $('intensity').addEventListener('input', (e) => { settings.intensity = Number(e.target.value); $('intensityValue').textContent = `${settings.intensity}%`; saveSettings(); });
  $('effectCount').addEventListener('change', (e) => { settings.count = Number(e.target.value); saveSettings(); });
  $('facesMode').addEventListener('change', (e) => { settings.faces = e.target.value; saveSettings(); });
  $('settingsClose').addEventListener('click', () => { $('settingsScreen').hidden = true; resumePreview(); });
  $('clearGallery').addEventListener('click', async () => {
    if (!confirm('Удалить все снимки и видео с этого устройства?')) return;
    await clearCaptures();
    state.gallery = [];
    updateThumbnail();
    showToast('Галерея очищена');
  });
}

async function loadWigs() {
  const paths = ['/wigs/curly.png', '/wigs/blue.png'];
  state.wigImages = await Promise.all(paths.map((path) => new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = path;
  })));
  state.wigImages = state.wigImages.filter(Boolean);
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
    await loadWigs();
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
    video.classList.toggle('front', state.facing === 'user');
    video.style.transform = `${state.facing === 'user' ? 'scaleX(-1) ' : ''}scale(${state.zoom})`;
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
      try {
        const result = state.landmarker.detectForVideo(video, now);
        state.latestLandmarks = result.faceLandmarks || [];
        state.lastDetection = now;
      } catch (error) { console.warn('Preview face tracking:', error); }
    }
    state.previewLoop = requestAnimationFrame(tick);
  };
  state.previewLoop = requestAnimationFrame(tick);
}

function shotCanvas() {
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;
  if (!sourceWidth || !sourceHeight) throw new Error('Видеопоток ещё не готов');
  const maxSide = 1920;
  let cropW = sourceWidth, cropH = sourceHeight;
  if (state.mode === 'portrait') {
    const ratio = 3 / 4;
    if (sourceWidth / sourceHeight > ratio) cropW = sourceHeight * ratio;
    else cropH = sourceWidth / ratio;
  }
  cropW /= state.zoom;
  cropH /= state.zoom;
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
  if (!state.ready && settings.enabled) { showToast('Подождите загрузки обработки'); return; }
  const started = performance.now();
  state.busy = true;
  cancelAnimationFrame(state.previewLoop);
  triggerFlash();
  await new Promise((resolve) => setTimeout(resolve, 55));
  try {
    const original = shotCanvas();
    let output = original;
    let faceCount = 0;
    const effects = selectEffects(settings);
    if (effects.length) {
      const result = state.landmarker.detectForVideo(original, Math.max(performance.now(), state.lastDetection + 1));
      const faces = result.faceLandmarks || [];
      faceCount = faces.length;
      const selectedFaces = settings.faces === 'one' && faces.length ? [faces[Math.floor(Math.random() * faces.length)]] : faces;
      if (selectedFaces.length) {
        const zones = selectedFaces.flatMap((marks) => buildZones(marks, effects, settings.intensity / 100));
        output = document.createElement('canvas');
        output.width = original.width; output.height = original.height;
        const context = output.getContext('2d', { alpha: false });
        context.drawImage(zones.length ? state.warper.render(original, zones) : original, 0, 0);
        if (effects.includes('wig') && state.wigImages.length) {
          for (const marks of selectedFaces) {
            const wig = state.wigImages[Math.floor(Math.random() * state.wigImages.length)];
            const box = wigPlacement(marks, output.width, output.height);
            context.globalAlpha = 0.65 + settings.intensity / 100 * 0.35;
            context.drawImage(wig, box.x, box.y, box.w, box.h);
          }
          context.globalAlpha = 1;
        }
      }
    }
    const blob = await canvasBlob(output);
    await saveCapture({ id: crypto.randomUUID(), created: Date.now(), type: 'photo', blob });
    await refreshGallery();
    if (effects.length && !faceCount) showToast('Лица не найдены — сохранён обычный снимок');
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
      $('topTitle').textContent = 'КАМЕРА';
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
  image.hidden = !last;
  document.querySelector('.thumbnail-placeholder').hidden = !!last;
  if (last) {
    state.thumbUrl = URL.createObjectURL(last.type === 'video' ? last.poster : last.blob);
    image.src = state.thumbUrl;
  } else image.removeAttribute('src');
}

function showGalleryItem() {
  const item = state.gallery[state.galleryIndex];
  if (!item) { closeGallery(); return; }
  if (state.galleryUrl) URL.revokeObjectURL(state.galleryUrl);
  const galleryImage = $('galleryImage'), galleryVideo = $('galleryVideo');
  galleryVideo.pause(); galleryVideo.removeAttribute('src');
  state.galleryUrl = URL.createObjectURL(item.blob);
  galleryImage.hidden = item.type === 'video';
  galleryVideo.hidden = item.type !== 'video';
  if (item.type === 'video') { galleryVideo.src = state.galleryUrl; galleryVideo.load(); }
  else galleryImage.src = state.galleryUrl;
  $('galleryCounter').textContent = `${state.galleryIndex + 1} из ${state.gallery.length}`;
  $('galleryDate').textContent = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(item.created);
}

function openGallery() {
  if (!state.gallery.length) { showToast('Снимков пока нет'); return; }
  cancelAnimationFrame(state.previewLoop);
  state.galleryIndex = 0;
  $('galleryScreen').hidden = false;
  showGalleryItem();
}

function closeGallery() {
  $('galleryVideo').pause();
  $('galleryScreen').hidden = true;
  if (state.galleryUrl) URL.revokeObjectURL(state.galleryUrl);
  state.galleryUrl = null;
  resumePreview();
}

async function shareCurrent() {
  const item = state.gallery[state.galleryIndex];
  if (!item) return;
  const extension = item.type === 'photo' ? 'jpg' : item.blob.type.includes('mp4') ? 'mp4' : 'webm';
  const file = new File([item.blob], `camera-${item.created}.${extension}`, { type: item.blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (error) { if (error.name !== 'AbortError') showToast('Не удалось поделиться'); }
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
  $('deleteButton').addEventListener('click', async () => {
    const item = state.gallery[state.galleryIndex];
    if (!item || !confirm('Удалить этот снимок?')) return;
    await deleteCapture(item.id);
    await refreshGallery();
    state.galleryIndex = Math.min(state.galleryIndex, state.gallery.length - 1);
    if (state.galleryIndex < 0) closeGallery(); else showGalleryItem();
  });
  let touchStart = 0;
  $('galleryStage').addEventListener('touchstart', (e) => { touchStart = e.changedTouches[0].clientX; }, { passive: true });
  $('galleryStage').addEventListener('touchend', (e) => {
    const distance = e.changedTouches[0].clientX - touchStart;
    if (Math.abs(distance) < 45) return;
    state.galleryIndex = Math.max(0, Math.min(state.gallery.length - 1, state.galleryIndex + (distance < 0 ? 1 : -1)));
    showGalleryItem();
  }, { passive: true });
}

function setupCameraControls() {
  shutter.addEventListener('click', () => state.mode === 'video' ? toggleRecording() : takePhoto());
  $('retryButton').addEventListener('click', startCamera);
  flip.addEventListener('pointerdown', () => {
    state.longPressed = false;
    state.longPressTimer = setTimeout(() => {
      state.longPressed = true;
      cancelAnimationFrame(state.previewLoop);
      $('settingsScreen').hidden = false;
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
    if (e.detail === 0) { state.facing = state.facing === 'user' ? 'environment' : 'user'; startCamera(); }
  });
  $('modeStrip').addEventListener('click', (e) => {
    const button = e.target.closest('[data-mode]');
    if (!button || state.recorder?.state === 'recording') return;
    const previous = state.mode;
    state.mode = button.dataset.mode;
    document.querySelectorAll('[data-mode]').forEach((item) => item.classList.toggle('selected', item === button));
    cameraScreen.classList.toggle('video-mode', state.mode === 'video');
    shutter.setAttribute('aria-label', state.mode === 'video' ? 'Начать или остановить запись' : 'Сделать фото');
    if ((previous === 'video') !== (state.mode === 'video')) startCamera();
  });
  document.querySelectorAll('[data-zoom]').forEach((button) => button.addEventListener('click', () => {
    state.zoom = Number(button.dataset.zoom);
    document.querySelectorAll('[data-zoom]').forEach((item) => item.classList.toggle('active', item === button));
    video.style.transform = `${state.facing === 'user' ? 'scaleX(-1) ' : ''}scale(${state.zoom})`;
    showToast(state.zoom === 2 ? '2×: цифровое увеличение' : '1×');
  }));
  $('gridButton').addEventListener('click', () => $('gridOverlay').classList.toggle('visible'));
  $('flashButton').addEventListener('click', () => showToast('Вспышка недоступна в веб-камере'));
  $('previewWrap').addEventListener('click', (e) => {
    const ring = $('focusRing');
    ring.style.left = `${e.clientX}px`; ring.style.top = `${e.clientY}px`;
    ring.classList.remove('active'); void ring.offsetWidth; ring.classList.add('active');
  });
}

setupSettings();
setupGallery();
setupCameraControls();
refreshGallery().catch(console.error);
prepareProcessing();
startCamera();
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(console.error));
