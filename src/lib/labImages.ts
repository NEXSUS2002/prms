// Images attached to a laboratory result (FR6): the limits, shared by the upload form and the server, and the step
// that prepares each image in the browser before it is sent.

export const LAB_IMAGES = {
  /** at most this many images per result */
  max: 4,
  /** in bytes, all images of one result together, after they are prepared. Sent as base64 (a third larger), this
   *  stays under the 4.5 MB that a Vercel function accepts in one request. */
  totalBytes: 3_000_000,
  /** the longest side of a prepared image, in pixels: enough to read a printout or a film on screen */
  longestSide: 2000,
  /** JPEG quality of a prepared image */
  quality: 0.85,
};

/** What the form sends for one image: a file name and the image's bytes in base64. */
export type ImageUpload = { name: string; data: string };

export type PreparedImage = ImageUpload & { size: number; preview: string };

/** "52 kB", "1.4 MB" */
export const fileSize = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} kB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

/**
 * Turns a photo or scan the technician chose into a JPEG no larger than LAB_IMAGES.longestSide. Drawing it on a
 * canvas and saving it again also drops the photo's hidden details (EXIF), such as where and on which phone it was
 * taken. Browser only.
 */
export async function prepareImage(file: File): Promise<PreparedImage> {
  if (!file.type.startsWith("image/")) throw new Error(`${file.name} is not an image.`);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file); // turns the photo upright, as the camera recorded it
  } catch {
    throw new Error(`${file.name} could not be read. Save it as a JPEG or PNG image and try again.`);
  }
  const scale = Math.min(1, LAB_IMAGES.longestSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#fff"; // a transparent PNG gets a white background, not a black one
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob>((done, fail) =>
    canvas.toBlob((b) => (b ? done(b) : fail(new Error(`${file.name} could not be converted.`))), "image/jpeg", LAB_IMAGES.quality),
  );
  const data = await new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => fail(new Error(`${file.name} could not be read.`));
    reader.readAsDataURL(blob);
  });
  const base = file.name.replace(/\.[^.]*$/, "") || "image";
  return { name: `${base}.jpg`, data, size: blob.size, preview: URL.createObjectURL(blob) };
}
