import { searchFile, SearchOptions } from "my-native";

export async function findErrors(path: string): Promise<string[]> {
  const options = SearchOptions.create({ text: "error", ignoreCase: true });
  const matches = await searchFile(path, options);
  return matches.map(({ lineNumber, line }) => `${lineNumber}: ${line}`);
}
