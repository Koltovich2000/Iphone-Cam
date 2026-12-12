const MAX_ZONES = 32;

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
uniform vec4 uAction[${MAX_ZONES}];
void main() {
  vec2 uv = vUv;
  for (int i = 0; i < ${MAX_ZONES}; i++) {
    if (i >= uCount) break;
    vec4 z = uZone[i];
    vec4 a = uAction[i];
    vec2 d = (uv - z.xy) / max(z.zw, vec2(0.001));
    float r2 = dot(d, d);
    if (r2 < 1.0) {
      float fade = (1.0 - r2) * (1.0 - r2);
      if (a.y < 0.5) {
        uv = z.xy + (uv - z.xy) * (1.0 - a.x * fade);
      } else if (a.y < 1.5) {
        uv.x = z.x + (uv.x - z.x) * (1.0 - a.x * fade);
      } else if (a.y < 2.5) {
        uv -= a.zw * fade;
      } else {
        float angle = a.x * fade;
        float c = cos(angle);
        float s = sin(angle);
        vec2 p = uv - z.xy;
        uv = z.xy + vec2(c * p.x - s * p.y, s * p.x + c * p.y);
      }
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
    this.actionLocation = gl.getUniformLocation(program, 'uAction[0]');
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
    const actionData = new Float32Array(MAX_ZONES * 4);
    zones.slice(0, MAX_ZONES).forEach((z, i) => {
      zoneData.set([z.x, 1 - z.y, z.rx, z.ry], i * 4);
      actionData.set([z.power || 0, z.kind || 0, z.dx || 0, -(z.dy || 0)], i * 4);
    });
    gl.uniform4fv(this.zoneLocation, zoneData);
    gl.uniform4fv(this.actionLocation, actionData);
    gl.uniform1i(this.countLocation, Math.min(zones.length, MAX_ZONES));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return this.canvas;
  }
}

export const EFFECTS = [
  ['nose', 'Большой нос'], ['lips', 'Большие губы'], ['forehead', 'Огромный лоб'],
  ['smallEyes', 'Маленькие глаза'], ['bigEyes', 'Огромные глаза'],
  ['cheeks', 'Большие щёки'], ['chin', 'Маленький подбородок'],
  ['head', 'Кривая голова'], ['wide', 'Широкое лицо'],
  ['crossEyes', 'Косоглазие'], ['wig', 'Смешной парик']
];

const between = (min, max) => min + Math.random() * (max - min);
const point = (marks, n) => marks[n] || marks[1] || { x: 0.5, y: 0.5 };
const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export function selectEffects(settings) {
  if (!settings.enabled || settings.intensity <= 0) return [];
  if (!settings.random) return [settings.effect];
  const pool = EFFECTS.map(([id]) => id);
  const count = 1 + Math.floor(Math.random() * Math.min(Number(settings.count), 3));
  const selected = [];
  while (selected.length < count) selected.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  return selected;
}

export function buildZones(marks, effects, intensity) {
  const left = point(marks, 234), right = point(marks, 454);
  const top = point(marks, 10), bottom = point(marks, 152);
  const width = Math.max(0.08, Math.abs(right.x - left.x));
  const height = Math.max(0.1, Math.abs(bottom.y - top.y));
  const center = midpoint(left, right);
  const eyeA = midpoint(point(marks, 33), point(marks, 133));
  const eyeB = midpoint(point(marks, 362), point(marks, 263));
  const strength = intensity * between(0.75, 1.2);
  const zones = [];
  const add = (p, rx, ry, power, kind = 0, dx = 0, dy = 0) => zones.push({ x: p.x, y: p.y, rx, ry, power, kind, dx, dy });
  for (const effect of effects) {
    switch (effect) {
      case 'nose': add(point(marks, 1), width * 0.22, height * 0.21, 0.50 * strength); break;
      case 'lips': add(midpoint(point(marks, 13), point(marks, 14)), width * 0.30, height * 0.16, 0.45 * strength); break;
      case 'forehead': add(midpoint(top, point(marks, 151)), width * 0.57, height * 0.40, 0.52 * strength); break;
      case 'smallEyes':
        add(eyeA, width * 0.19, height * 0.15, -0.5 * strength);
        add(eyeB, width * 0.19, height * 0.15, -0.5 * strength); break;
      case 'bigEyes':
        add(eyeA, width * 0.22, height * 0.18, 0.55 * strength);
        add(eyeB, width * 0.22, height * 0.18, 0.55 * strength); break;
      case 'cheeks':
        add(point(marks, 205), width * 0.29, height * 0.27, 0.40 * strength);
        add(point(marks, 425), width * 0.29, height * 0.27, 0.40 * strength); break;
      case 'chin': add(bottom, width * 0.40, height * 0.30, -0.48 * strength); break;
      case 'head':
        add(center, width * 0.58, height * 0.57, 0.30 * strength, 3);
        add(top, width * 0.60, height * 0.32, 0, 2, width * 0.12 * strength, 0); break;
      case 'wide': add(center, width * 0.72, height * 0.60, 0.48 * strength, 1); break;
      case 'crossEyes':
        add(eyeA, width * 0.17, height * 0.13, 0, 2, width * 0.08 * strength, 0);
        add(eyeB, width * 0.17, height * 0.13, 0, 2, -width * 0.08 * strength, 0); break;
    }
  }
  return zones;
}

export function wigPlacement(marks, width, height) {
  const left = point(marks, 234), right = point(marks, 454), top = point(marks, 10), chin = point(marks, 152);
  const w = Math.abs(right.x - left.x) * width * 1.65;
  const h = Math.abs(chin.y - top.y) * height * 0.58;
  return { x: ((left.x + right.x) / 2) * width - w / 2, y: top.y * height - h * 0.70, w, h };
}
