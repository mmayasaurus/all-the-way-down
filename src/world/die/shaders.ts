/** Everything on the chip is drawn by one shader: instanced boxes that look up their wire's voltage. */

export const VERT = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
in vec3 corner;
in vec3 face;
in ivec4 rect;
in uint info;
uniform mat4 modelViewMatrix, projectionMatrix;
uniform sampler2D uState;
uniform sampler2D uBits;
uniform float uZ[40];          // bottom and top of each layer, in units
uniform float uShow[20];       // 0..1 how solid each layer is
uniform float uTime;
uniform float uHover;
out vec3 vWorld;
out vec3 vView;
flat out vec3 vFace;
flat out int vLayer;
flat out vec4 vState;
flat out float vShow;
out vec4 vEdge;
flat out vec4 vCut;
void main() {
  int net = int(info & 0x3ffffu), layer = int((info >> 18) & 31u), cut = int((info >> 23) & 15u);
  float show = uShow[layer];
  vShow = show;
  if (show <= 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec4 st;
  if (net >= 131072) {
    int b = (net - 131072) >> 1;
    float v = texelFetch(uBits, ivec2(b & 255, b >> 8), 0).r;
    if (((net - 131072) & 1) == 1) v = 1.0 - v;
    st = vec4(v, 0.0, 0.0, 1.0);
  } else if (net == 65535) st = vec4(0.0, 0.0, 0.0, 0.0);
  else st = texelFetch(uState, ivec2(net & 511, net >> 9), 0);
  vState = st;
  vec4 r = vec4(rect);
  vec2 size = r.zw - r.xy;
  vec3 p = vec3(mix(r.x, r.z, corner.x), mix(r.y, r.w, corner.y), mix(uZ[layer * 2], uZ[layer * 2 + 1], corner.z));
  vEdge = vec4(corner.xy * size, (1.0 - corner.xy) * size);
  vCut = vec4(ivec4(cut & 1, cut >> 1 & 1, cut >> 2 & 1, cut >> 3 & 1));
  vWorld = p;
  vFace = face;
  vLayer = layer;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vView = mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

export const FRAG = /* glsl */ `
precision highp float;
precision highp int;
in vec3 vWorld;
in vec3 vView;
flat in vec3 vFace;
flat in int vLayer;
flat in vec4 vState;
flat in float vShow;
in vec4 vEdge;
flat in vec4 vCut;
uniform mat4 modelViewMatrix;
uniform vec3 uTint[20];
uniform float uPx;             // units per pixel at the focus
uniform float uGlow;
out vec4 color;

float hash(vec2 p) { return fract(sin(dot(floor(p), vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  if (vShow < 0.996 && hash(gl_FragCoord.xy) > vShow) discard;
  vec3 n = normalize(mat3(modelViewMatrix) * vFace);
  vec3 v = normalize(-vView);
  vec3 base = uTint[vLayer];

  // A studio with one big soft window and a coloured bounce from below.
  vec3 key = normalize(vec3(-0.45, 0.65, 0.75));
  float diff = max(dot(n, key), 0.0);
  vec3 r = reflect(-v, n);
  float sky = smoothstep(-0.2, 1.0, r.y * 0.5 + r.z * 0.6);
  float spec = pow(max(dot(r, key), 0.0), 24.0);
  vec3 c = base * (0.16 + 0.55 * diff) + base * sky * vec3(0.42, 0.50, 0.62) + spec * vec3(0.55, 0.5, 0.45) * base * 1.6;

  // A thin bright bevel along real edges.
  if (vFace.z > 0.5) {
    vec4 e = vEdge + vCut * 1e6;
    float d = min(min(e.x, e.y), min(e.z, e.w));
    float w = max(uPx * 1.1, 1.0);
    c *= 1.0 + 0.55 * (1.0 - smoothstep(0.0, w, d));
  } else c *= 0.62;

  // Voltage: a wire at 1 glows like something hot, a wire at 0 stays the colour of its metal.
  float volt = vState.r, busy = vState.g;
  vec3 hot = mix(vec3(1.0, 0.34, 0.08), vec3(1.0, 0.78, 0.42), volt);
  float on = volt * volt * vState.a;
  c = mix(c, c * 0.55 + hot * 0.55, on * 0.75);
  c += hot * (on * 0.35 + busy * 0.9) * uGlow * vState.a;
  c = mix(c, vec3(0.25, 0.9, 1.0) * 1.6, vState.b);
  color = vec4(c, 1.0);
}
`;
