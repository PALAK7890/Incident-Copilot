export const tokens = {
  butter: '#FFEDAB', oat: '#F0E6DA', cherry: '#75070C', olive: '#4F6815',
  mustard: '#A87400', rose: '#C08081', ink: '#2E0A0C', oatDeep: '#E2D5C3',
} as const;

export const priorityColors = {
  urgent: tokens.cherry, mid: tokens.mustard, easy: tokens.olive, resolved: tokens.oatDeep,
};
