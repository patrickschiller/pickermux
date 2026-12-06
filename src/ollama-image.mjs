const MIME_PREFIX = /^data:image\/(png|jpeg|webp);base64,/u;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);

function matchesFormat(bytes, format) {
  if (format === "png") {
    return bytes.length >= 33 && bytes.subarray(0, 8).equals(PNG_SIGNATURE) &&
      bytes.readUInt32BE(8) === 13 && bytes.toString("latin1", 12, 16) === "IHDR";
  }
  if (format === "jpeg") {
    return bytes.length >= 4 && bytes.subarray(0, 3).equals(JPEG_SIGNATURE);
  }
  return bytes.length >= 20 && bytes.toString("latin1", 0, 4) === "RIFF" &&
    bytes.readUInt32LE(4) === bytes.length - 8 && bytes.toString("latin1", 8, 12) === "WEBP" &&
    ["VP8 ", "VP8L", "VP8X"].includes(bytes.toString("latin1", 12, 16));
}

export function ollamaImageBase64(value, maxBytes) {
  if (typeof value !== "string" || value.length > maxBytes) return undefined;
  const prefix = MIME_PREFIX.exec(value);
  if (!prefix) return undefined;
  const encoded = value.slice(prefix[0].length);
  if (encoded.length === 0 || encoded.length % 4 !== 0) return undefined;
  // Node's decoder accepts whitespace and alternate encodings. Require the
  // exact canonical form and check the container header without decoding pixels.
  const bytes = Buffer.from(encoded, "base64");
  return bytes.toString("base64") === encoded && matchesFormat(bytes, prefix[1])
    ? encoded : undefined;
}

export function ollamaUserImageInput(input) {
  return Array.isArray(input) && input.some((item) =>
    (item?.type === "message" || item?.type === undefined) &&
    item?.role === "user" && Array.isArray(item.content) &&
    item.content.some((part) => part?.type === "input_image"));
}
