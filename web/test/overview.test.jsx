import React from 'react';
import {render, screen, fireEvent, within} from '@testing-library/react';
import {test, expect, vi} from 'vitest';
import {App} from '../src/components/App';
import {addConnection} from '../src/lib/connections';
import {connection, incident, detail} from './fixtures';

vi.mock('../src/scene/createWorld', () => ({
  createWorld: () => ({
    update: vi.fn(),
    onSelect: vi.fn(),
    resize: vi.fn(),
    setFilter: vi.fn(),
    dispose: vi.fn(),
  }),
}));

function overview() {
  addConnection(connection);
  const rows = [
    incident('a', {message: 'Low volume', eventCount: 2}),
    incident('b', {message: 'Checkout stalled', eventCount: 240}),
    incident('c', {message: 'Fixed', status: 'resolved', eventCount: 800}),
  ];
  const client = {
    fetchAllIncidents: async () => rows,
    getIncident: async (id) => detail(rows.find((r) => r.id === id)),
  };
  render(<App initialView="overview" makeClient={() => client} />);
}
test('overview prioritizes unresolved incidents and opens their existing detail workflow', async () => {
  overview();
  const pins = await screen.findAllByRole('button', {name: /^Inspect /});
  expect(pins.map((p) => p.getAttribute('aria-label'))).toEqual([
    'Inspect Checkout stalled',
    'Inspect Low volume',
  ]);
  fireEvent.click(pins[0]);
  const panel = within(await screen.findByRole('complementary'));
  expect(panel.getByText('Checkout stalled')).toBeTruthy();
  fireEvent.click(panel.getByText('More details'));
  expect(panel.getByText('Incident timeline')).toBeTruthy();
});
test('analytics uses loaded rows and remembers only an explicitly selected theme', async () => {
  overview();
  await screen.findByText('Checkout stalled');
  expect(localStorage.length).toBe(0);
  fireEvent.click(screen.getByRole('button', {name: 'Use light mode'}));
  expect(localStorage.getItem('incident-theme')).toBe('light');
  fireEvent.click(screen.getByRole('button', {name: 'Analytics'}));
  expect(screen.getByText('1,042 events · 2 active · 1 resolved')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Activity period'), {target: {value: '7'}});
  expect(screen.getAllByRole('button', {name: /new incidents$/})).toHaveLength(7);
});
test('first visit offers connection without fabricated incident data', () => {
  render(<App initialView="overview" />);
  expect(screen.queryByText('Live monitoring')).toBeNull();
  fireEvent.click(screen.getByRole('button', {name: 'Connect a project'}));
  expect(screen.getByLabelText('API endpoint')).toBeTruthy();
});
