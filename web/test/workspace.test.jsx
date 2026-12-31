import React from 'react';
import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { createDemo } from '../src/lib/demo';
import { graph, frames, replay } from '../src/lib/replay';
import { App } from '../src/components/App';
import { Toolbar } from '../src/components/Toolbar';
import { ServiceMap } from '../src/components/ServiceMap';
import { addConnection, readConnections } from '../src/lib/connections';
import { connection, incident } from './fixtures';

vi.mock('../src/scene/createWorld', () => ({
  createWorld: () => {
    throw new Error('No WebGL');
  },
}));

test('opening the demo with WebGL disabled leaves the connected project untouched', async () => {
  addConnection(connection);
  const saved = readConnections();
  const makeClient = vi.fn();
  history.replaceState(null, '', '#demo');
  try {
    render(<App makeClient={makeClient} />);
    expect(await screen.findByRole('group', { name: 'Service dependencies' })).toBeTruthy();
    expect(screen.getByText(/WebGL is unavailable/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '3D replay' })).toBeNull();
    expect(makeClient).not.toHaveBeenCalled();
    expect(readConnections()).toEqual(saved);
  } finally {
    history.replaceState(null, '', '/');
  }
});

test('the incident drawer uses the selected project and only sends evidence to the model after opt-in', async () => {
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLDialogElement.prototype.close ??= function () { this.open = false; };
  const ask = vi.fn().mockResolvedValue({ answer: 'Check the guest path', source: 'Model review', citations: ['checkout.js'] });
  render(<Toolbar rows={[]} detail={incident('checkout')} inspector={{ ask }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Ask Copilot' }));
  const optIn = screen.getByRole('checkbox', { name: /Send this question/ });
  expect(optIn.checked).toBe(false);
  fireEvent.click(optIn);
  fireEvent.click(screen.getByRole('button', { name: 'Likely cause' }));
  expect(ask).toHaveBeenCalledWith('checkout', 'Likely cause', [], true);
  expect(await screen.findByText(/Model review · 1 source/)).toBeTruthy();
});

test('demo drafts, resolutions and chat stay in a single run', async () => {
  const demo = createDemo();
  const answer = await demo.ask('checkout', 'How do I fix this?');
  expect(answer.citations).toEqual(['src/orders/guest.js']);
  await demo.resolveIncident('checkout', { note: 'Fixed and verified' });
  await demo.generateDraft('checkout');
  const draft = await demo.getDraft('checkout');
  expect(draft.content.actionItems[0].title).toBe('Fixed and verified');
  expect((await demo.getIncident('checkout')).status).toBe('resolved');
  const clean = createDemo();
  expect((await clean.getIncident('checkout')).status).toBe('open');
  expect(await clean.getDraft('checkout')).toBeUndefined();
});

test('replay counts only observed events, restoring resolutions at their recorded time', async () => {
  const rows = await createDemo().fetchAllIncidents();
  const timeline = frames(rows);
  expect(timeline.length).toBeGreaterThan(18);
  expect(replay(rows, timeline[0])).toMatchObject([{ service: 'database', eventCount: 53 }]);
  const worker = rows.find((r) => r.service === 'worker');
  const end = Date.parse(worker.resolvedAt);
  expect(replay([worker], end - 1)[0].status).toBe('open');
  expect(replay([worker], end)[0].status).toBe('resolved');
  expect(replay(rows, timeline.at(-1)).reduce((sum, r) => sum + r.eventCount, 0)).toBe(630);
  const old = incident();
  expect(replay([old], Date.parse(old.lastSeen) - 1)).toEqual([]);
  expect(replay([old], Date.parse(old.lastSeen))[0].eventCount).toBe(3);
});

test('map includes each downstream service once and isolates projects and environments', () => {
  const row = incident('a', { service: 'api', environment: 'test', dependencies: ['cache', 'cache', 'api'] });
  const { nodes, edges } = graph([row]);
  expect(nodes.map((n) => n.label)).toEqual(['api', 'cache']);
  expect(edges).toHaveLength(1);
  const islands = [
    { id: 'a', label: 'Shop', incidents: [row, incident('b', { service: 'billing', environment: 'prod' })] },
    { id: 'b', label: 'Mail', incidents: [incident('c', { service: 'smtp', environment: 'prod' })] },
  ];
  const inspect = vi.fn();
  render(<ServiceMap islands={islands} inspect={inspect} />);
  expect(screen.queryByText('billing')).toBeNull();
  expect(screen.queryByText('smtp')).toBeNull();
  fireEvent.change(screen.getByLabelText('Replay environment'), { target: { value: 'prod' } });
  fireEvent.click(screen.getByRole('button', { name: 'billing · 3 events' }));
  expect(inspect).toHaveBeenCalledWith(expect.objectContaining({ id: 'b', projectId: 'a' }));
  fireEvent.change(screen.getByLabelText('Replay project'), { target: { value: 'b' } });
  expect(screen.queryByText('billing')).toBeNull();
  expect(screen.getByRole('button', { name: 'smtp · 3 events' })).toBeTruthy();
});

test('the simulated checkout fix needs explicit approval before copying and keeps the incident open', async () => {
  const {FixReview} = await import('../src/components/FixReview');
  const demo = createDemo();
  const action = vi.fn((operation,data) => demo[operation]('checkout',data));
  const panel = async () => <FixReview incident={await demo.getIncident('checkout')} demo onAction={action}/>;
  const {rerender} = render(await panel());
  fireEvent.click(screen.getByText('Example fix'));
  fireEvent.click(screen.getByRole('button',{name:'Review simulated fix'}));
  rerender(await panel());
  expect(screen.queryByText('Copy approved code')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Approve fix'}));
  expect(action).toHaveBeenLastCalledWith('reviewFix',{id:'checkout',status:'approved'});
  rerender(await panel());
  expect(screen.getByRole('button',{name:'Copy approved code'})).toBeTruthy();
  expect((await demo.getIncident('checkout')).status).toBe('open');
});
