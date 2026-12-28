// The TypeScript examples of guide/writing-modules.md.
import {
  Align,
  applyEdit,
  checkedVolume,
  Edit,
  type Match,
  searchFile,
  SearchError,
  SearchError_Tags,
  SearchOptions,
  WordList,
  type WordListener,
} from "my-native";

export async function findErrors(path: string): Promise<string[]> {
  const options = SearchOptions.create({ text: "error", ignoreCase: true });
  const matches = await searchFile(path, options);
  return matches.map(({ lineNumber, line }) => `${lineNumber}: ${line}`);
}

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

export function edits(): string[] {
  return [
    applyEdit("one", new Edit.Append({ text: " two" })),
    applyEdit("one", new Edit.Pad({ width: 6, align: Align.Right })),
    applyEdit("one", new Edit.Clear()),
  ];
}

export function volumeOrDefault(input: number): number {
  try {
    return checkedVolume(input);
  } catch {
    return 50;
  }
}

export function sortedWords(words: string[]): string[] {
  const list = new WordList();
  try {
    for (const word of words) list.add(word);
    return list.words().sort();
  } finally {
    // Frees the Rust object now, not when the garbage collector finds it.
    list.uniffiDestroy();
  }
}

export async function visitedWords(list: WordList): Promise<string[]> {
  const visited: string[] = [];
  const listener: WordListener = {
    onWord(word) {
      visited.push(word);
    },
  };
  await list.visit(listener);
  return visited;
}
