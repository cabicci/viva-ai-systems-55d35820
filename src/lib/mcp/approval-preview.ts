/** Show meaningful review details without putting multi-megabyte binary data
 * into the DOM. The stored approval still binds the exact, unmodified input. */
export function approvalPreview(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(approvalPreview);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        key === "base64" && typeof item === "string"
          ? {
              encoding: "base64",
              estimatedBytes:
                Math.floor((item.length * 3) / 4) -
                (item.endsWith("==") ? 2 : item.endsWith("=") ? 1 : 0),
              preview:
                "Binary file; review the accompanying filename, MIME type and exact request fingerprint.",
            }
          : approvalPreview(item),
      ]),
    );
  return value;
}
