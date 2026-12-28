// The Expo example of guide/image.md. Only its types are checked: it needs an app.
import { File, Paths } from "expo-file-system";
import { makeThumbnail } from "./image";

export async function thumbnailInCache(photoUri: string): Promise<string> {
  const thumbnail = new File(Paths.cache, `thumbnail-${Date.now()}.jpg`);
  await makeThumbnail(photoUri, thumbnail.uri);
  return thumbnail.uri;
}
