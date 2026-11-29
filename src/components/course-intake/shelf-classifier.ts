export type Shelf = "ring" | "disk";
export type ExampleLabel = Shelf | "skip";
export type Colour = "coral" | "teal";
export type Picture = { id: string; shape: Shelf; colour: Colour; pixels: Uint8Array };
const size = 24;
const ink = { coral: [218, 81, 57], teal: [31, 151, 154] };

function picture(
  id: string,
  shape: Shelf,
  colour: Colour,
  radius: number,
  dx = 0,
  dy = 0,
): Picture {
  const pixels = new Uint8Array(size * size * 3).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x - 11.5 - dx, y - 11.5 - dy);
      if (distance <= radius && (shape === "disk" || distance >= radius * 0.62)) {
        pixels.set(ink[colour], (y * size + x) * 3);
      }
    }
  }
  return { id, shape, colour, pixels };
}

export const training = [
  picture("A1", "ring", "coral", 8),
  picture("A2", "disk", "teal", 8),
  picture("A3", "ring", "teal", 8),
  picture("A4", "disk", "coral", 8),
];
export const testing = [
  picture("B1", "ring", "coral", 8, 1),
  picture("B2", "ring", "teal", 8, -1),
  picture("B3", "disk", "coral", 8, 0, -1),
  picture("B4", "disk", "teal", 8, 0, 1),
];
export const transfer = [
  picture("C1", "ring", "teal", 8.7, 1, 1),
  picture("C2", "disk", "coral", 7.5, -1, 1),
];
export const initialLabels: ExampleLabel[] = ["ring", "disk", "skip", "skip"];

// Read only RGB values. The reference shelf is used after prediction for scoring.
function features(pixels: Uint8Array) {
  let red = 0,
    green = 0,
    blue = 0,
    count = 0;
  for (let i = 0; i < pixels.length; i += 3) {
    if (pixels[i] === 255 && pixels[i + 1] === 255 && pixels[i + 2] === 255) continue;
    red += pixels[i];
    green += pixels[i + 1];
    blue += pixels[i + 2];
    count++;
  }
  return [red / count / 255, green / count / 255, blue / count / 255, count / (size * size)];
}
export function evaluate(labels: ExampleLabel[], samples = testing) {
  const examples = training.flatMap((piece, i) =>
    labels[i] === "skip"
      ? []
      : [{ id: piece.id, label: labels[i], vector: features(piece.pixels) }],
  );
  if (!examples.some((e) => e.label === "ring") || !examples.some((e) => e.label === "disk")) {
    throw new Error("missing-shelf");
  }
  return samples.map((sample) => {
    const vector = features(sample.pixels);
    const candidates = examples.map((example) => ({
      example,
      distance: vector.reduce((sum, x, i) => sum + (x - example.vector[i]) ** 2, 0),
    }));
    const nearest = candidates.reduce((a, b) => (a.distance <= b.distance ? a : b)).example;
    return {
      id: sample.id,
      nearest: nearest.id,
      predicted: nearest.label as Shelf,
      correct: sample.shape,
      missed: sample.shape !== nearest.label,
    };
  });
}

// Lossless SVG run lengths draw the same RGB raster used for training and scoring.
export function picturePaths(pixels: Uint8Array) {
  let path = "";
  for (let y = 0; y < size; y++) {
    let x = 0;
    while (x < size) {
      const start = x;
      while (x < size && pixels[(y * size + x) * 3] !== 255) x++;
      if (x > start) path += `M${start} ${y}h${x - start}v1H${start}z`;
      x++;
    }
  }
  return path;
}
export function pictureColour(p: Picture) {
  const i = p.pixels.findIndex((x, i) => i % 3 === 0 && x !== 255);
  return `rgb(${p.pixels[i]},${p.pixels[i + 1]},${p.pixels[i + 2]})`;
}
