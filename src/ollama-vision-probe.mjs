import { randomInt } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

const PALETTE = [
  ["red", [239, 36, 32]],
  ["green", [26, 176, 58]],
  ["blue", [37, 98, 235]],
  ["yellow", [250, 225, 19]],
  ["purple", [145, 45, 192]],
  ["orange", [248, 125, 23]],
];
const STRIPE_COUNT = 4;
const STRIPE_WIDTH = 64;
const HEIGHT = 96;

function pngChunk(type, body) {
  const chunk = Buffer.alloc(12 + body.length);
  chunk.writeUInt32BE(body.length);
  chunk.write(type, 4, "ascii");
  body.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

export function createOllamaVisionProbe() {
  // The prompt lists all possible colors in a fixed order. Only the image
  // reveals which four colors were chosen and their arrangement.
  const palette = [...PALETTE];
  const stripes = Array.from({ length: STRIPE_COUNT }, () =>
    palette.splice(randomInt(palette.length), 1)[0]);
  const width = STRIPE_COUNT * STRIPE_WIDTH;
  const row = Buffer.alloc(1 + width * 3);
  for (const [index, [, rgb]] of stripes.entries()) {
    const start = 1 + index * STRIPE_WIDTH * 3;
    row.fill(Buffer.from(rgb), start, start + STRIPE_WIDTH * 3);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(HEIGHT, 4);
  header[8] = 8;
  header[9] = 2;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.concat(Array(HEIGHT).fill(row)))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return {
    imageUrl: "data:image/png;base64," + png.toString("base64"),
    answer: stripes.map(([name]) => name).join(","),
    prompt: "Name the colors of the four vertical stripes from left to right. " +
      "Use only red, green, blue, yellow, purple, or orange. " +
      "Give exactly four comma-separated color names with no other text.",
  };
}
