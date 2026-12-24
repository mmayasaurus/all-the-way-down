/**
 * Everything on the chip is drawn by one shader: instanced boxes that look up their wire's voltage.
 * The same surface shading is used by the far-away map of the chip, so one can fade into the other.
 */

const COMMON = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
uniform sampler2D uState;      // r = voltage, g = how busy, b = highlight, a = 1
uniform sampler2D uBits;       // the memory, one texel per bit
uniform vec3 uTint[20];
uniform float uGlow;
uniform float uApart;           // 1 = only what differs between two consoles matters, everything else steps back
uniform float uMany;            // 0 = few wires do, 1 = a great many
uniform vec3 uHaze;

/** A wire's state. Power rails are always on; that is not news, so they do not shout about it. */
vec4 wireState(int net) {
  if (net >= 131072) {
    int b = (net - 131072) >> 1;
    vec2 v = texelFetch(uBits, ivec2(b & 255, b >> 8), 0).rg;
    return vec4(((net - 131072) & 1) == 1 ? 1.0 - v.r : v.r, 0.0, v.g, 0.9);
  }
  if (net == 65535) return vec4(0.0);
  if (net < 2) return vec4(float(net), 0.0, 0.0, 0.0);
  return texelFetch(uState, ivec2(net & 511, net >> 9), 0);
}

/** A dark studio with two long soft lights, one warm and one cool. */
vec3 studio(vec3 r) {
  float up = r.z * 0.5 + 0.5;
  vec3 c = mix(vec3(0.010, 0.014, 0.022), vec3(0.10, 0.13, 0.17), smoothstep(0.35, 1.0, up));
  // Written out, because pow() of a negative number is anybody's guess, and on some phones it is black.
  float p = (r.x * 0.8 - r.y * 0.6 + 0.42) * 3.4, q = (r.x * 0.5 + r.y * 0.86 - 0.50) * 4.2;
  float a = exp(-p * p) * smoothstep(0.0, 0.5, r.z);
  float b = exp(-q * q) * smoothstep(0.0, 0.4, r.z);
  return c + a * vec3(0.46, 0.37, 0.28) + b * vec3(0.13, 0.25, 0.38);
}

/** Thin-film colours: silicon dioxide over metal looks like oil on water. */
vec3 film(float thick, float cosv) {
  float d = thick * sqrt(max(0.0, 1.0 - (1.0 - cosv * cosv) / 2.13));
  return 0.5 + 0.5 * cos(12.566 * 1.46 * d / vec3(0.65, 0.55, 0.45));
}

vec3 surface(int layer, vec3 n, vec3 v, float z, vec4 st) {
  vec3 base = uTint[layer];
  vec3 r = reflect(-v, n);
  float nv = clamp(dot(n, v), 0.0, 1.0), fres = pow(1.0 - nv, 5.0);
  bool metal = layer >= 9;
  vec3 oil = film(0.35 + z * 0.00016, nv);
  vec3 tint = base * (0.78 + 0.44 * oil);
  vec3 c = tint * studio(r) * (metal ? 1.55 : 0.75) + fres * studio(r) * 0.25;
  c += tint * (metal ? 0.055 : 0.13) * (0.6 + 0.4 * n.z);
  float on = st.r * st.a, busy = st.g * st.a;
  // A live wire goes from ember to gold as its voltage climbs. One that says 0 sits back in the dark.
  vec3 hot = mix(vec3(1.0, 0.16, 0.04), vec3(1.0, 0.60, 0.20), st.r);
  c *= mix(1.0, 0.62, st.a * (1.0 - on));
  c = mix(c, tint * 0.05 + hot * (0.62 + 0.5 * n.z * nv), on * 0.92);
  c += hot * (on * on * 0.30 + busy * 1.10) * uGlow;
  c *= 1.0 - 0.86 * uApart * (1.0 - st.b);
  c = mix(c, vec3(0.35, 1.0, 0.95) * mix(1.5, mix(3.2, 1.15, uMany), uApart) * (0.75 + 0.25 * n.z), st.b);
  return c;
}
`;

export const VERT = /* glsl */ `
${COMMON}
in vec3 corner;
in vec3 face;
in ivec4 rect;
in uint info;
uniform mat4 modelViewMatrix, projectionMatrix;
uniform float uZ[40];          // bottom and top of each layer, in units
uniform float uShow[20];       // 0..1 how solid each layer is
uniform float uCutHere;        // everything nearer than this line has been sliced away
uniform float uPx;             // units per pixel at the focus
out vec3 vView;
out float vZ;
flat out vec3 vFace;
flat out int vLayer;
flat out vec4 vState;
flat out float vShow;
out vec4 vEdge;
flat out vec4 vCut;
out vec3 vAt;
void main() {
  int net = int(info & 0x3ffffu), layer = int((info >> 18) & 31u), cut = int((info >> 23) & 15u);
  if (layer == 19 && net == 65535) cut = 15;      // the drawings in the top metal are made of touching pieces
  float show = uShow[layer];
  vShow = show;
  vState = vec4(0.0); vFace = face; vLayer = layer; vEdge = vec4(0.0); vCut = vec4(0.0); vView = vec3(0.0); vZ = 0.0; vAt = vec3(0.0);
  if (show <= 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec4 r = vec4(rect);
  if (r.w <= uCutHere) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  r.y = max(r.y, uCutHere);
  vState = wireState(net);
  // A wire that is picked out must not get lost for being thinner than a pixel.
  if (vState.b > 0.0 && layer >= 9) r += vec4(-1.0, -1.0, 1.0, 1.0) * vState.b * (1.0 - uMany) * uPx * 0.9;
  vec2 size = r.zw - r.xy;
  vec3 p = vec3(mix(r.x, r.z, corner.x), mix(r.y, r.w, corner.y), mix(uZ[layer * 2], uZ[layer * 2 + 1], corner.z));
  vEdge = vec4(corner.xy * size, (1.0 - corner.xy) * size);
  vCut = vec4(ivec4(cut & 1, cut >> 1 & 1, cut >> 2 & 1, cut >> 3 & 1));
  vZ = p.z; vAt = p;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vView = mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

export const FRAG = /* glsl */ `
${COMMON}
in vec3 vView;
in float vZ;
flat in vec3 vFace;
flat in int vLayer;
flat in vec4 vState;
flat in float vShow;
in vec4 vEdge;
flat in vec4 vCut;
in vec3 vAt;
uniform mat4 uViewRot;         // from camera space back to chip space
uniform float uPx;             // units per pixel at the focus
uniform float uFocusZ;
out vec4 color;

vec2 hash2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
/** The crystal grains a deposited film is made of: how far to the nearest border, and two numbers that belong to this grain. */
vec3 grain(vec2 p) {
  vec2 i = floor(p), f = p - i, best = vec2(0.0), id = vec2(0.0); float near = 9.0, edge = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), r = g + 0.15 + 0.7 * hash2(i + g) - f; float d = dot(r, r); if (d < near) { near = d; best = r; id = i + g; } }
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) { vec2 g = vec2(x, y), r = g + 0.15 + 0.7 * hash2(i + g) - f; if (dot(r - best, r - best) > 1e-5) edge = min(edge, dot(0.5 * (best + r), normalize(r - best))); }
  return vec3(edge, hash2(id + 17.0));
}

void main() {
  float alpha = 1.0;
  if (vShow < 0.996) {
    // Interleaved gradient noise, spread over the four samples of each pixel: an even, quiet dissolve.
    float ign = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
    alpha = clamp(vShow + (ign - 0.5) * 0.25, 0.0, 1.0);
    if (alpha < 0.13) discard;
  }
  vec3 v = mat3(uViewRot) * normalize(-vView);
  vec3 n = vFace;
  if (n.z > 0.5) {
    // Round the edges a little: real etched metal is never a perfect box.
    vec4 e = vEdge + vCut * 1e6;
    float w = max(uPx * 1.6, 5.0);
    vec4 k = 1.0 - smoothstep(vec4(0.0), vec4(w), e);
    n = normalize(vec3(k.z - k.x, k.w - k.y, 1.15));
  }
  // Close enough, and the films are not smooth: polysilicon is a jumble of little crystals, metal one of bigger ones.
  vec3 g = vec3(9.0, 0.5, 0.5); float fine = 0.0;
  if (vLayer >= 7 && uPx < 2.4) {
    float size = vLayer == 7 ? 13.0 : vLayer == 8 ? 17.0 : 44.0;                    // in units of 5 nm
    vec2 q = n.z > 0.5 ? vAt.xy : abs(vFace.x) > 0.5 ? vAt.yz : vAt.xz;
    fine = (1.0 - smoothstep(0.05, 0.17, uPx / size)) * smoothstep(0.004, 0.012, uPx);
    if (fine > 0.0) { g = grain(q / size + float(vLayer) * 7.3); n = normalize(n + (vec3(g.yz, g.y * g.z) - 0.4) * (vLayer == 7 ? 0.55 : 0.22) * fine); }
  }
  vec3 c = surface(vLayer, n, v, vZ, vState);
  if (fine > 0.0) c *= mix(1.0, (vLayer == 7 ? 0.74 + 0.50 * g.y : 0.90 + 0.18 * g.y) * mix(vLayer == 7 ? 0.62 : 0.84, 1.0, smoothstep(0.0, 0.045 + 1.4 * uPx / (vLayer == 7 ? 13.0 : 44.0), g.x)), fine);
  // Deeper things sit in the shade of what is above them.
  float shade = mix(0.42, 1.0, smoothstep(0.0, 1300.0, vZ + max(0.0, 900.0 - uFocusZ)));
  c *= vFace.z > 0.5 ? shade : shade * 0.55;
  float far = length(vView);
  c = mix(c, uHaze, 1.0 - exp(-max(0.0, far - 1.4) * 0.16));
  color = vec4(c, alpha);
}
`;

/** Pass that writes "which wire, which layer" into an integer picture of the whole chip. */
export const ID_FRAG = /* glsl */ `
precision highp float;
precision highp int;
flat in uint vInfo;
out uvec4 id;
void main() { id = uvec4(vInfo & 255u, (vInfo >> 8) & 255u, (vInfo >> 16) & 127u, 255u); }
`;
export const ID_VERT = /* glsl */ `
precision highp float;
precision highp int;
in vec3 corner;
in ivec4 rect;
in uint info;
uniform mat4 modelViewMatrix, projectionMatrix;
flat out uint vInfo;
void main() {
  vInfo = info;
  vec4 r = vec4(rect);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(mix(r.x, r.z, corner.x), mix(r.y, r.w, corner.y), float((info >> 18) & 31u), 1.0);
}
`;

export const MAP_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec2 uv;
uniform mat4 modelViewMatrix, projectionMatrix;
out vec2 vUv;
out vec3 vView;
void main() { vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vView = mv.xyz; gl_Position = projectionMatrix * mv; }
`;

export const MAP_FRAG = /* glsl */ `
${COMMON}
in vec2 vUv;
in vec3 vView;
uniform usampler2D uId;
uniform mat4 uViewRot;
uniform float uLayerZ[20];
uniform float uFade;
out vec4 color;

vec3 one(vec2 at, ivec2 size, vec3 v) {
  ivec2 p = clamp(ivec2(floor(at)), ivec2(0), size - 1);
  uvec4 t = texelFetch(uId, p, 0);
  if (t.a == 0u) return vec3(0.030, 0.026, 0.042) + 0.05 * studio(reflect(-v, vec3(0.0, 0.0, 1.0)));
  int info = int(t.r) | int(t.g) << 8 | int(t.b) << 16;
  int layer = info >> 18;
  return surface(layer, vec3(0.0, 0.0, 1.0), v, uLayerZ[layer], wireState(info & 0x3ffff)) * mix(0.5, 1.0, smoothstep(0.0, 1300.0, uLayerZ[layer]));
}
void main() {
  if (uFade < 0.996 && fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) > uFade) discard;
  ivec2 size = textureSize(uId, 0);
  vec2 at = vUv * vec2(size);
  vec2 dx = dFdx(at), dy = dFdy(at);
  vec3 v = mat3(uViewRot) * normalize(-vView);
  // Many wires hide under each pixel. Look at a handful of them and average.
  float wide = max(length(dx), length(dy));
  int n = wide < 1.2 ? 4 : wide < 6.0 ? 9 : 16;
  vec3 c = vec3(0.0);
  for (int i = 0; i < n; i++) {
    vec2 j = fract(vec2(0.7548777, 0.5698403) * float(i) + 0.5) - 0.5;
    c += one(at + dx * j.x + dy * j.y, size, v);
  }
  color = vec4(c / float(n), 1.0);
}
`;
