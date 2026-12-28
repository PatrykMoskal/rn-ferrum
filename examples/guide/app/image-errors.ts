import { ImageError, ImageError_Tags } from "rn-ferrum-image";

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
