import React, {useEffect, useState} from 'react';
import {Banner} from '@astryxdesign/core/Banner';

const glyphs = {
  clock: 'M8 3v5l3 2', connection: 'M2 8h4m4 0h4M6 5v6m4-6v6',
  document: 'M5 4h6M5 8h6M5 12h4', info: 'M8 7v5M8 4v1',
  conflict: 'M4 4l8 8m0-8-8 8', return: 'M3 8h7a3 3 0 0 0 0-6M6 5 3 8l3 3',
};
export function Notice({title, message, action, kind = 'info', role = 'status'}) {
  const retry = typeof message === 'string' && message.match(/^Too many requests\. Retrying in (\d+) seconds\.$/);
  const seconds = retry ? Number(retry[1]) : null;
  const [remaining, setRemaining] = useState(seconds);
  useEffect(() => {
    setRemaining(seconds);
    if (seconds === null) return;
    const deadline = Date.now() + seconds * 1000;
    const timer = setInterval(() => setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000))), 1000);
    return () => clearInterval(timer);
  }, [seconds, message]);
  const icon = <svg aria-hidden="true" width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor">
    <circle cx="8" cy="8" r="7.25"/><path d={glyphs[retry ? 'clock' : kind]}/></svg>;
  return <Banner className="notice" role={role} status="info" icon={icon} title={retry ? 'Rate limited' : title}
    description={retry ? 'Too many requests. Retrying in ' + (remaining ?? seconds) + ' seconds.' : message}
    endContent={action}/>;
}
