const MAX_ZONES = 10;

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
uniform vec4 uBlemish;
uniform float uBlemishStrength;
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
    }
  }
  vec4 color = texture2D(uImage, clamp(uv, 0.001, 0.999));
  if (uBlemishStrength > 0.0) {
    vec2 p = (uv - uBlemish.xy) / max(uBlemish.zw, vec2(0.001));
    float r2 = dot(p, p);
    if (r2 < 1.0) {
      float edge = 1.0 - smoothstep(0.05, 1.0, r2);
      float raised = 1.0 - smoothstep(0.015, 0.3, r2);
      float tip = 1.0 - smoothstep(0.006, 0.045, dot(p - vec2(-0.09, 0.11), p - vec2(-0.09, 0.11)));
      vec3 tint = color.rgb * vec3(1.10, 0.55, 0.54) + vec3(0.18, 0.015, 0.025);
      color.rgb = mix(color.rgb, tint, uBlemishStrength * (edge * 0.48 + raised * 0.28));
      color.rgb = mix(color.rgb, vec3(0.99, 0.83, 0.72), uBlemishStrength * tip * 0.40);
    }
  }
  gl_FragColor = color;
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
    this.countLocation = gl.getUniformLocation(program, 'uCount');
    this.blemishLocation = gl.getUniformLocation(program, 'uBlemish');
    this.blemishStrengthLocation = gl.getUniformLocation(program, 'uBlemishStrength');
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(program, 'uImage'), 0);
  }

  render(source, zones, blemish = null) {
    const gl = this.gl;
    this.canvas.width = source.width;
    this.canvas.height = source.height;
    gl.viewport(0, 0, source.width, source.height);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    const zoneData = new Float32Array(MAX_ZONES * 4);
    const powerData = new Float32Array(MAX_ZONES);
    zones.slice(0, MAX_ZONES).forEach((z, i) => {
      zoneData.set([z.x, 1 - z.y, z.rx, z.ry], i * 4);
      powerData[i] = z.power;
    });
    gl.uniform4fv(this.zoneLocation, zoneData);
    gl.uniform1fv(this.powerLocation, powerData);
    gl.uniform1i(this.countLocation, Math.min(zones.length, MAX_ZONES));
    gl.uniform1f(this.blemishStrengthLocation, blemish?.strength ?? 0);
    if (blemish) {
      const verticalRadius = blemish.radius * source.width / source.height;
      gl.uniform4f(this.blemishLocation, blemish.x, 1 - blemish.y, blemish.radius, verticalRadius);
    }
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
  if (intensity <= 0 || !faces.length) return { zones: [], blemish: null };
  const strength = Math.min(1, intensity);
  const measured = faces.map((marks) => {
    const width = distance(marks[234], marks[454]);
    const height = distance(marks[10], marks[152]);
    return { marks, width, height, size: width * height };
  }).sort((a, b) => b.size - a.size);

  const main = measured[0];
  const targets = singleFace ? [main] : measured;
  const zones = targets.flatMap(({ marks, width, height }) => [
    interpolate(marks[205], marks[234], .28),
    interpolate(marks[425], marks[454], .28)
  ].map((center) => ({
    ...center, rx: width * .34, ry: height * .25, power: .57 * strength
  })));

  const { marks, width } = main;
  const cheek = marks[205].z <= marks[425].z ? 205 : 425;
  const edge = cheek === 205 ? 234 : 454;
  const position = interpolate(marks[cheek], marks[edge], .23);
  const blemish = { ...position, radius: width * (.031 + .015 * strength), strength };
  return { zones, blemish };
}
