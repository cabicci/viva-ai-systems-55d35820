import { getCountries } from "libphonenumber-js";

export const countries = getCountries();
export function isResidenceCountry(code: unknown): code is string {
  return typeof code === "string" && countries.some((country) => country === code);
}
