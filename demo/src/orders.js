export function getOrder(id, replayMissingCustomer = false) {
  const order = { id, amount: 4200, currency: 'USD' };
  if (id !== '1') order.customer = { name: 'Demo customer' };
  // Only the explicit null-deref exercise should replay the pre-fix behavior.
  order.customerName = replayMissingCustomer ? order.customer.name : order.customer?.name ?? 'Guest';
  return order;
}
