// Package sales are independent of the retired checkout. The database also
// requires an enabled package order switch and a configured payment method.
export const PACKAGE_PURCHASES_PAUSED: boolean = false;

// Legacy checkout and card payments remain paused.
// Only paid starts are paused. Grant redemption, portal and settlement stay available.
export const PAID_PURCHASES_PAUSED: boolean = true;

// Enabling this subset requires a separate release decision and the database
// order restriction first. The global card and renewal pause stays in force.
export const PRO_MONTH_INSTAPAY_OPEN: boolean = false;
