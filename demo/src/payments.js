export function authorizePayment(order) {
  const gateway = { authorize: () => ({ accepted: true }) };
  return gateway.authorise(order.amount);
}
