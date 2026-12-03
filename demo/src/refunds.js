async function submitRefund() {
  throw new Error('Demo refund provider rejected the transfer');
}

export function queueRefund() {
  // This demo regression acknowledges the request without awaiting the provider.
  submitRefund();
}
