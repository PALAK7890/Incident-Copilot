interface Sample {
  slug: string;
  area: 'payments' | 'storefront' | 'notifications';
  symptom: string;
  operation: string;
  status: 'open' | 'investigating' | 'resolved';
  events: number;
  daysAgo: number;
  note?: string;
  draft?: boolean;
  previousSlug?: string;
}

// Chronology is relative to the first seed. The slugs are permanent identifiers.
export const samples: Sample[] = [
  {slug:'gateway-delay', area:'payments', symptom:'Gateway exceeded its deadline', operation:'authorize', status:'open', events:248, daysAgo:1},
  {slug:'cart-subtotal', area:'storefront', symptom:'Cart subtotal is missing', operation:'priceCart', status:'open', events:18, daysAgo:2},
  {slug:'mail-queue', area:'notifications', symptom:'Mail queue rejected a delivery', operation:'enqueue', status:'open', events:12, daysAgo:1},
  {slug:'receipt-rounding', area:'payments', symptom:'Rounded receipt total differs', operation:'buildReceipt', status:'open', events:5, daysAgo:3},
  {slug:'asset-missing', area:'storefront', symptom:'Thumbnail asset is missing', operation:'loadThumbnail', status:'open', events:1, daysAgo:1},
  {slug:'mail-format', area:'notifications', symptom:'Address format is unsupported', operation:'parseAddress', status:'investigating', events:16, daysAgo:2},
  {slug:'refund-window', area:'payments', symptom:'Refund window closed early', operation:'scheduleRefund', status:'investigating', events:21, daysAgo:3},
  {slug:'stock-version', area:'storefront', symptom:'Inventory version expired', operation:'reserveStock', status:'resolved', events:32, daysAgo:16,
    note:'The demo stock check now reads the current inventory version.', draft:true},
  {slug:'stock-recurrence', previousSlug:'stock-version', area:'storefront', symptom:'Inventory version expired again', operation:'reserveStock', status:'resolved', events:7, daysAgo:4,
    note:'The demo retry now refreshes its inventory version.', draft:true},
  {slug:'digest-empty', area:'notifications', symptom:'Digest contained no recipients', operation:'buildDigest', status:'resolved', events:6, daysAgo:7,
    note:'The demo digest skips empty groups.'},
  {slug:'ledger-unit', area:'payments', symptom:'Ledger amount has an invalid unit', operation:'postEntry', status:'resolved', events:9, daysAgo:9,
    note:'The demo ledger normalizes currency units.'},
  {slug:'search-page', area:'storefront', symptom:'Search page cursor is missing', operation:'pageSearch', status:'resolved', events:3, daysAgo:10},
  {slug:'retry-window', area:'notifications', symptom:'Delivery retry expired early', operation:'retryDelivery', status:'resolved', events:11, daysAgo:12},
  {slug:'tax-band', area:'payments', symptom:'Tax band could not be loaded', operation:'lookupTax', status:'resolved', events:2, daysAgo:14},
];
