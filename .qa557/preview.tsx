import { createRoot } from "react-dom/client";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META } from "@/lib/locale/types";
import { PackageWorkspace } from "@/components/commerce/AdminPackages";
import { PackagePicker } from "@/components/commerce/PackagePicker";
import { PackageMemberships } from "@/components/commerce/PackageMemberships";
import { PAID_PURCHASES_PAUSED } from "@/lib/commerce/purchase-policy";
import data from "./data.json";
const { user, child, rows, views, source, snapshots } = data;
const params = new URLSearchParams(location.search),
  locale = params.get("locale"),
  page = params.get("screen");
if (!PAID_PURCHASES_PAUSED || !Object.hasOwn(snapshots, locale)) throw Error("Invalid fixture");
const meta = LOCALE_META[locale];
document.documentElement.dir = meta.dir;
document.documentElement.lang = meta.lang;
const unexpected = () => {
  throw Error("Unexpected write");
};
const people = [
  { id: user, name: locale === "en" ? "Myself" : "أنا" },
  { id: child, name: locale === "en" ? "Yara" : "يارا" },
];
const read = async () => ({ ...snapshots[locale], serverTime: new Date().toISOString() });
const review = async (choices) => {
  const match = views.find(
    (v) =>
      v.choices.length === choices.length &&
      choices.every((c, i) =>
        Object.keys(v.choices[i]).every((key) => v.choices[i][key] === c[key]),
      ),
  );
  if (!match) throw Error("Unreviewed choice");
  return match.view;
};
const screen =
  page === "admin" ? (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <PackageWorkspace
        rows={rows.slice(0, 1)}
        targets={[]}
        submit={unexpected}
        reload={unexpected}
        locale={locale}
      />
    </main>
  ) : page === "plans" ? (
    <PackageMemberships accountId={user} read={read} change={unexpected} />
  ) : (
    <PackagePicker
      source={source}
      principal={user}
      recipients={people}
      snapshot="isolated"
      onRetry={unexpected}
      review={review}
    />
  );
createRoot(document.getElementById("root")).render(
  <LocaleProvider effectiveLocale={locale}>{screen}</LocaleProvider>,
);
