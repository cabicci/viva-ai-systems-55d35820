// Isolate identifiers as written, including grouped Arabic-Indic digits.
// Keep Arabic words in their natural direction and preserve the original text
// for copying. Do not infer account numbers from free-form instructions.
const arabicRuns = /((?:(?=\p{Script_Extensions=Arabic})[\p{L}\p{M}])+)/u;

function destinationParts(value: string) {
  if (!value || /\p{Bidi_Control}/u.test(value)) return value;
  const parts = value.split(arabicRuns);
  return parts.map((part, index) => {
    if (!part || index % 2 === 1 || (parts.length > 1 && !/\p{Nd}/u.test(part))) return part;
    const identifier = part.trim();
    if (!identifier) return part;
    const start = part.indexOf(identifier);
    return [
      part.slice(0, start),
      <span key={index} dir="ltr" className="[unicode-bidi:isolate-override]">
        {identifier}
      </span>,
      part.slice(start + identifier.length),
    ];
  });
}

export function TransferDestination({ value }: { value: string }) {
  return (
    <bdi dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">
      {destinationParts(value)}
    </bdi>
  );
}
