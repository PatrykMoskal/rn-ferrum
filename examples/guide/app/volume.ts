import { checkedVolume } from "my-native";

export function volumeOrDefault(input: number): number {
  try {
    return checkedVolume(input);
  } catch {
    return 50;
  }
}
