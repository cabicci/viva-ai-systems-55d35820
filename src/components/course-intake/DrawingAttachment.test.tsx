import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DrawingAttachment } from "./DrawingAttachment";

const storage = vi.hoisted(() => ({ upload: vi.fn(), exists: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { storage: { from: () => storage } },
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function setup() {
  const onAttach = vi.fn();
  const onBusy = vi.fn();
  render(
    <DrawingAttachment
      account="learner"
      english
      value="Existing draft"
      disabled={false}
      busy={false}
      onAttach={onAttach}
      onBusy={onBusy}
    />,
  );
  return { onAttach, onBusy, input: screen.getByLabelText(/Attach one photo/) };
}

it("retains a legacy text submission and attaches a private, immutable reference on confirmed upload", async () => {
  const { onAttach, input } = setup();
  expect(screen.getByRole("textbox")).toHaveValue("Existing draft");
  storage.upload.mockResolvedValue({ error: null });
  const bytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const file = new File([bytes], "poses.png", { type: "image/png" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() =>
    expect(onAttach).toHaveBeenCalledWith(
      expect.stringMatching(/^drawing:learner\/[a-f0-9]{64}\.png$/),
    ),
  );
  expect(storage.upload).toHaveBeenCalledWith(expect.any(String), file, { upsert: false });
});

it("keeps the previous answer when the file cannot be attached", async () => {
  const { onAttach, input } = setup();
  fireEvent.change(input, {
    target: { files: [new File(["invalid"], "drawing.pdf", { type: "application/pdf" })] },
  });
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(storage.upload).not.toHaveBeenCalled();
  expect(onAttach).not.toHaveBeenCalled();
});
