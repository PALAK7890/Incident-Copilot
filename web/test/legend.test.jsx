import React from 'react';
import {render,screen,within} from '@testing-library/react';
import {test,expect,vi} from 'vitest';
import {Sidebar} from '../src/components/Sidebar';
vi.mock('../src/lib/priority',async original=>({...await original(),MID_THRESHOLD:30,URGENT_THRESHOLD:310}));

test('C24 the sidebar derives its rule from priority thresholds and pairs words with glyphs',()=>{
  render(<Sidebar islands={[]} active={new Set()} view="world"/>);
  const rail=within(screen.getByRole('navigation'));
  for(const name of ['Urgent','Mid','Easy'])expect(rail.getByText(name).querySelector('svg')).toBeTruthy();
  expect(rail.getByText('Priority is based on how many times the error happened: 310 or more is urgent, 30 to 309 is mid, under 30 is easy. It does not measure business impact.')).toBeTruthy();
});
