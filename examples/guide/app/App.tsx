// The app of guide/first-module.md.
import { useState } from "react";
import { Button, StyleSheet, Text, TextInput, View } from "react-native";
import { countPrimes, countWords } from "my-native";

export default function App() {
  const [text, setText] = useState("Hello from Rust");
  const [primes, setPrimes] = useState<number>();

  return (
    <View style={styles.screen}>
      <TextInput accessibilityLabel="Text" value={text} onChangeText={setText} style={styles.input} />
      <Text>{`Words: ${countWords(text)}`}</Text>
      <Button title="Count primes" onPress={async () => setPrimes(await countPrimes(1_000_000))} />
      <Text>{`Primes: ${primes ?? "not counted"}`}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: "center", gap: 16, padding: 24, backgroundColor: "white" },
  input: { borderWidth: 1, borderColor: "gray", padding: 12 },
});
