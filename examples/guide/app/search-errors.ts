import { SearchError, SearchError_Tags } from "my-native";

export function messageFor(error: unknown): string {
  if (error instanceof Error && SearchError.instanceOf(error)) {
    switch (error.tag) {
      case SearchError_Tags.EmptyText:
        return "Type a text to search for.";
      case SearchError_Tags.Io:
        return `Cannot read ${error.inner.path}: ${error.inner.reason}`;
      case SearchError_Tags.Cancelled:
        return "The search stopped.";
    }
  }
  return String(error);
}
