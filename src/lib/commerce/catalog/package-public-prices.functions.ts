import { createServerFn } from "@tanstack/react-start";
import { loadPublishedPrices } from "./package-public-prices.server";

export const readPublicPrices = createServerFn({ method: "GET" }).handler(() =>
  loadPublishedPrices(),
);
