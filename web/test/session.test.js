import {test,expect,vi} from 'vitest';
import {addConnection,removeConnection,readConnections,maskKey} from '../src/lib/connections';
import {createPoller} from '../src/lib/poller';
import {connection} from './fixtures';

test('W25 project keys stay in session storage and are masked for display',()=>{
  const href=location.href;
  const [c]=addConnection(connection);
  expect(readConnections()).toEqual([c]); expect(maskKey(c.apiKey)).toBe('••••-key');
  expect(maskKey('tiny')).not.toContain('tiny');
  expect(localStorage.length).toBe(0); expect(location.href).toBe(href);
  expect(removeConnection(c.id)).toEqual([]); expect(sessionStorage.length).toBe(0);
});
test('W26 endpoint normalization finds duplicates and six projects is the limit',()=>{
  addConnection(connection);
  expect(()=>addConnection({...connection,endpoint:connection.endpoint+'/'})).toThrow(/already connected/);
  for(let i=1;i<6;i++)addConnection({...connection,apiKey:'placeholder-'+i});
  expect(()=>addConnection({...connection,apiKey:'placeholder-extra'})).toThrow(/six/);
  expect(readConnections()).toHaveLength(6);
});
test('W27 corrupt or invalid records are safely ignored',()=>{
  addConnection(connection); const name=sessionStorage.key(0);
  for(const value of ['{','{}','[null]','[{"id":"x"}]']){
    sessionStorage.setItem(name,value); expect(readConnections()).toEqual([]);
  }
});
test('W28 polling pauses, backs off, resets, avoids overlap and stops',async()=>{
  vi.useFakeTimers();
  let state='visible', finish;
  vi.spyOn(document,'visibilityState','get').mockImplementation(()=>state);
  const visibility=value=>{state=value;document.dispatchEvent(new Event('visibilitychange'));};
  const remove=vi.spyOn(document,'removeEventListener');
  const fn=vi.fn().mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error())
    .mockRejectedValueOnce(Error()).mockResolvedValueOnce().mockImplementationOnce(()=>new Promise(r=>{finish=r;})).mockResolvedValue();
  const poller=createPoller(fn);
  for(const [i,delay] of [15000,30000,60000,120000,120000,15000].entries()){
    await vi.advanceTimersByTimeAsync(delay-1); expect(fn).toHaveBeenCalledTimes(i);
    await vi.advanceTimersByTimeAsync(1); expect(fn).toHaveBeenCalledTimes(i+1);
  }
  visibility('hidden'); await vi.advanceTimersByTimeAsync(200000); visibility('visible');
  expect(fn).toHaveBeenCalledTimes(6); finish(); await vi.advanceTimersByTimeAsync(0); expect(fn).toHaveBeenCalledTimes(7);
  visibility('hidden'); await vi.advanceTimersByTimeAsync(30000); expect(fn).toHaveBeenCalledTimes(7);
  visibility('visible'); expect(fn).toHaveBeenCalledTimes(8);
  poller.stop(); await vi.advanceTimersByTimeAsync(30000); visibility('visible'); expect(fn).toHaveBeenCalledTimes(8);
  expect(vi.getTimerCount()).toBe(0); expect(remove).toHaveBeenCalledWith('visibilitychange',expect.any(Function));
});
