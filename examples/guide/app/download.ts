import { OutputFormat, resizeImage, type ResizedImage } from "rn-ferrum-image";

export async function downloadSmall(url: string): Promise<ResizedImage> {
  const response = await fetch(url);
  const photo = await response.arrayBuffer();
  return resizeImage(photo, {
    maxWidth: 800,
    maxHeight: 600,
    format: OutputFormat.Png,
    quality: 100, // PNG ignores it, but it must be from 1 to 100.
  });
}
