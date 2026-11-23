/** 给模型看的缩略图：统一转成小 JPEG，避免动图/大图把请求打爆。 */
export async function previewImage(
  input: Buffer,
): Promise<{ data: string; mediaType: string } | null> {
  try {
    const { default: sharp } = await import("sharp");
    const out = await sharp(input, { animated: false, pages: 1 })
      .rotate()
      .resize({ width: 320, height: 320, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 72 })
      .toBuffer();
    return { data: out.toString("base64"), mediaType: "image/jpeg" };
  } catch {
    return null;
  }
}
