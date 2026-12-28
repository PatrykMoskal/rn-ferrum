import { useCallback, useEffect, useState } from "react";
import { Button, Image, ScrollView, StyleSheet, Text, View } from "react-native";
import { BENCHMARK_NOTE, runBenchmark, type BenchmarkResult } from "./benchmark";
import { resizeFixture, runChecks, type CheckResult } from "./checks";

const CHUNK = 8192;

function toDataUri(jpeg: ArrayBuffer): string {
  const bytes = new Uint8Array(jpeg);
  let binary = "";
  // In parts, because a call has a limit on its number of arguments.
  for (let start = 0; start < bytes.length; start += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(start, start + CHUNK));
  }
  return `data:image/jpeg;base64,${btoa(binary)}`;
}

export default function DemoScreen() {
  const [results, setResults] = useState<CheckResult[]>([]);
  const [imageUri, setImageUri] = useState<string>();
  const [benchmark, setBenchmark] = useState<BenchmarkResult[]>([]);
  const [error, setError] = useState<string>();
  const [running, setRunning] = useState(false);

  const run = useCallback(async () => {
    setRunning(true);
    setResults([]);
    setImageUri(undefined);
    setError(undefined);
    try {
      setResults(await runChecks());
      setImageUri(toDataUri((await resizeFixture()).data));
    } catch (cause) {
      setError(String(cause));
    } finally {
      setRunning(false);
    }
  }, []);

  const compare = useCallback(async () => {
    setRunning(true);
    setBenchmark([]);
    setError(undefined);
    try {
      setBenchmark(await runBenchmark());
    } catch (cause) {
      setError(String(cause));
    } finally {
      setRunning(false);
    }
  }, []);

  useEffect(() => {
    void run();
  }, [run]);

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Text style={styles.title}>rn-ferrum</Text>
      {results.map(({ name, ok, detail }) => {
        const result = ok ? "passed" : "failed";
        return (
          <View key={name} accessible accessibilityLabel={`${name}: ${result}`} style={styles.row}>
            <Text style={ok ? styles.passed : styles.failed}>{`${name}: ${result}`}</Text>
            <Text>{detail}</Text>
          </View>
        );
      })}
      {imageUri && (
        <Image accessibilityLabel="Resized image" source={{ uri: imageUri }} style={styles.image} />
      )}
      {error && <Text style={styles.failed}>{error}</Text>}
      <Button title={running ? "Running" : "Run again"} disabled={running} onPress={run} />
      <Button title="Run benchmark" disabled={running} onPress={compare} />
      {benchmark.map(({ label, medianMs, longestStallMs }) => (
        <View key={label} accessible style={styles.row}>
          <Text style={styles.label}>{label}</Text>
          <Text>{`median ${medianMs.toFixed(1)} ms, longest stall ${longestStallMs.toFixed(1)} ms`}</Text>
        </View>
      ))}
      {benchmark.length > 0 && <Text>{BENCHMARK_NOTE}</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 24, paddingTop: 72, gap: 16 },
  title: { fontSize: 24, fontWeight: "bold" },
  row: { gap: 4 },
  label: { fontWeight: "bold" },
  passed: { color: "#1a7f37", fontWeight: "bold" },
  failed: { color: "#cf222e", fontWeight: "bold" },
  image: { width: "100%", aspectRatio: 4 / 3 },
});
