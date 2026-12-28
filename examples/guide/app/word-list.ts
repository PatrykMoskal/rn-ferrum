import { WordList, type WordListener } from "my-native";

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
