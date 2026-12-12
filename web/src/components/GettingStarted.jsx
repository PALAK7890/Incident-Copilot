import React from 'react';
import {CopyButton} from './CopyButton';

const snippet = `import { init, captureException } from 'incident-copilot-sdk';

init({
  endpoint: process.env.INCIDENT_COPILOT_ENDPOINT,
  apiKey: process.env.INCIDENT_COPILOT_KEY,
});

await captureException(new Error('Test error'));`;

export function GettingStarted({first = false}) {
  return <div className="getting-started">
    {first ? <>
      <h3>Connect your first project</h3>
      <ol>
        <li>Copy the API endpoint from your server and enter it with a project label.</li>
        <li>Paste the project key and choose Connect project.</li>
        <li>Send a test error from your Node.js app.</li>
      </ol>
    </> : <p><strong>No errors received yet.</strong> Send one from your app with the SDK, or run the demo app.</p>}
    <p>Set the endpoint and key in your app’s environment, then run this with the SDK installed.</p>
    <pre tabIndex={0} aria-label="Node.js test error"><code>{snippet}</code></pre>
    <CopyButton text={snippet}>Copy snippet</CopyButton>
  </div>;
}
