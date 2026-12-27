import * as T from 'three';
import {towerSlot} from '../lib/layout';
import {tokens} from '../styles/tokens';

// All lengths are in scene units. Derivatives keep line weights legible as the camera moves.
const vertexShader = `
  varying vec2 tex;
  varying vec3 face;
  void main(){
    tex = uv;
    face = normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }`;

const precisionLines = `
  float lineAt(float d, float width) {
    float aa = max(fwidth(d), .00001);
    return 1. - smoothstep(width, width+aa, abs(d));
  }
  float grid(vec2 p, float width) {
    vec2 cell = abs(fract(p+.5)-.5);
    return lineAt(min(cell.x,cell.y),width);
  }
  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
    q += dot(q,q.yzx + 33.33);
    return fract((q.x+q.y)*q.z);
  }`;

function surface(fragment: string, uniforms: Record<string, T.IUniform> = {}) {
  return new T.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader: `
      varying vec2 tex;
      varying vec3 face;
      ${precisionLines}
      ${fragment}
      #include <colorspace_fragment>
    }`,
  });
}

// The floor recedes into the same color as the sky. No screen-sized postprocess pass.
export function field() {
  const ground = new T.Mesh(
    new T.PlaneGeometry(500, 500),
    surface(
      `
    uniform vec3 sky;
    uniform float extent;
    void main(){
      vec2 p = (tex-.5)*500.;
      float dist = length(p)/max(extent,7.);
      vec2 cell = abs(fract(p*.5+.5)-.5);
      float crosshair = lineAt(min(cell.x,cell.y),.005) * (1.-smoothstep(.02,.045,max(cell.x,cell.y)));
      float glow = exp(-dist*dist*.7);
      vec3 col = vec3(.002,.019,.041)*glow;
      col += vec3(.02,.27,.33)*(.043*grid(p*.5,.001)+crosshair*.28);
      col += vec3(.014,.07,.16)*.042*grid(p*2.,.001);
      if(sky.r > .5){
        col = -vec3(.18,.115,.07)*glow - vec3(.095,.077,.06)*(grid(p*.5,.001)+crosshair);
      }
      gl_FragColor = vec4(sky+col*(1.-smoothstep(.9,2.7,dist)),1.);
    `,
      {sky: {value: new T.Color(tokens.butter)}, extent: {value: 8}},
    ),
  );
  ground.position.y = -1.4;
  ground.rotation.x = -Math.PI / 2;
  return ground;
}

export function particles() {
  // A sparse field of dust gives depth cues while orbiting.
  const points = [];
  let seed = 9;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 2300; i++) {
    const angle = next() * 2 * Math.PI;
    const r = 7 + next() * 35;
    points.push(Math.cos(angle) * r, next() * 10 - 0.8, Math.sin(angle) * r);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  return new T.Points(
    geo,
    new T.PointsMaterial({
      size: 0.043,
      color: tokens.rose,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  );
}

export function deck() {
  const mat = surface(
    `
    uniform float radius;
    uniform float clock;
    void main(){
      vec2 uv = (tex-.5)*2.;
      float r = length(uv);
      float a = atan(uv.y,uv.x)/6.2831853+.5;
      vec2 p = uv*radius;
      // Radial measuring marks around a fine square street grid.
      vec3 metal = vec3(.008,.022,.044);
      vec3 strip = vec3(.05,.89,.72);
      vec3 col = metal*(1.+.37*hash(floor(p*2.)));
      col += vec3(.035,.13,.18)*(.48*grid(p,.003)+.27*grid(p*2.,.002));
      col += vec3(.016,.16,.24)*lineAt(fract(r*5.+.5)-.5,.002);
      col += strip*(.5*lineAt(r-.994,.002)+.2*lineAt(r-.93,.001));
      col += strip*lineAt(r-.968,.011)*step(.79,fract(a*180.))*.51;
      col += strip*lineAt(r-.97,.019)*step(.94,fract(a*36.));
      col += strip*lineAt(r-.918,.006)*step(.85,fract(a*6.+.06));
      col += strip*.21*exp(-abs(r-.994)*56.);
      float phase=fract(a*3.-clock*.042);
      col += strip*lineAt(r-.944,.002)*pow(phase,14.);
      gl_FragColor = vec4(col,1.);
    `,
    {radius: {value: 1}, clock: {value: 0}},
  );
  const top = new T.Mesh(new T.CircleGeometry(1, 160), mat);
  top.rotation.x = -Math.PI / 2;
  return top;
}

export function frame() {
  const wall = surface(`
    void main(){
      float y=tex.y;
      vec3 col=vec3(.009,.025,.047)*(.6+.5*face.z);
      vec3 mint=vec3(.04,.93,.84);
      float panel = step(.035,fract(tex.x*36.));
      col *= panel*1.5+.24;
      col += vec3(.02,.2,.33)*lineAt(y-.78,.012)*panel;
      col += mint*lineAt(y-.89,.016)*step(.14,fract(tex.x*12.))*.94;
      col += mint*exp(-abs(y-.89)*10.)*.12;
      col += vec3(.03,.38,.61)*lineAt(y-.42,.14)*step(.7,fract(tex.x*360.))*panel;
      col += mint*lineAt(y-.12,.016)*step(.7,fract(tex.x*12.));
      gl_FragColor=vec4(col,1.);
    `);
  const ring = new T.Mesh(new T.CylinderGeometry(1, 0.985, 0.58, 160, 1, true), wall);
  ring.position.y = -0.29;
  return ring;
}

// One instanced mesh for all low-rise blocks. Only the tall colored buildings are selectable.
export function district(radius: number, count: number) {
  const slots = Array.from({length: count}, (_, i) => towerSlot(i));
  const cells = [];
  const span = Math.ceil(radius / 0.44);
  for (let i = -span; i <= span; i++)
    for (let j = -span; j <= span; j++) {
      const x = i * 0.44,
        z = j * 0.44;
      if (Math.hypot(x, z) > radius * 0.88 || i % 5 === 0 || j % 5 === 0) continue;
      if (slots.some((p) => Math.abs(p.x - x) < 1.02 && Math.abs(p.z - z) < 1.02)) continue;
      const rand = Math.abs(Math.sin(i * 213 + j * 77) * 33553) % 1;
      if (rand < 0.28) continue;
      const height = 0.035 + rand ** 4 * 0.49;
      const transform = new T.Matrix4().makeScale(0.32, height, 0.32).setPosition(x, height / 2, z);
      cells.push(transform);
    }
  const blocks = new T.InstancedMesh(
    new T.BoxGeometry(),
    new T.MeshLambertMaterial({color: tokens.oatDeep}),
    cells.length,
  );
  cells.forEach((m, i) => blocks.setMatrixAt(i, m));
  return blocks;
}

export function facade() {
  const color = new T.Color();
  const material = surface(
    `
    uniform vec3 tint;
    uniform float floors;
    uniform float strength;
    void main(){
      vec2 coords=tex*vec2(6.,floors);
      vec2 tile=abs(fract(coords)-.5);
      float lamps = hash(floor(coords)+floors);
      float windowLight=(1.-smoothstep(.29,.39,tile.y))*(1.-smoothstep(.32,.47,tile.x));
      float edge=lineAt(abs(tex.x-.5)-.46,.009);
      float stripe=lineAt(abs(tex.y-.52)-.406,.009);
      float side=.65+.32*face.z-.15*face.x;
      float shade=.25+tex.y*.72;
      float windows = (.13+.87*step(.53,lamps))*windowLight;
      vec3 col=vec3(.004,.014,.028)+tint*strength*(.032+shade*.15)*side;
      col+=tint*strength*(windows*.78*side+edge*.65+stripe*.87);
      col+=tint*strength*lineAt(tile.y-.49,.008)*.16;
      col+=tint*strength*.38*pow(tex.y,6.);
      if(abs(face.y)>.8) col=tint*strength*.36;
      gl_FragColor=vec4(col,1.);
    `,
    {tint: {value: color}, floors: {value: 10}, strength: {value: 1}},
  );
  return Object.assign(material, {color});
}

export function lightPool() {
  const pool = new T.Mesh(
    new T.PlaneGeometry(4.6, 4.6),
    surface(
      `
    uniform vec3 tint;
    void main(){
      vec2 d=abs(tex-.5)*2.;
      float r=length(d);
      float pad=lineAt(max(d.x,d.y)-.285,.005);
      float arc=lineAt(r-.45,.002);
      float halo=pow(max(0.,1.-r),2.);
      gl_FragColor=vec4(tint,.84*halo+.65*pad+.22*arc);
    `,
      {tint: {value: new T.Color()}},
    ),
  );
  pool.material.transparent = true;
  pool.material.depthWrite = false;
  pool.material.blending = T.AdditiveBlending;
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = 0.012;
  return pool;
}

// Camera-facing light, rendered as a transparent billboard with soft falloff.
export function beacon() {
  const halo = new T.Mesh(
    new T.PlaneGeometry(3.4, 3.4),
    surface(
      `
    uniform vec3 tint;
    void main(){
      vec2 p=tex-.5;
      float glow=pow(max(0.,1.-2.*length(p)),4.);
      float flare=exp(-150.*abs(p.y)-9.*abs(p.x));
      gl_FragColor=vec4(tint,glow+.68*flare);
    `,
      {tint: {value: new T.Color()}},
    ),
  );
  halo.material.transparent = true;
  halo.material.depthWrite = false;
  halo.material.blending = T.AdditiveBlending;
  return halo;
}
