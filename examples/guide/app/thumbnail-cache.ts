import { File, Paths } from "expo-file-system";
import { makeThumbnail } from "./thumbnail";

export async function thumbnailInCache(photoUri: string): Promise<string> {
  const thumbnail = new File(Paths.cache, `thumbnail-${Date.now()}.jpg`);
  await makeThumbnail(photoUri, thumbnail.uri);
  return thumbnail.uri;
}
