import * as React from "react";
import { flushSync } from "react-dom";
import { Eye, EyeOff } from "lucide-react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type PasswordInputProps = Omit<React.ComponentProps<typeof Input>, "type" | "dir" | "ref"> & {
  showLabel: string;
  hideLabel: string;
};

export function PasswordInput({
  showLabel,
  hideLabel,
  className,
  disabled,
  ...props
}: PasswordInputProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [visible, setVisible] = React.useState(false);

  // Hide the text again as soon as the form is submitted.
  React.useEffect(() => {
    const form = inputRef.current?.form;
    const mask = () => setVisible(false);
    form?.addEventListener("submit", mask);
    form?.addEventListener("reset", mask);
    window.addEventListener("pagehide", mask);
    return () => {
      form?.removeEventListener("submit", mask);
      form?.removeEventListener("reset", mask);
      window.removeEventListener("pagehide", mask);
    };
  }, []);

  function toggle() {
    const el = inputRef.current;
    // Restore the caret only when the field has focus: setSelectionRange can steal focus in Safari.
    const active = el !== null && document.activeElement === el ? el : null;
    const start = active ? active.selectionStart : null;
    const end = active ? active.selectionEnd : null;
    const direction = active?.selectionDirection ?? undefined;
    flushSync(() => setVisible((current) => !current));
    if (active) active.setSelectionRange(start, end, direction);
  }

  const Icon = visible ? EyeOff : Eye;

  return (
    <div className="relative" dir="ltr">
      <Input
        {...props}
        ref={inputRef}
        type={visible ? "text" : "password"}
        dir="ltr"
        disabled={disabled}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className={cn("pe-[48px] [&::-ms-reveal]:hidden", className)}
      />
      <button
        type="button"
        disabled={disabled}
        aria-controls={props.id}
        aria-label={visible ? hideLabel : showLabel}
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggle}
        className="absolute inset-y-0 end-0 flex w-[44px] items-center justify-center rounded-md text-muted-foreground transition-colors after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
      >
        <Icon aria-hidden="true" className="size-[20px]" />
      </button>
    </div>
  );
}
