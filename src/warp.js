const MAX_ZONES = 20;

const vertexSource = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const fragmentSource = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uImage;
uniform int uCount;
uniform vec4 uZone[${MAX_ZONES}];
uniform float uPower[${MAX_ZONES}];
uniform vec2 uShift[${MAX_ZONES}];
void main() {
  vec2 uv = vUv;
  for (int i = 0; i < ${MAX_ZONES}; i++) {
    if (i >= uCount) break;
    vec4 z = uZone[i];
    vec2 d = (uv - z.xy) / max(z.zw, vec2(0.001));
    float r2 = dot(d, d);
    if (r2 < 1.0) {
      float fade = (1.0 - r2) * (1.0 - r2);
      uv -= (uv - z.xy) * (uPower[i] * fade) * vec2(1.0, 0.34);
      uv -= uShift[i] * fade;
    }
  }
  gl_FragColor = texture2D(uImage, clamp(uv, 0.001, 0.999));
}`;

function compile(gl, kind, source) {
  const shader = gl.createShader(kind);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
  return shader;
}

export class FaceWarper {
  constructor() {
    this.canvas = document.createElement('canvas');
    const gl = this.canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL недоступен');
    this.gl = gl;
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vertexSource));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragmentSource));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'aPosition');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    this.zoneLocation = gl.getUniformLocation(program, 'uZone[0]');
    this.powerLocation = gl.getUniformLocation(program, 'uPower[0]');
    this.shiftLocation = gl.getUniformLocation(program, 'uShift[0]');
    this.countLocation = gl.getUniformLocation(program, 'uCount');
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(program, 'uImage'), 0);
  }

  render(source, zones) {
    const gl = this.gl;
    this.canvas.width = source.width;
    this.canvas.height = source.height;
    gl.viewport(0, 0, source.width, source.height);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    const zoneData = new Float32Array(MAX_ZONES * 4);
    const powerData = new Float32Array(MAX_ZONES);
    const shiftData = new Float32Array(MAX_ZONES * 2);
    zones.slice(0, MAX_ZONES).forEach((z, i) => {
      zoneData.set([z.x, 1 - z.y, z.rx, z.ry], i * 4);
      powerData[i] = z.power;
      shiftData.set([z.dx ?? 0, -(z.dy ?? 0)], i * 2);
    });
    gl.uniform4fv(this.zoneLocation, zoneData);
    gl.uniform1fv(this.powerLocation, powerData);
    gl.uniform2fv(this.shiftLocation, shiftData);
    gl.uniform1i(this.countLocation, Math.min(zones.length, MAX_ZONES));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return this.canvas;
  }
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function interpolate(a, b, weight) {
  return { x: a.x + (b.x - a.x) * weight, y: a.y + (b.y - a.y) * weight };
}

export function faceGuideBounds(faces, frame, source, { mirror, contain, zoom }) {
  if (!frame.width || !frame.height || !source.width || !source.height) return null;

  let main = null;
  for (const face of faces) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const { x, y } of face) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    const area = (right - left) * (bottom - top);
    if (Number.isFinite(area) && area > (main?.area ?? 0)) main = { left, top, right, bottom, area };
  }
  if (!main) return null;

  const fit = contain ? Math.min : Math.max;
  const scale = fit(frame.width / source.width, frame.height / source.height) * zoom;
  const x = (value) => frame.width / 2 + (value - .5) * source.width * scale * (mirror ? -1 : 1);
  const y = (value) => frame.height / 2 + (value - .5) * source.height * scale;
  const padding = Math.max(5, (main.right - main.left) * source.width * scale * .08);
  const left = Math.max(2, Math.min(x(main.left), x(main.right)) - padding);
  const right = Math.min(frame.width - 2, Math.max(x(main.left), x(main.right)) + padding);
  const top = Math.max(2, y(main.top) - padding);
  const bottom = Math.min(frame.height - 2, y(main.bottom) + padding);
  const width = right - left;
  const height = bottom - top;
  return width >= 28 && height >= 28 ? { left, top, width, height } : null;
}

export function buildFaceEffects(faces, intensity, singleFace) {
  if (intensity <= 0 || !faces.length) return { zones: [] };
  const strength = Math.min(1, intensity);
  const measured = faces.map((marks) => {
    const width = distance(marks[234], marks[454]);
    const height = distance(marks[10], marks[152]);
    return { marks, width, height, size: width * height };
  }).sort((a, b) => b.size - a.size);

  const main = measured[0];
  const targets = singleFace ? [main] : measured;
  const zones = targets.flatMap(({ marks, width, height }) => {
    const cheeks = [
      interpolate(marks[205], marks[234], .28),
      interpolate(marks[425], marks[454], .28)
    ].map((center) => ({
      ...center, rx: width * .34, ry: height * .25, power: .57 * strength
    }));
    return [...cheeks, ...eyeShiftZones(marks, strength)];
  });

  return { zones };
}

function eyeShiftZones(marks, strength) {
  const eyes = [
    { outer: 33, inner: 133, top: 159, bottom: 145, iris: 468 },
    { outer: 263, inner: 362, top: 386, bottom: 374, iris: 473 }
  ];
  const zones = [];
  for (const eye of eyes) {
    const outer = marks[eye.outer];
    const inner = marks[eye.inner];
    const top = marks[eye.top];
    const bottom = marks[eye.bottom];
    const iris = marks[eye.iris];
    if (!outer || !inner || !top || !bottom || !iris) continue;
    const width = distance(outer, inner);
    const opening = distance(top, bottom);
    // Closed eyes and oblique views do not provide enough visible iris to shift.
    if (width <= 0 || opening < width * .12) continue;
    const dx = (inner.x - outer.x) * .045 * strength;
    const dy = (inner.y - outer.y) * .045 * strength;
    const rx = Math.max(width * .29, opening * .55);
    const ry = Math.max(opening * .55, width * .08);
    zones.push({ x: iris.x + dx, y: iris.y + dy, rx, ry, power: 0, dx, dy });
  }
  return zones;
}
