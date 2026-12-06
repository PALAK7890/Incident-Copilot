import React from 'react';

const fields = [['summary','Summary',1500],['impact','Impact',1000],['rootCause','Root cause',1500]];
const blankAction = {title:'', owner:null, priority:'medium'};

export function DraftEditor({value, change, timeline, disabled}) {
  const set = (name, next) => change({...value,[name]:next});
  function replace(name, index, next) {
    set(name,value[name].map((item,n) => n === index ? next : item));
  }
  const remove = (name,index) => set(name,value[name].filter((_,n) => n !== index));
  return <>
    <fieldset className="draft-fields" disabled={disabled}>
      {fields.map(([name,label,max]) => <label key={name}>{label}
        <textarea value={value[name]} maxLength={max} required onChange={e => set(name,e.target.value)}/></label>)}
      <h4>Contributing factors</h4>
      {value.contributingFactors.map((factor,index) => <div key={index}><label>Factor {index+1}
        <input value={factor} maxLength={300} required onChange={e => replace('contributingFactors',index,e.target.value)}/></label>
        <button type="button" onClick={() => remove('contributingFactors',index)}>Remove factor {index+1}</button></div>)}
      <button type="button" disabled={value.contributingFactors.length >= 6}
        onClick={() => set('contributingFactors',[...value.contributingFactors,''])}>Add factor</button>
      <h4>Action items</h4>
      {value.actionItems.map((action,index) => {
        const update = field => e => replace('actionItems',index,{...action,[field]:e.target.value || null});
        return <div key={index}><label>Action {index+1}
          <input value={action.title} maxLength={200} required onChange={e => replace('actionItems',index,{...action,title:e.target.value})}/></label>
          <label>Priority<select value={action.priority} onChange={update('priority')}>
            {['high','medium','low'].map(p => <option key={p}>{p}</option>)}</select></label>
          <label>Owner (optional)<input value={action.owner ?? ''} maxLength={80} onChange={update('owner')}/></label>
          <button type="button" disabled={value.actionItems.length <= 1} onClick={() => remove('actionItems',index)}>Remove action {index+1}</button></div>;
      })}
      <button type="button" disabled={value.actionItems.length >= 6} onClick={() => set('actionItems',[...value.actionItems,blankAction])}>Add action</button>
    </fieldset>
    <h4>Timeline</h4><p>Built from recorded events</p>
    <ol>{timeline.map(entry => <li key={entry.kind}><time dateTime={entry.at}>{entry.at}</time> {entry.text}</li>)}</ol>
  </>;
}
