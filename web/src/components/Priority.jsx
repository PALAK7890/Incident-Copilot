import React from 'react';

const shapes = {
  urgent: <path d="M8 2 15 14H1Z"/>, mid: <path d="m8 1 7 7-7 7-7-7Z"/>,
  easy: <circle cx="8" cy="8" r="6"/>, resolved: <path d="m2 8 4 4 8-9" fill="none" strokeWidth="2"/>,
};
export function Priority({level}) {
  return <span className={'priority priority-' + level}><svg aria-hidden="true" width="14" height="14"
    viewBox="0 0 16 16">{shapes[level]}</svg>{level[0].toUpperCase() + level.slice(1)}</span>;
}

export function QuarterMark() {
  return <svg className="quarter-mark" viewBox="0 0 32 32" aria-hidden="true">
    <path fill="var(--butter)" d="M16 16H1A15 15 0 0 1 16 1Z"/>
    <path className="priority-urgent" fill="var(--shape)" d="M16 16V1a15 15 0 0 1 15 15Z"/>
    <path className="priority-easy" fill="var(--shape)" d="M16 16h15a15 15 0 0 1-15 15Z"/>
    <path fill="var(--oat)" d="M16 16v15A15 15 0 0 1 1 16Z"/>
    <circle cx="16" cy="16" r="15" fill="none" stroke="currentColor"/>
  </svg>;
}
