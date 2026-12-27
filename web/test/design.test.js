import {tokens,lightTokens} from '../src/styles/tokens';
import {readdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {test,expect} from 'vitest';

function sources(dir){
  return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
    const path=join(dir,entry.name);
    return entry.isDirectory()?sources(path):[{path,source:readFileSync(path,'utf8')}];
  });
}
const files=sources(join(process.cwd(),'src'));
test('U4 W39 M45 all dashboard surfaces use solid colors',()=>{
  for(const {path,source} of files) expect(source,path).not.toMatch(/background[^;{}]*gradient\s*\(|backdrop-filter|create(?:Radial|Linear|Conic)Gradient/i);
});
test('P42 postmortem surfaces inherit the dashboard palette and render untrusted text as nodes',()=>{
  const css=files.find(f=>f.path.endsWith('styles.css')).source;
  const rules=[...css.matchAll(/\.(?:draft-fields|postmortem)[^{]*\{([^}]+)\}/g)];
  expect(rules.length).toBeGreaterThan(0);
  for(const [,body] of rules) expect(body).not.toMatch(/gradient\s*\(|#[0-9a-f]{3,8}\b|(?:rgb|hsl)a?\(/i);
  for(const {source} of files.filter(f=>/DraftEditor|PostmortemPanel/.test(f.path)))
    expect(source).not.toMatch(/dangerouslySetInnerHTML|\.innerHTML\s*=/);
});
test('U5 W40 M45 saturated source colors stay outside the excluded hue range',()=>{
  for(const {path,source} of files)for(const [hex] of source.matchAll(/#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})\b/gi)){
    let rgb=hex.slice(1); if(rgb.length<=4)rgb=[...rgb].map(c=>c+c).join('');
    const [r,g,b]=[0,2,4].map(i=>parseInt(rgb.slice(i,i+2),16)/255);
    const max=Math.max(r,g,b),min=Math.min(r,g,b),delta=max-min;
    if(!delta||delta/(1-Math.abs(max+min-1))<=.15)continue;
    const sector=max===r?(g-b)/delta:max===g?(b-r)/delta+2:(r-g)/delta+4;
    const hue=(sector*60+360)%360;
    expect(hue<255||hue>320,path+' '+hex).toBe(true);
  }
});

const hex = /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})\b/gi;
const palette = [...Object.values(tokens),...Object.values(lightTokens)];
test('U3 both dashboard themes keep their colors in tokens',()=>{
  const used = files.flatMap(({source})=>Array.from(source.matchAll(hex),m=>m[0].toUpperCase()));
  expect(new Set(used)).toEqual(new Set(palette));
  for (const {path,source} of files.filter(f=>!f.path.endsWith('tokens.ts')))
    expect(source,path).not.toMatch(hex);
});

function luminance(hex) {
  const [r,g,b] = [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255)
    .map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  return .2126*r + .7152*g + .0722*b;
}
test.each([tokens,lightTokens])('U6 both themes meet WCAG text and priority contrast',theme=>{
  const {butter,oat,cherry,olive,mustard,ink,oatDeep:deep,rose,muted,blue} = theme;
  function contrast(a,b) {
    const values=[luminance(a),luminance(b)].sort((x,y)=>y-x);
    return (values[0]+.05)/(values[1]+.05);
  }
  for(const surface of [butter,oat,deep]) expect(contrast(ink,surface)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(butter,ink)).toBeGreaterThanOrEqual(4.5);
  for(const text of [muted,rose,blue,cherry,olive,mustard]) for(const surface of [butter,oat])
    expect(contrast(text,surface)).toBeGreaterThanOrEqual(4.5);
  for(const shape of [cherry,olive,mustard]) for(const surface of [butter,oat])
    expect(contrast(shape,surface)).toBeGreaterThanOrEqual(3);
});
test('U7 severity colors belong to priority selectors and the tower palette',()=>{
  const css=files.find(f=>f.path.endsWith('styles.css')).source;
  for(const m of css.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
    if(/var\(--(?:cherry|olive|mustard)\)/.test(m[2])) expect(m[1].trim()).toMatch(/^\.priority-(urgent|easy|mid)$/);
  }
  for(const f of files.filter(f=>!f.path.endsWith('styles.css') && !f.path.endsWith('tokens.ts')))
    expect(f.source,f.path).not.toMatch(/tokens\.(cherry|olive|mustard)|--(?:cherry|olive|mustard)\b/);
});
test('U14 bundled font imports and production CSP keep fonts local',()=>{
  const main=files.find(f=>f.path.endsWith('main.jsx')).source;
  for(const family of ['abril-fatface','hanken-grotesk']) expect(main).toContain('@fontsource/'+family+'/latin-');
  for(const f of files.filter(f=>f.path.endsWith('.css')||f.path.includes('/scene/')))
    expect(f.source,f.path).not.toMatch(/https?:\/\//);
  expect(readFileSync('index.html','utf8')).not.toMatch(/https?:\/\//);
  const policy=readFileSync('public/_headers','utf8');
  expect(policy).toMatch(/font-src 'self'\s*;/); expect(policy).not.toContain('unsafe-eval');
});
test('U17 the global focus-visible rule covers every interactive element',()=>{
  const css=files.find(f=>f.path.endsWith('styles.css')).source;
  expect(css).toMatch(/^:focus-visible\s*\{[^}]*outline: 2px solid var\(--ink\)[^}]*outline-offset: 2px/m);
});
