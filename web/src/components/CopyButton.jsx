import React, {useState} from 'react';

export function CopyButton({text, children}) {
  const [result, setResult] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setResult('Copied');
    } catch {
      setResult('Clipboard unavailable. Select the text below and copy it manually.');
    }
  }
  return <div className="copy-action">
    <button type="button" onClick={copy}>{children}</button>
    <small aria-live="polite">{result}</small>
    {result && result !== 'Copied' && <pre>{text}</pre>}
  </div>;
}
