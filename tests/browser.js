import { FaceWarper } from '../src/warp.js';
import { saveCapture, listCaptures, deleteCapture } from '../src/storage.js';

const result = document.getElementById('result');
try {
  const source = document.createElement('canvas');
  source.width = source.height = 100;
  const sourceContext = source.getContext('2d');
  const data = sourceContext.createImageData(100, 100);
  for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) {
    const i = (y * 100 + x) * 4;
    data.data.set([x * 2.55, y * 2.55, 0, 255], i);
  }
  sourceContext.putImageData(data, 0, 0);
  const warper = new FaceWarper();
  const output = document.createElement('canvas');
  output.width = output.height = 100;
  const context = output.getContext('2d');
  context.drawImage(warper.render(source, []), 0, 0);
  const top = context.getImageData(50, 5, 1, 1).data;
  const bottom = context.getImageData(50, 95, 1, 1).data;
  if (!(top[1] < 30 && bottom[1] > 220)) throw new Error(`Неверная ориентация: ${top[1]} / ${bottom[1]}`);
  context.drawImage(warper.render(source, [{ x: .5, y: .5, rx: .45, ry: .45, power: .6 }]), 0, 0);
  const warped = context.getImageData(65, 50, 1, 1).data;
  if (!(warped[0] < 162)) throw new Error(`Деформация не применена: ${warped[0]}`);
  const spot = { x: .3, y: .55, radius: .11, strength: .8 };
  context.drawImage(warper.render(source, [], spot), 0, 0);
  const red = context.getImageData(30, 55, 1, 1).data[0];
  const far = context.getImageData(83, 55, 1, 1).data[0];
  context.drawImage(warper.render(source, []), 0, 0);
  const plain = context.getImageData(30, 55, 1, 1).data[0];
  const plainFar = context.getImageData(83, 55, 1, 1).data[0];
  if (red <= plain + 15 || Math.abs(far - plainFar) > 1) throw new Error('Прыщ должен менять цвет только рядом с выбранной точкой');
  const id = `browser-test-${Date.now()}`;
  await saveCapture({ id, created: Date.now(), type: 'photo', blob: new Blob(['test'], { type: 'text/plain' }) });
  if (!(await listCaptures()).some((item) => item.id === id)) throw new Error('IndexedDB не сохранил файл');
  await deleteCapture(id);
  if ((await listCaptures()).some((item) => item.id === id)) throw new Error('IndexedDB не удалил файл');
  result.textContent = 'PASS: WebGL ориентация, щёки, прыщ, IndexedDB';
} catch (error) {
  console.error(error);
  result.textContent = `FAIL: ${error.message}`;
}
