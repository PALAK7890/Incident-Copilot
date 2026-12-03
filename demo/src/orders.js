export function getOrder(id, requireCustomer) {
  const order = { id, amount: 4200, currency: 'USD' };
  if (id !== '1') order.customer = { name: 'Demo customer' };
  if (requireCustomer) order.customerName = order.customer.name;
  return order;
}
