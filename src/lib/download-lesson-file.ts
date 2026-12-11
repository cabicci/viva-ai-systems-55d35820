import { supabase } from "@/integrations/supabase/client";

export async function downloadLessonFile(
  bucket: "academic-downloads" | "technical-downloads",
  path: string,
  filename: string,
  current: () => boolean,
) {
  if (!current()) return;
  const result = await supabase.storage.from(bucket).download(
    path,
    { cacheNonce: crypto.randomUUID() },
    { cache: "no-store" },
  );
  if (!current()) return;
  if (result.error || !result.data) throw new Error("LESSON_DOWNLOAD_UNAVAILABLE");

  const url = URL.createObjectURL(result.data.slice(0, result.data.size, "application/octet-stream"));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    // The browser may start reading the object after the click returns.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
