import { useId, useMemo } from "react";
import { countries } from "@/lib/commerce/catalog/residence-country";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/lib/locale/locale-context";
import { getUiString } from "@/lib/locale/ui-strings";

export function ResidenceCountry({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (country: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const { locale } = useLocale();
  const language = locale === "en" ? "en" : "ar";
  const options = useMemo(() => {
    const names = new Intl.DisplayNames([language], { type: "region" });
    return countries
      .map((code) => ({ code, name: names.of(code) ?? code }))
      .sort((a, b) => a.name.localeCompare(b.name, language));
  }, [language]);
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <select
        className="min-h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-foreground"
        id={id}
        autoComplete="off"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        <option value="">{getUiString(locale, "plans.catalogue.countryChoose")}</option>
        {options.map(({ code, name }) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
}
