import { type Match, searchFile, SearchOptions } from "my-native";

let running: AbortController | undefined;

/** Stops the search that still runs, and starts a new one. */
export async function searchAgain(path: string, text: string): Promise<Match[] | undefined> {
  running?.abort();
  running = new AbortController();
  const { signal } = running;
  try {
    return await searchFile(path, SearchOptions.create({ text }), { signal });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return undefined;
    throw error;
  }
}
