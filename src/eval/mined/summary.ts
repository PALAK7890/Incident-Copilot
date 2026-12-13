import { dropReasons, noise, type Funnel } from './schema.js';

export function minedGate(top3:number) {
  // The evaluation harness stores rates to four decimals. Floor the gate in integer hundredths.
  return Math.max(0,Math.floor(Math.round(top3*10_000)/100)-5)/100;
}

export function funnelLines(f:Funnel) {
  const rate=f.issuesSeen ? (100*f.drops.out_of_window/f.issuesSeen).toFixed(2)+'%' : 'n/a';
  return [noise,'',
    'Repositories examined '+f.repositoriesExamined+', repositories kept '+f.repositoriesKept+
    '. Candidate issues '+f.issuesSeen+', with traces '+f.withTrace+', with merged fixes '+f.withMergedFix+
    ', with eligible source deletions '+f.withDeletableSourceLines+', kept '+f.kept+'.','',
    'Out of window (out_of_window) as a share of all examined candidate issues — '+rate+'.','',
    '| Drop reason | Issues |','| --- | ---: |',...dropReasons.map(k=>'| '+k+' | '+f.drops[k]+' |'),
    ...(f.kept<15?['','Fewer than 15 cases qualified. Treat these as exploratory results.']:[])];
}
