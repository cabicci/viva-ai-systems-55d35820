export const books = [
  { id: "A", title: "atlas", topic: "astronomy", length: "long" },
  { id: "B", title: "mysteryBook", topic: "mystery", length: "short" },
  { id: "C", title: "artBook", topic: "art", length: "short" },
] as const;

export const profiles = [
  { id: "R1", topic: "astronomy", length: "short" },
  { id: "R2", topic: "astronomy", length: "short" },
  { id: "R3", topic: "art", length: "long" },
  { id: "R4", topic: "mystery", length: "short" },
] as const;

export function rankBooks(lengthWeight: number) {
  const counts = { A: 0, B: 0, C: 0 };
  const rows = profiles.map(profile => {
    const order = books.map(book => ({
      id: book.id,
      score: Number(book.topic === profile.topic) * 2 + Number(book.length === profile.length) * lengthWeight,
    })).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    counts[order[0].id]++;
    return { profile: profile.id, order };
  });
  return { counts, rows };
}

export function projectWeight(value: string | number | undefined) {
  if (typeof value !== "string" || !["w0", "w2", "w3", "w4"].includes(value)) return null;
  return Number(value.slice(1));
}

