// Transfer codes accepted by the existing commerce API. Admin is a grant,
// not a payment method. Paymob has no enabled checkout adapter.
export const transferCodes = ["instapay", "wallet", "bank"] as const;
export type TransferCode = (typeof transferCodes)[number];
export type CheckoutMethod = "stripe" | TransferCode;
export const checkoutMethods: readonly CheckoutMethod[] = ["stripe", ...transferCodes];

export function isTransfer(code: string): code is TransferCode {
  return transferCodes.some((known) => known === code);
}
export function egpOnly(code: string) {
  return code === "instapay" || code === "wallet";
}
