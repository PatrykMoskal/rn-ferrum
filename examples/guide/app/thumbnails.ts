import { OutputFormat, resizeImageFile } from "rn-ferrum-image";

export async function makeThumbnails(photos: string[], signal: AbortSignal): Promise<string[]> {
  const thumbnails: string[] = [];
  // One after the other. A file that is ready stays, also after an abort.
  for (const photo of photos) {
    const thumbnail = `${photo}.small.jpg`;
    const options = { maxWidth: 400, maxHeight: 400, format: OutputFormat.Jpeg, quality: 80 };
    await resizeImageFile(photo, thumbnail, options, { signal });
    thumbnails.push(thumbnail);
  }
  return thumbnails;
}
