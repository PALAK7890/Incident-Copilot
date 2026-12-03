import {readdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {test,expect} from 'vitest';

function sources(dir){
  return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
    const path=join(dir,entry.name);
    return entry.isDirectory()?sources(path):[{path,source:readFileSync(path,'utf8')}];
  });
}
const files=sources(fileURLToPath(new URL('../src/',import.meta.url)));
test('W39 all dashboard surfaces use solid colors',()=>{
  for(const {path,source} of files) expect(source,path).not.toMatch(/gradient\s*\(/i);
});
test('W40 saturated source colors stay outside the excluded hue range',()=>{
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
