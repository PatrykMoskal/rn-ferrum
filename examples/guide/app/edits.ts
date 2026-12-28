import { Align, applyEdit, Edit } from "my-native";

export function edits(): string[] {
  return [
    applyEdit("one", new Edit.Append({ text: " two" })),
    applyEdit("one", new Edit.Pad({ width: 6, align: Align.Right })),
    applyEdit("one", new Edit.Clear()),
  ];
}
