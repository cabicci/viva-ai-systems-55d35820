// Release switch shared by the checkout endpoint and the price screens.
// Only paid starts are paused. Grant redemption, portal and settlement stay available.
export const PAID_PURCHASES_PAUSED: boolean = true;

// Enabling this subset requires a separate release decision and the database
// order restriction first. The global card and renewal pause stays in force.
export const PRO_MONTH_INSTAPAY_OPEN: boolean = false;
