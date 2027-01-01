const DEVICE_KEY = "lovable.device_id";

// Browser-only. All tabs of this origin must claim the same device.
export function getDeviceId(): string {
  if (typeof window === "undefined") {
    throw new Error("getDeviceId called on the server");
  }
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}
