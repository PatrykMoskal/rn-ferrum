// The TypeScript examples of guide/image.md and of modules/image/README.md.
import {
  ImageError,
  ImageError_Tags,
  type ImageSize,
  OutputFormat,
  resizeImage,
  type ResizedImage,
  resizeImageFile,
} from "rn-ferrum-image";

export async function makeThumbnail(photo: string, thumbnail: string): Promise<ImageSize> {
  return resizeImageFile(photo, thumbnail, {
    maxWidth: 400,
    maxHeight: 400,
    format: OutputFormat.Jpeg,
    quality: 80,
  });
}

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

export function describeImageError(error: unknown): string {
  if (error instanceof Error && ImageError.instanceOf(error)) {
    switch (error.tag) {
      case ImageError_Tags.InvalidOptions:
        return `Wrong options: ${error.inner.reason}`;
      case ImageError_Tags.UnsupportedFormat:
        return "The image is not a JPEG or a PNG.";
      case ImageError_Tags.TooLarge:
        return "The image is too large.";
      case ImageError_Tags.Decode:
        return `The image is damaged: ${error.inner.reason}`;
      case ImageError_Tags.Encode:
        return `The result cannot be written as an image: ${error.inner.reason}`;
      case ImageError_Tags.Io:
        return `A file cannot be read or written: ${error.inner.reason}`;
      case ImageError_Tags.Cancelled:
        return "The resize stopped.";
    }
  }
  return String(error);
}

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
