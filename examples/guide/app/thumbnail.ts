import { type ImageSize, OutputFormat, resizeImageFile } from "rn-ferrum-image";

export async function makeThumbnail(photo: string, thumbnail: string): Promise<ImageSize> {
  return resizeImageFile(photo, thumbnail, {
    maxWidth: 400,
    maxHeight: 400,
    format: OutputFormat.Jpeg,
    quality: 80,
  });
}
