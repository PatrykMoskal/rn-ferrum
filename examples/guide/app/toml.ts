import { TomlError, tomlKeys } from "my-native";

export async function describeToml(text: string): Promise<string> {
  try {
    const keys = await tomlKeys(text);
    return `Names: ${keys.join(", ")}`;
  } catch (error) {
    if (TomlError.Invalid.instanceOf(error)) {
      return `Line ${error.inner.line}: ${error.inner.reason}`;
    }
    throw error;
  }
}
